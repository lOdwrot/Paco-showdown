/**
 * Paco Showdown game server (alternative to WebRTC, chosen in the multiplayer menu).
 * Rooms opened with {op:'create'} are authoritative here: the server runs the lobby and the Match
 * (HostRoom without a local player) and every player, the creator included, is an equal client.
 * Rooms opened with {op:'host'} (frontends from before 2.0) are only relayed to the host's browser.
 * Run: `npm run relay` (PORT=8787). Node strips types only, so everything imported from src/ must
 * be free of TypeScript-only runtime syntax (tests/server.test.ts starts it for real).
 * Deployed on Render (render.yaml); the frontend has the URL hard-coded in src/net/wsTransport.ts.
 *
 * HTTP (same port):  GET /status  → JSON health/status (used by Render's health check)
 *                    GET /        → plain-text banner
 *                    POST /http   → long-polling variant of the WebSocket protocol, for
 *                                   browsers that cannot open a WebSocket (e.g. the Dynatrace app,
 *                                   which reaches us through an app function). See src/net/httpTransport.ts.
 * WebSocket upgrade on any path.  Wire protocol: see src/net/wsTransport.ts.
 * WebSocket and HTTP members can share a room.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import { Listeners, type HostTransport } from '../src/net/transport.ts';
import { HostRoom } from '../src/session/hostRoom.ts';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_CLIENTS_PER_ROOM = 8;
/** Matches cost CPU, so the number of server-run rooms is capped. */
const MAX_SERVER_ROOMS = 100;
/** How often server rooms advance; finer than the 60 Hz sim so snapshots leave evenly spaced. */
const TICK_MS = 8;
const MAX_MSG_BYTES = 64 * 1024;
/** Keeps idle sockets alive through proxies (Render drops silent connections) and reaps dead ones. */
const HEARTBEAT_MS = 25_000;
/** Longest a POST /http poll is held open waiting for messages. */
const MAX_POLL_MS = 10_000;
/** An HTTP session that has not polled for this long is treated as disconnected. */
const SESSION_IDLE_MS = 20_000;
/** After the first queued message, wait this long so a poll reply carries a batch. */
const BATCH_MS = 15;
export const RELAY_VERSION = '2.0.0';

export interface RelayStatus {
  ok: true;
  service: 'paco-showdown-relay';
  version: string;
  uptimeSec: number;
  rooms: number;
  players: number;
  connections: number;
  time: string;
}

/** A room member's connection: a WebSocket or an HTTP polling session. */
interface Conn {
  send(o: unknown): void;
  close(): void;
}

interface Room {
  code: string;
  /** Receives peerJoin / peerLeave / msg: a player's browser, or the match running here. */
  host: Conn;
  clients: Map<string, Conn>;
  /** Set when the match runs on this server: stops it. */
  stop?(): void;
}

function sendTo(room: Room, to: string | null, data: unknown): void {
  if (to !== null) room.clients.get(to)?.send({ op: 'msg', data });
  else for (const c of room.clients.values()) c.send({ op: 'msg', data });
}

function kick(room: Room, id: string, reason = 'Removed from room'): void {
  const c = room.clients.get(id);
  if (!c) return;
  c.send({ op: 'closed', reason });
  c.close();
}

/** A room whose lobby and match run in this process, wired straight to its members' connections. */
function createServerRoom(code: string): Room {
  const joins = new Listeners<[string]>();
  const leaves = new Listeners<[string]>();
  const msgs = new Listeners<[string, unknown]>();
  const room: Room = {
    code,
    clients: new Map(),
    host: {
      send(o) {
        const m = o as { op: string; id: string; from: string; data: unknown };
        if (m.op === 'peerJoin') joins.fire(m.id);
        else if (m.op === 'peerLeave') leaves.fire(m.id);
        else if (m.op === 'msg') msgs.fire(m.from, m.data);
      },
      close() {},
    },
  };
  const transport: HostTransport = {
    code,
    send: (peer, msg) => sendTo(room, peer, msg),
    broadcast: (msg) => sendTo(room, null, msg),
    kick: (peer) => kick(room, peer),
    onPeerJoin: (cb) => joins.add(cb),
    onPeerLeave: (cb) => leaves.add(cb),
    onMessage: (cb) => msgs.add(cb),
    close() {},
  };
  const game = new HostRoom(transport, null);
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    // A finished match has already sent its final snapshot: idle until the owner reopens the lobby.
    try {
      if (!game.over) game.update(dt);
    } catch (e) {
      // One broken match must not take the other rooms down.
      console.error(e);
      clearInterval(timer);
      for (const id of [...room.clients.keys()]) kick(room, id, 'Game server error');
    }
  }, TICK_MS);
  room.stop = () => clearInterval(timer);
  return room;
}

/** POST /http: one long-polling client. `queue` holds relay → client messages until the next poll. */
interface Session {
  id: string;
  member: Member;
  queue: unknown[];
  /** The poll request currently held open, if any. */
  waiter: { flush: () => void } | null;
  lastSeen: number;
  closed: boolean;
}

