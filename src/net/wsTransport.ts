import { Listeners, type ClientTransport, type HostTransport, type NetFactory } from './transport.ts';

/**
 * WebSocket transport. Talks to the tiny relay in server/relay.ts which only
 * routes messages between a room's host and its clients (the game still runs
 * on the host browser). Relay URL: ?relay=ws://host:port, VITE_RELAY_URL, or
 * the hard-coded RELAY_URL (our server on Render).
 *
 * Relay wire protocol (JSON):
 *   → {op:'host'}                      ← {op:'hosted', code}
 *   → {op:'join', code}                ← {op:'joined', id} | {op:'error', reason}
 *   → {op:'send', to?, data}           (host: to = peer id or omitted = broadcast)
 *   → {op:'kick', id}
 *   ← {op:'peerJoin', id} / {op:'peerLeave', id} / {op:'msg', from?, data} / {op:'closed', reason}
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
  | { op: 'hosted'; code: string }
  | { op: 'joined'; id: string }
  | { op: 'error'; reason: string }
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

function firstReply(ws: WebSocket): Promise<RelayIn> {
  return new Promise((resolve) => {
    ws.onmessage = (e) => resolve(JSON.parse(String(e.data)) as RelayIn);
  });
}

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
    ws.onclose = () => this.finish('Connection to relay lost');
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

export function createWsFactory(url: () => string = relayUrl, opts: WsFactoryOptions = {}): NetFactory {
  const connect = () => open(url(), opts.timeoutMs ?? WAKE_TIMEOUT_MS, opts.onWaiting);
  return {
    kind: 'ws',
    async host() {
      const ws = await connect();
      const reply = firstReply(ws);
      ws.send(JSON.stringify({ op: 'host' }));
      const m = await reply;
      if (m.op !== 'hosted') throw new Error(m.op === 'error' ? m.reason : 'Relay refused');
      return new WsHost(m.code, ws);
    },
    async join(code: string) {
      const ws = await connect();
      const reply = firstReply(ws);
      ws.send(JSON.stringify({ op: 'join', code }));
      const m = await reply;
      if (m.op !== 'joined') {
        ws.close();
        throw new Error(m.op === 'error' ? m.reason : 'Relay refused');
      }
      return new WsClient(ws);
    },
  };
}

export const wsFactory = createWsFactory();
