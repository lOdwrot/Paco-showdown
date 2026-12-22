import { MAX_PLAYERS, SIM_DT, SNAPSHOT_HZ } from '../config.ts';
import { Match } from '../game/match.ts';
import type { Snapshot } from '../game/snapshot.ts';
import type { Dir } from '../game/types.ts';
import type { HostTransport } from '../net/transport.ts';
import {
  PROTOCOL_VERSION,
  parseClientMsg,
  type HostMsg,
  type LobbyPlayer,
  type Profile,
} from '../net/protocol.ts';
import type { GameSession } from './types.ts';

export const HOST_ID = 'host';

/**
 * Authoritative multiplayer room: owns the lobby and, after start, the Match.
 * Inputs arrive from clients; snapshots are broadcast at SNAPSHOT_HZ.
 *
 * Runs in two places:
 *  - in the host's browser (WebRTC / local tabs), where `profile` is the local player;
 *  - on the game server (server/relay.ts) with `profile` = null: no local player, everyone is a
 *    remote peer. The first to join owns the room (starts matches); if they leave, the next one does.
 *
 * Node loads this file with type stripping, so it (and everything it imports) must avoid
 * TypeScript-only runtime syntax such as constructor parameter properties and enums.
 */
export class HostRoom implements GameSession {
  readonly mode = 'multi' as const;
  readonly myId = HOST_ID;
  players: LobbyPlayer[];
  match: Match | null = null;
  onLobbyChange: (players: LobbyPlayer[]) => void = () => {};
  onStart: () => void = () => {};
  readonly transport: HostTransport;
  private readonly dedicated: boolean;
  private acc = 0;
  private sendAcc = 0;
  private snap: Snapshot | null = null;
  private sentFinal = false;

  constructor(transport: HostTransport, profile: Profile | null) {
    this.transport = transport;
    this.dedicated = !profile;
    this.players = profile ? [{ id: HOST_ID, isHost: true, ...profile }] : [];
    transport.onMessage((peer, raw) => this.handle(peer, raw));
    transport.onPeerLeave((peer) => this.leave(peer));
  }

  get code(): string {
    return this.transport.code;
  }

  /** The local player owns the room (browser host). */
  get isOwner(): boolean {
    return !this.dedicated;
  }

  /** Server room: is this peer the one allowed to start matches? */
  private ownedBy(peer: string): boolean {
    return this.dedicated && this.players.some((p) => p.id === peer && p.isHost);
  }

  get over(): boolean {
    return !!this.match?.finished;
  }

  private send(peer: string, m: HostMsg) {
    this.transport.send(peer, m);
  }

  private broadcast(m: HostMsg) {
    this.transport.broadcast(m);
  }

  private handle(peer: string, raw: unknown) {
    const msg = parseClientMsg(raw);
    if (!msg) return;
    switch (msg.t) {
      case 'hello': {
        if (msg.v !== PROTOCOL_VERSION) return this.reject(peer, 'Version mismatch – reload the page');
        if (this.match) return this.reject(peer, 'Game already started');
        const existing = this.players.find((p) => p.id === peer);
        if (!existing && this.players.length >= MAX_PLAYERS) return this.reject(peer, 'Room is full');
        if (existing) Object.assign(existing, msg.profile);
        else this.players.push({ id: peer, isHost: this.dedicated && !this.players.length, ...msg.profile });
        this.send(peer, { t: 'welcome', id: peer, code: this.code });
        this.lobbyChanged();
        break;
      }
      case 'profile': {
        const p = this.players.find((pl) => pl.id === peer);
        if (p && !this.match) {
          Object.assign(p, msg.profile);
          this.lobbyChanged();
        }
        break;
      }
      case 'input':
        this.match?.setInput(peer, msg.dir);
        break;
      case 'startMatch':
        if (this.ownedBy(peer)) this.start({ highScore: msg.highScore });
        break;
      case 'backToLobby':
        if (this.ownedBy(peer) && this.over) this.backToLobby();
        break;
      case 'ping':
        this.send(peer, { t: 'pong', at: msg.at });
        break;
    }
  }

  private reject(peer: string, reason: string) {
    this.send(peer, { t: 'reject', reason });
    setTimeout(() => this.transport.kick(peer), 300);
  }

  private leave(peer: string) {
    if (this.match) {
      this.match.disconnect(peer);
      if (this.ownedBy(peer)) {
        const online = new Set(this.match.players.filter((p) => p.connected).map((p) => p.id));
        const next = this.players.find((p) => online.has(p.id));
        if (next) {
          for (const p of this.players) p.isHost = p === next;
          this.lobbyChanged();
        }
      }
      return;
    }
    const before = this.players.length;
    this.players = this.players.filter((p) => p.id !== peer);
    if (this.dedicated && this.players[0] && !this.players.some((p) => p.isHost)) this.players[0].isHost = true;
    if (this.players.length !== before) this.lobbyChanged();
  }

  private lobbyChanged() {
    this.broadcast({ t: 'lobby', players: this.players });
    this.onLobbyChange(this.players);
  }

  /** Host changes their own character/nick in the lobby. */
  updateProfile(profile: Profile): void {
    if (this.match || this.dedicated) return;
    Object.assign(this.players[0]!, profile);
    this.lobbyChanged();
  }

  /**
   * After a finished match: drops the match and puts the room back into lobby mode so
   * everyone can change their look and play again without re-hosting. Players who
   * disconnected during the match are removed from the lobby.
   */
  backToLobby(): void {
    if (!this.match) return;
    const gone = new Set(this.match.snapshot().players.filter((p) => !p.connected).map((p) => p.id));
    this.match = null;
    this.snap = null;
    this.acc = 0;
    this.sendAcc = 0;
    this.sentFinal = false;
    this.players = this.players.filter((p) => p.isHost || !gone.has(p.id));
    this.broadcast({ t: 'reset' });
    this.lobbyChanged();
  }

  start(opts: { highScore?: number } = {}): void {
    if (this.match) return;
    this.match = new Match(
      'multi',
      this.players.map(({ id, nick, pacSkin, ghostSkin }) => ({ id, nick, pacSkin, ghostSkin })),
      { seed: Math.floor(Math.random() * 1e9), highScore: opts.highScore },
    );
    this.broadcast({ t: 'start' });
    this.snap = this.match.snapshot();
    this.broadcast({ t: 'snap', s: this.snap });
    this.onStart();
  }

  update(dt: number): void {
    if (!this.match) return;
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= SIM_DT) {
      this.match.step(SIM_DT);
      this.acc -= SIM_DT;
    }
    this.snap = this.match.snapshot();
    this.sendAcc += dt;
    // The final snapshot is always sent right away: the host leaves the game screen
    // as soon as the match is finished, and clients need it to see the results.
    const final = this.match.finished && !this.sentFinal;
    if (final) this.sentFinal = true;
    if (final || this.sendAcc >= 1 / SNAPSHOT_HZ) {
      this.sendAcc %= 1 / SNAPSHOT_HZ;
      this.broadcast({ t: 'snap', s: this.snap });
    }
  }

  view(): Snapshot | null {
    return this.snap;
  }

  setInput(dir: Dir | null): void {
    this.match?.setInput(HOST_ID, dir);
  }

  dispose(): void {
    this.broadcast({ t: 'end', reason: 'Host left the game' });
    setTimeout(() => this.transport.close(), 100);
  }
}
