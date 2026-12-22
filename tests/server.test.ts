import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startRelay } from '../server/relay.ts';
import { Match } from '../src/game/match.ts';
import { createHttpFactory } from '../src/net/httpTransport.ts';
import { createWsFactory } from '../src/net/wsTransport.ts';
import { HostRoom } from '../src/session/hostRoom.ts';
import { ClientRoom } from '../src/session/clientRoom.ts';
import type { HostTransport, ServerFactory } from '../src/net/transport.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (pred: () => boolean, ms = 5000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await wait(5);
  }
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((f) => f());
  vi.restoreAllMocks();
});

const look = (nick: string) => ({ nick, pacSkin: 'classic', ghostSkin: 'blaze' });

async function server() {
  const relay = startRelay(0, '127.0.0.1');
  cleanups.push(() => void relay.close());
  const port = await relay.ready;
  return {
    relay,
    port,
    ws: createWsFactory(() => `ws://127.0.0.1:${port}`, { timeoutMs: 0 }),
    http: createHttpFactory(() => `http://127.0.0.1:${port}/http`, { timeoutMs: 0 }),
  };
}

async function create(f: ServerFactory, nick: string) {
  const { code, transport } = await f.create();
  const room = new ClientRoom(transport, look(nick));
  cleanups.push(() => room.dispose());
  await until(() => room.isOwner);
  return { code, room };
}

async function join(f: ServerFactory, code: string, nick: string) {
  const room = new ClientRoom(await f.join(code), look(nick));
  cleanups.push(() => room.dispose());
  await until(() => room.players.some((p) => p.id === room.myId));
  return room;
}

describe('server-authoritative rooms', () => {
  it('runs the match on the server for WebSocket and HTTP players alike', async () => {
    const inputs = vi.spyOn(Match.prototype, 'setInput');
    const { ws, http, relay } = await server();
    const { code, room: owner } = await create(ws, 'OWNER');
    const a = await join(ws, code, 'ANA');
    const b = await join(http, code, 'BOB');
    await until(() => [owner, a, b].every((r) => r.players.length === 3));
    expect(relay.status()).toMatchObject({ rooms: 1, players: 3 });
    expect(owner.players.map((p) => p.isHost)).toEqual([true, false, false]);

    // Only the owner can start; nobody's update() drives the simulation.
    a.start();
    await wait(50);
    expect(a.started).toBe(false);
    owner.start({ highScore: 1234 });
    await until(() => [owner, a, b].every((r) => (r.view()?.tick ?? 0) > 30));
    expect(owner.view()).toMatchObject({ highScore: 1234, paco: { playerId: owner.myId } });
    const ticks = [owner, a, b].map((r) => r.view()!.tick);
    expect(Math.max(...ticks) - Math.min(...ticks)).toBeLessThan(15);

    owner.setInput('up');
    b.setInput('left');
    await until(() => inputs.mock.calls.length === 2);
    expect(inputs.mock.calls).toEqual(expect.arrayContaining([[owner.myId, 'up'], [b.myId, 'left']]));

    // The match cannot be dropped while it is being played.
    owner.backToLobby();
    await wait(50);
    expect(owner.started).toBe(true);
    await expect(ws.join('NOPE1')).rejects.toThrow('Room not found');
    await expect(http.join('NOPE1')).rejects.toThrow('Room not found');
  });

  it('keeps playing when the owner leaves, hands the room over and allows a rematch', async () => {
    let match: Match | null = null;
    const step = Match.prototype.step;
    vi.spyOn(Match.prototype, 'step').mockImplementation(function (this: Match, dt: number) {
      match = this;
      step.call(this, dt);
    });
    const { ws, relay } = await server();
    const { code, room: owner } = await create(ws, 'OWNER');
    const a = await join(ws, code, 'ANA');
    const b = await join(ws, code, 'BOB');
    owner.start();
    await until(() => !!a.view() && !!b.view());
    owner.dispose();
    await until(() => a.isOwner);
    expect(b.isOwner).toBe(false);
    expect(a.closed).toBe(false);
    await until(() => a.view()!.paco.playerId === a.myId);

    const m = match! as unknown as { phase: string; phaseLeft: number };
    m.phase = 'gameOver';
    m.phaseLeft = 0.001;
    await until(() => a.over && b.over);
    a.backToLobby();
    await until(() => !a.started && !b.started && a.players.length === 2 && b.players.length === 2);
    a.start();
    await until(() => a.started && b.view()?.phase === 'roleReveal');

    a.dispose();
    b.dispose();
    await until(() => relay.status().rooms === 0);
  });

  it('closes only the affected room when a match crashes', async () => {
    const { ws, relay } = await server();
    const { room: broken } = await create(ws, 'BROKEN');
    const { room: fine } = await create(ws, 'FINE');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(Match.prototype, 'step').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    let reason = '';
    broken.onClosed = (r) => (reason = r);
    broken.start();
    await until(() => reason !== '');
    expect(reason).toBe('Game server error');
    fine.start();
    await until(() => (fine.view()?.tick ?? 0) > 10);
    expect(relay.status().rooms).toBe(1);
  });

  it('hands over an idle lobby too', async () => {
    const { ws } = await server();
    const { code, room: owner } = await create(ws, 'OWNER');
    const a = await join(ws, code, 'ANA');
    owner.dispose();
    await until(() => a.isOwner && a.players.length === 1);
  });

  it('forgets HTTP sessions that leave and reports unknown ones as closed', async () => {
    const { http, relay, port } = await server();
    const { room } = await create(http, 'OWNER');
    room.dispose();
    await until(() => relay.status().rooms === 0 && relay.status().connections === 0);
    const r = await fetch(`http://127.0.0.1:${port}/http`, { method: 'POST', body: JSON.stringify({ sid: 'gone', poll: 0 }) });
    expect(await r.json()).toMatchObject({ msgs: [{ op: 'closed' }] });
  });
});

