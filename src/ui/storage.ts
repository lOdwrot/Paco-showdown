import type { Profile } from '../net/protocol.ts';
import type { NetKind } from '../net/transport.ts';
import { sanitizeProfile } from '../net/protocol.ts';

const KEY = 'paco.profile';
const HS = 'paco.highscore';
const NET = 'paco.net';

export function loadProfile(): Profile {
  try {
    return sanitizeProfile(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return sanitizeProfile({});
  }
}

export function saveProfile(p: Profile): void {
  localStorage.setItem(KEY, JSON.stringify(p));
}

export function loadHighScore(): number {
  return Number(localStorage.getItem(HS) ?? 0) || 0;
}

export function saveHighScore(v: number): void {
  if (v > loadHighScore()) localStorage.setItem(HS, String(v));
}

/** Multiplayer network choice: ?net=peer|ws|local wins, then the saved choice, then WebRTC. */
export function loadNetKind(): NetKind {
  const ok = (v: string | null): v is NetKind => v === 'peer' || v === 'ws' || v === 'local';
  const q = new URLSearchParams(location.search).get('net');
  if (ok(q)) return q;
  const saved = localStorage.getItem(NET);
  return ok(saved) ? saved : 'peer';
}

export function saveNetKind(k: NetKind): void {
  localStorage.setItem(NET, k);
}