interface Member {
  message(m: Record<string, unknown>): void;
  close(): void;
}

export interface RelayHandle {
  /** The bound port (useful with port 0). Resolves once listening. */
  ready: Promise<number>;
  port: number;
  status(): RelayStatus;
  close(): Promise<void>;
}

/** `ignoreCreate` makes it behave like a pre-2.0, relay-only server (tests). */
export function startRelay(port: number, host = '0.0.0.0', opts: { ignoreCreate?: boolean } = {}): RelayHandle {
  const rooms = new Map<string, Room>();
  const startedAt = Date.now();
  let nextId = 1;

  const status = (): RelayStatus => {
    let players = 0;
    for (const r of rooms.values()) players += (r.stop ? 0 : 1) + r.clients.size;
    return {
      ok: true,
      service: 'paco-showdown-relay',
      version: RELAY_VERSION,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      rooms: rooms.size,
      players,
      connections: wss.clients.size + sessions.size,
      time: new Date().toISOString(),
    };
  };

  const http = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0];
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...headers,
        'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      });
      return res.end();
    }
    if (req.method === 'POST' && path === '/http') return void handlePoll(req, res, headers);
    if ((req.method === 'GET' || req.method === 'HEAD') && (path === '/status' || path === '/health' || path === '/api/status')) {
      res.writeHead(200, { ...headers, 'content-type': 'application/json' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(status()));
    }
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { ...headers, 'content-type': 'text/plain' });
      return res.end('Paco Showdown game server. WebSocket endpoint on this URL; status at /status\n');
    }
    res.writeHead(404, { ...headers, 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });
  const wss = new WebSocketServer({ server: http, maxPayload: MAX_MSG_BYTES });
  const alive = new WeakMap<WebSocket, boolean>();
  const sessions = new Map<string, Session>();
  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, HEARTBEAT_MS);
  beat.unref?.();
  const reaper = setInterval(() => {
    const now = Date.now();
    for (const ses of sessions.values()) if (!ses.waiter && now - ses.lastSeen > SESSION_IDLE_MS) endSession(ses);
  }, 5_000);
  reaper.unref?.();
  const handle: RelayHandle = {
    port,
    ready: new Promise<number>((resolve) => {
      http.listen(port, host, () => {
        const a = http.address();
        handle.port = typeof a === 'object' && a ? a.port : port;
        resolve(handle.port);
      });
    }),
    status,
    close: () =>
      new Promise<void>((r) => {
        clearInterval(beat);
        clearInterval(reaper);
        for (const ses of sessions.values()) ses.waiter?.flush();
        sessions.clear();
        for (const c of wss.clients) c.terminate();
        for (const room of rooms.values()) room.stop?.();
        rooms.clear();
        wss.close(() => http.close(() => r()));
      }),
  };

  const newCode = () => {
    for (;;) {
      let c = '';
      for (let i = 0; i < 5; i++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
      if (!rooms.has(c)) return c;
    }
  };

  /** Room logic for one connection, whatever carries it. */
  const createMember = (conn: Conn): Member => {
    let role: { kind: 'host'; room: Room } | { kind: 'client'; room: Room; id: string } | null = null;
    const enter = (room: Room): string => {
      const id = `p${nextId++}`;
      room.clients.set(id, conn);
      role = { kind: 'client', room, id };
      return id;
    };
    return {
      message(m) {
        if (!role) {
          if (m.op === 'create') {
            if (opts.ignoreCreate) return;
            let running = 0;
            for (const r of rooms.values()) if (r.stop) running++;
            if (running >= MAX_SERVER_ROOMS) return conn.send({ op: 'error', reason: 'Game server is full' });
            const room = createServerRoom(newCode());
            rooms.set(room.code, room);
            const id = enter(room);
            conn.send({ op: 'created', code: room.code, id });
          } else if (m.op === 'host') {
            const room: Room = { code: newCode(), host: conn, clients: new Map() };
            rooms.set(room.code, room);
            role = { kind: 'host', room };
            conn.send({ op: 'hosted', code: room.code });
          } else if (m.op === 'join') {
            const room = rooms.get(String(m.code ?? '').toUpperCase());
            if (!room) return conn.send({ op: 'error', reason: 'Room not found' });
            if (room.clients.size >= MAX_CLIENTS_PER_ROOM) return conn.send({ op: 'error', reason: 'Room is full' });
            const id = enter(room);
            conn.send({ op: 'joined', id });
            room.host.send({ op: 'peerJoin', id });
          }
          return;
        }
        if (role.kind === 'host') {
          if (m.op === 'send') {
            sendTo(role.room, typeof m.to === 'string' ? m.to : null, m.data);
          } else if (m.op === 'kick' && typeof m.id === 'string') {
            kick(role.room, m.id);
          }
        } else if (m.op === 'send') {
          role.room.host.send({ op: 'msg', from: role.id, data: m.data });
        }
      },
      close() {
        if (!role) return;
        const r = role;
        role = null;
        if (r.kind === 'host') {
          rooms.delete(r.room.code);
          for (const c of r.room.clients.values()) {
            c.send({ op: 'closed', reason: 'Host closed the room' });
            c.close();
          }
        } else if (r.room.clients.delete(r.id)) {
          r.room.host.send({ op: 'peerLeave', id: r.id });
          if (r.room.stop && !r.room.clients.size) {
            r.room.stop();
            rooms.delete(r.room.code);
          }
        }
      },
    };
  };

  // ------------------------------------------------------------ WebSocket members

  wss.on('connection', (ws) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    const member = createMember({
      send: (o) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o));
      },
      close: () => ws.close(),
    });
    ws.on('message', (buf) => {
      let m: unknown;
      try {
        m = JSON.parse(String(buf));
      } catch {
        return;
      }
      if (m && typeof m === 'object') member.message(m as Record<string, unknown>);
    });
    ws.on('close', () => member.close());
  });

  // ------------------------------------------------------------ HTTP polling members

  /** Removes a session from its room (if still in one) and forgets it. */
  function endSession(ses: Session): void {
    ses.closed = true;
    sessions.delete(ses.id);
    ses.member.close();
    ses.waiter?.flush();
  }

  function createSession(): Session {
    let id = '';
    while (!id || sessions.has(id)) id = randomBytes(12).toString('base64url');
    const ses: Session = { id, member: null as unknown as Member, queue: [], waiter: null, lastSeen: Date.now(), closed: false };
    let batching = false;
    ses.member = createMember({
      send: (o) => {
        if (ses.closed && !sessions.has(ses.id)) return;
        ses.queue.push(o);
        if (ses.waiter && !batching) {
          batching = true;
          setTimeout(() => {
            batching = false;
            ses.waiter?.flush();
          }, BATCH_MS);
        }
      },
      // The relay closed this member (kick / host left): leave the room now, deliver what is queued, then forget it.
      close: () => {
        ses.closed = true;
        ses.member.close();
      },
    });
    sessions.set(id, ses);
    return ses;
  }

  /**
   * POST /http  body: { sid?: string, ops?: object[], poll?: number }
   *   sid   – session id from an earlier reply; omit to start a session.
   *   ops   – WebSocket-protocol messages to apply in order ({op:'create'}, {op:'send',…}, …),
   *           plus {op:'leave'} to end the session.
   *   poll  – if set, reply with queued messages, waiting up to `poll` ms for the first one.
   *           Without it, the reply carries no messages (send-only request).
   * Reply: { sid, msgs: object[] }. A session that is gone yields {op:'closed'}.
   */
  async function handlePoll(req: IncomingMessage, res: ServerResponse, headers: Record<string, string>): Promise<void> {
    const reply = (code: number, body: unknown) => {
      if (res.writableEnded) return;
      res.writeHead(code, { ...headers, 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let body: { sid?: unknown; ops?: unknown; poll?: unknown };
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_MSG_BYTES * 8) return reply(413, { ok: false, error: 'Too large' });
        chunks.push(c as Buffer);
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (!body || typeof body !== 'object') throw new Error('bad body');
    } catch {
      return reply(400, { ok: false, error: 'Bad request' });
    }

    let ses: Session | undefined;
    if (typeof body.sid === 'string') {
      ses = sessions.get(body.sid);
      if (!ses) return reply(200, { sid: body.sid, msgs: [{ op: 'closed', reason: 'Connection to relay lost' }] });
    } else ses = createSession();
    ses.lastSeen = Date.now();

    for (const m of Array.isArray(body.ops) ? body.ops : []) {
      if (!m || typeof m !== 'object') continue;
      if ((m as { op?: unknown }).op === 'leave') {
        endSession(ses);
        break;
      }
      if (!ses.closed) ses.member.message(m as Record<string, unknown>);
    }

    if (typeof body.poll !== 'number') return reply(200, { sid: ses.id, msgs: [] });
    const s = ses;
    const send = () => {
      if (s.waiter === waiter) s.waiter = null;
      s.lastSeen = Date.now();
      const msgs = s.queue.splice(0);
      reply(200, { sid: s.id, msgs });
      // A member the relay closed is forgotten once its last messages are delivered.
      if (s.closed && sessions.has(s.id)) endSession(s);
    };
    const waiter = { flush: send };
    if (s.queue.length || s.closed || body.poll <= 0) return send();
    s.waiter?.flush(); // only one poll is held per session
    s.waiter = waiter;
    const timer = setTimeout(send, Math.min(body.poll, MAX_POLL_MS));
    waiter.flush = () => {
      clearTimeout(timer);
      send();
    };
    res.on('close', () => {
      if (s.waiter === waiter) {
        clearTimeout(timer);
        s.waiter = null;
      }
    });
  }

  return handle;
}

const isMain = typeof process !== 'undefined' && process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  void startRelay(port).ready.then((p) => console.log(`Paco Showdown game server listening on :${p} (ws + GET /status)`));
}