describe('game server process', () => {
  it('starts under plain Node (type stripping) and runs a match', async () => {
    const port = 18791;
    const child = spawn(process.execPath, ['server/relay.ts'], { env: { ...process.env, PORT: String(port) }, stdio: 'pipe' });
    cleanups.push(() => void child.kill());
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    await until(() => out.includes('listening') || child.exitCode !== null, 10_000);
    expect(child.exitCode, out).toBeNull();
    const { room } = await create(createWsFactory(() => `ws://127.0.0.1:${port}`, { timeoutMs: 0 }), 'SOLO');
    room.start();
    await until(() => (room.view()?.tick ?? 0) > 10);
  }, 20_000);
});

describe('relayed rooms of older frontends', () => {
  it("still routes {op:'host'} rooms to the host's browser", async () => {
    const { ws, port, relay } = await server();
    const sock = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise((r) => (sock.onopen = r));
    const listeners: { join?: (p: string) => void; leave?: (p: string) => void; msg?: (p: string, m: unknown) => void } = {};
    let code = '';
    sock.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.op === 'hosted') code = m.code;
      else if (m.op === 'peerJoin') listeners.join?.(m.id);
      else if (m.op === 'peerLeave') listeners.leave?.(m.id);
      else if (m.op === 'msg') listeners.msg?.(m.from, m.data);
    };
    const out = (o: unknown) => sock.send(JSON.stringify(o));
    out({ op: 'host' });
    await until(() => code !== '');
    const transport: HostTransport = {
      code,
      send: (to, data) => out({ op: 'send', to, data }),
      broadcast: (data) => out({ op: 'send', data }),
      kick: (id) => out({ op: 'kick', id }),
      onPeerJoin: (cb) => (listeners.join = cb),
      onPeerLeave: (cb) => (listeners.leave = cb),
      onMessage: (cb) => (listeners.msg = cb),
      close: () => sock.close(),
    };
    const host = new HostRoom(transport, look('OLD'));
    const c = await join(ws, code, 'NEW');
    expect(c.isOwner).toBe(false);
    host.start();
    await until(() => !!c.view());
    let reason = '';
    c.onClosed = (r) => (reason = r);
    sock.close();
    await until(() => reason !== '');
    expect(reason).toBe('Host closed the room');
    await until(() => relay.status().rooms === 0);
  });
});
