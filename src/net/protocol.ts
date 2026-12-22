import { GHOST_SKINS, PAC_SKINS } from '../skins/catalog.ts';
import type { Snapshot } from '../game/snapshot.ts';
import { isDir, type Dir } from '../game/types.ts';

/**
 * Application protocol between host and clients (transport-agnostic).
 * Bump PROTOCOL_VERSION on breaking changes. Every inbound message is validated
 * by parseClientMsg / parseHostMsg – never trust the wire.
 */
export const PROTOCOL_VERSION = 4;
export const NICK_MAX = 10;

export interface Profile {
  nick: string;
  pacSkin: string;
  ghostSkin: string;
}

export interface LobbyPlayer extends Profile {
  id: string;
  /** The room owner: may start the match and reopen the lobby. */
  isHost: boolean;
}

export type ClientMsg =
  | { t: 'hello'; v: number; profile: Profile }
  | { t: 'input'; dir: Dir | null }
  /** Lobby only: change nickname / skins before the host starts. */
  | { t: 'profile'; profile: Profile }
  /** Server rooms, room owner only: start the match / drop the finished match. */
  | { t: 'startMatch'; highScore: number }
  | { t: 'backToLobby' }
  | { t: 'ping'; at: number };

export type HostMsg =
  | { t: 'welcome'; id: string; code: string }
  | { t: 'reject'; reason: string }
  | { t: 'lobby'; players: LobbyPlayer[] }
  | { t: 'start' }
  /** The finished match was closed: everyone is back in the lobby of the same room. */
  | { t: 'reset' }
  | { t: 'snap'; s: Snapshot }
  | { t: 'end'; reason: string }
  | { t: 'pong'; at: number };

export function sanitizeNick(n: unknown): string {
  const s = typeof n === 'string' ? n : '';
  const clean = s
    .toUpperCase()
    .replace(/[^A-Z0-9 _\-!?.]/g, '')
    .trim()
    .slice(0, NICK_MAX);
  return clean || 'PLAYER';
}

export function sanitizeProfile(p: unknown): Profile {
  const o = (p ?? {}) as Record<string, unknown>;
  const pac = PAC_SKINS.some((s) => s.id === o.pacSkin) ? (o.pacSkin as string) : PAC_SKINS[0]!.id;
  const ghost = GHOST_SKINS.some((s) => s.id === o.ghostSkin) ? (o.ghostSkin as string) : GHOST_SKINS[0]!.id;
  return { nick: sanitizeNick(o.nick), pacSkin: pac, ghostSkin: ghost };
}

export function parseClientMsg(raw: unknown): ClientMsg | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      return typeof m.v === 'number' ? { t: 'hello', v: m.v, profile: sanitizeProfile(m.profile) } : null;
    case 'input':
      return m.dir === null || isDir(m.dir) ? { t: 'input', dir: m.dir as Dir | null } : null;
    case 'profile':
      return m.profile && typeof m.profile === 'object' ? { t: 'profile', profile: sanitizeProfile(m.profile) } : null;
    case 'startMatch':
      return { t: 'startMatch', highScore: Number.isSafeInteger(m.highScore) ? Math.max(0, m.highScore as number) : 0 };
    case 'backToLobby':
      return { t: 'backToLobby' };
    case 'ping':
      return typeof m.at === 'number' ? { t: 'ping', at: m.at } : null;
    default:
      return null;
  }
}

/** Host messages are trusted more (the host runs the game) but still shape-checked. */
export function parseHostMsg(raw: unknown): HostMsg | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'welcome':
      return typeof m.id === 'string' && typeof m.code === 'string' ? (m as HostMsg) : null;
    case 'reject':
    case 'end':
      return typeof m.reason === 'string' ? (m as HostMsg) : null;
    case 'lobby':
      return Array.isArray(m.players) ? (m as HostMsg) : null;
    case 'start':
      return { t: 'start' };
    case 'reset':
      return { t: 'reset' };
    case 'snap':
      return m.s && typeof m.s === 'object' && typeof (m.s as Snapshot).tick === 'number' ? (m as HostMsg) : null;
    case 'pong':
      return typeof m.at === 'number' ? (m as HostMsg) : null;
    default:
      return null;
  }
}
