import { CREATE_OPS, Listeners, type ClientTransport, type HostTransport, type ServerFactory } from './transport.ts';

/**
 * WebSocket transport to the game server (server/relay.ts), which runs the match itself:
 * every player, the room's creator included, is a client with the same path to the game.
 * Server URL: ?relay=ws://host:port, VITE_RELAY_URL, or the hard-coded RELAY_URL (on Render).
 *
 * Wire protocol (JSON):
 *   → {op:'create'}, {op:'host'}       ← {op:'hosted', code} from pre-2.0 servers, else
 *                                      {op:'created', code, id} | {op:'error', reason}
 *   → {op:'join', code}                ← {op:'joined', id} | {op:'error', reason}
 *   → {op:'send', data}                (ClientMsg, see protocol.ts)
 *   ← {op:'msg', data}                 (HostMsg) / {op:'closed', reason}
 */
/** The public relay server (deployed from render.yaml). Its REST status endpoint is `${RELAY_URL}/status` over https. */
export const RELAY_URL = 'wss://paco-showdown-relay.onrender.com';

export function relayUrl(): string {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('relay') : null;
  if (q) return q;
  const env = import.meta.env?.VITE_RELAY_URL as string | undefined;
  if (env) return env;
  return RELAY_URL;
}

/** http(s) URL of the relay's REST status endpoint. */
export function relayStatusUrl(url: string = relayUrl()): string {
  return url.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/+$/, '') + '/status';
}

/** How long we keep retrying the connection: a sleeping free-tier server needs up to ~1 min to wake. */
const WAKE_TIMEOUT_MS = 75_000;

type RelayIn =
  | { op: 'created'; code: string; id: string }
  | { op: 'joined'; id: string }
  | { op: 'error'; reason: string }
  | { op: 'hosted'; code: string }
  | { op: 'peerJoin'; id: string }
  | { op: 'peerLeave'; id: string }
  | { op: 'msg'; from?: string; data: unknown }
  | { op: 'closed'; reason: string };

function openOnce(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('Cannot reach game server'));
  });
}

/**
 * Opens the socket, retrying while the server wakes up. A GET on /status is
 * fired first: it is what wakes a sleeping Render instance.
 */
async function open(url: string, timeoutMs = WAKE_TIMEOUT_MS, onWaiting?: () => void): Promise<WebSocket> {
  const deadline = Date.now() + timeoutMs;
  let woke = false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await openOnce(url);
    } catch (e) {
      if (Date.now() >= deadline) throw e;
      if (!woke) {
        woke = true;
        onWaiting?.();
        if (typeof fetch !== 'undefined') fetch(relayStatusUrl(url), { cache: 'no-store' }).catch(() => {});
      }
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 5000)));
    }
  }
}

/** How long the connected server may take to answer create/join. */
const REPLY_TIMEOUT_MS = 10_000;

/** Sends the handshake op and resolves with the server's answer; closes the socket if it refuses. */
async function handshake<K extends RelayIn['op']>(ws: WebSocket, ops: readonly object[], expect: readonly K[]): Promise<Extract<RelayIn, { op: K }>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const m = await new Promise<RelayIn>((resolve, reject) => {
      ws.onmessage = (e) => resolve(JSON.parse(String(e.data)) as RelayIn);
      ws.onclose = () => reject(new Error('Connection to game server lost'));
      timer = setTimeout(() => reject(new Error('Game server did not answer')), REPLY_TIMEOUT_MS);
      for (const op of ops) ws.send(JSON.stringify(op));
    });
    if (!(expect as readonly string[]).includes(m.op)) throw new Error(m.op === 'error' ? m.reason : 'Game server refused');
    return m as Extract<RelayIn, { op: K }>;
  } catch (e) {
    ws.close();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Host side of a room on a pre-2.0 server, which only relays: the match then runs in this browser. */
class WsHost implements HostTransport {
  private joins = new Listeners<[string]>();
  private leaves = new Listeners<[string]>();
  private msgs = new Listeners<[string, unknown]>();
  constructor(
    readonly code: string,
    private ws: WebSocket,
  ) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as RelayIn;
      if (m.op === 'peerJoin') this.joins.fire(m.id);
      else if (m.op === 'peerLeave') this.leaves.fire(m.id);
      else if (m.op === 'msg' && m.from) this.msgs.fire(m.from, m.data);
    };
  }
  private out(o: unknown) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }
  send(peerId: string, msg: unknown) {
    this.out({ op: 'send', to: peerId, data: msg });
  }
  broadcast(msg: unknown) {
    this.out({ op: 'send', data: msg });
  }
  kick(peerId: string) {
    this.out({ op: 'kick', id: peerId });
  }
  onPeerJoin(cb: (p: string) => void) {
    this.joins.add(cb);
  }
  onPeerLeave(cb: (p: string) => void) {
    this.leaves.add(cb);
  }
  onMessage(cb: (p: string, m: unknown) => void) {
    this.msgs.add(cb);
  }
  close() {
    this.ws.close();
  }
}

class WsClient implements ClientTransport {
  private msgs = new Listeners<[unknown]>();
  private closes = new Listeners<[string]>();
  private done = false;
  constructor(private ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as RelayIn;
      if (m.op === 'msg') this.msgs.fire(m.data);
      else if (m.op === 'closed') this.finish(m.reason);
    };
    ws.onclose = () => this.finish('Connection to game server lost');
  }
  private finish(r: string) {
    if (this.done) return;
    this.done = true;
    this.closes.fire(r);
    this.ws.close();
  }
  send(msg: unknown) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ op: 'send', data: msg }));
  }
  onMessage(cb: (m: unknown) => void) {
    this.msgs.add(cb);
  }
  onClose(cb: (r: string) => void) {
    this.closes.add(cb);
  }
  close() {
    this.finish('Left room');
  }
}

export interface WsFactoryOptions {
  /** Retry window while the server wakes up (ms). */
  timeoutMs?: number;
  /** Called once if the first connection attempt fails (server probably asleep). */
  onWaiting?: () => void;
}

export function createWsFactory(url: () => string = relayUrl, opts: WsFactoryOptions = {}): ServerFactory {
  const connect = () => open(url(), opts.timeoutMs ?? WAKE_TIMEOUT_MS, opts.onWaiting);
  return {
    kind: 'ws',
    async create() {
      const ws = await connect();
      const m = await handshake(ws, CREATE_OPS, ['created', 'hosted']);
      if (m.op === 'hosted') return { relayed: new WsHost(m.code, ws) };
      return { code: m.code, transport: new WsClient(ws) };
    },
    async join(code: string) {
      const ws = await connect();
      await handshake(ws, [{ op: 'join', code }], ['joined']);
      return new WsClient(ws);
    },
  };
}

export const wsFactory = createWsFactory();
