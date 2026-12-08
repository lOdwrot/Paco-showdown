/**
 * Paco Showdown WebSocket relay (alternative to WebRTC, chosen in the multiplayer menu).
 * It only routes JSON messages between a room's host and its clients; the game
 * itself still runs in the host's browser. Run: `npm run relay` (PORT=8787).
 * Deployed on Render (render.yaml); the frontend has the URL hard-coded in src/net/wsTransport.ts.
 *
 * HTTP (same port):  GET /status  → JSON health/status (used by Render's health check)
 *                    GET /        → plain-text banner
 * WebSocket upgrade on any path.  Wire protocol: see src/net/wsTransport.ts.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_CLIENTS_PER_ROOM = 8;
const MAX_MSG_BYTES = 64 * 1024;
/** Keeps idle sockets alive through proxies (Render drops silent connections) and reaps dead ones. */
const HEARTBEAT_MS = 25_000;
export const RELAY_VERSION = '1.0.0';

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

interface Room {
  code: string;
  host: WebSocket;
  clients: Map<string, WebSocket>;
}

export interface RelayHandle {
  /** The bound port (useful with port 0). Resolves once listening. */
  ready: Promise<number>;
  port: number;
  status(): RelayStatus;
  close(): Promise<void>;
}

export function startRelay(port: number, host = '0.0.0.0'): RelayHandle {
  const rooms = new Map<string, Room>();
  const startedAt = Date.now();
  let nextId = 1;

  const status = (): RelayStatus => {
    let players = 0;
    for (const r of rooms.values()) players += 1 + r.clients.size;
    return {
      ok: true,
      service: 'paco-showdown-relay',
      version: RELAY_VERSION,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      rooms: rooms.size,
      players,
      connections: wss.clients.size,
      time: new Date().toISOString(),
    };
  };

  const http = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0];
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'access-control-allow-methods': 'GET, HEAD, OPTIONS' });
      return res.end();
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && (path === '/status' || path === '/health' || path === '/api/status')) {
      res.writeHead(200, { ...headers, 'content-type': 'application/json' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(status()));
    }
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { ...headers, 'content-type': 'text/plain' });
      return res.end('Paco Showdown relay. WebSocket endpoint on this URL; status at /status\n');
    }
    res.writeHead(404, { ...headers, 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });
  const wss = new WebSocketServer({ server: http, maxPayload: MAX_MSG_BYTES });
  const alive = new WeakMap<WebSocket, boolean>();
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
        for (const c of wss.clients) c.terminate();
        wss.close(() => http.close(() => r()));
      }),
  };

  const out = (ws: WebSocket, o: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o));
  };
  const newCode = () => {
    for (;;) {
      let c = '';
      for (let i = 0; i < 5; i++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
      if (!rooms.has(c)) return c;
    }
  };

  wss.on('connection', (ws) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    let role: { kind: 'host'; room: Room } | { kind: 'client'; room: Room; id: string } | null = null;

    ws.on('message', (buf) => {
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(String(buf));
      } catch {
        return;
      }
      if (!role) {
        if (m.op === 'host') {
          const room: Room = { code: newCode(), host: ws, clients: new Map() };
          rooms.set(room.code, room);
          role = { kind: 'host', room };
          out(ws, { op: 'hosted', code: room.code });
        } else if (m.op === 'join') {
          const room = rooms.get(String(m.code ?? '').toUpperCase());
          if (!room) return out(ws, { op: 'error', reason: 'Room not found' });
          if (room.clients.size >= MAX_CLIENTS_PER_ROOM) return out(ws, { op: 'error', reason: 'Room is full' });
          const id = `p${nextId++}`;
          room.clients.set(id, ws);
          role = { kind: 'client', room, id };
          out(ws, { op: 'joined', id });
          out(room.host, { op: 'peerJoin', id });
        }
        return;
      }
      if (role.kind === 'host') {
        if (m.op === 'send') {
          if (typeof m.to === 'string') {
            const c = role.room.clients.get(m.to);
            if (c) out(c, { op: 'msg', data: m.data });
          } else {
            const frame = JSON.stringify({ op: 'msg', data: m.data });
            for (const c of role.room.clients.values()) if (c.readyState === c.OPEN) c.send(frame);
          }
        } else if (m.op === 'kick' && typeof m.id === 'string') {
          const c = role.room.clients.get(m.id);
          if (c) {
            out(c, { op: 'closed', reason: 'Removed from room' });
            c.close();
          }
        }
      } else if (m.op === 'send') {
        out(role.room.host, { op: 'msg', from: role.id, data: m.data });
      }
    });

    ws.on('close', () => {
      if (!role) return;
      if (role.kind === 'host') {
        for (const c of role.room.clients.values()) {
          out(c, { op: 'closed', reason: 'Host closed the room' });
          c.close();
        }
        rooms.delete(role.room.code);
      } else if (role.room.clients.delete(role.id)) {
        out(role.room.host, { op: 'peerLeave', id: role.id });
      }
    });
  });

  return handle;
}

const isMain = typeof process !== 'undefined' && process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  void startRelay(port).ready.then((p) => console.log(`Paco Showdown relay listening on :${p} (ws + GET /status)`));
}
