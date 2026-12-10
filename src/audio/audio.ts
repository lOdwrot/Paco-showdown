import type { Snapshot } from '../game/snapshot.ts';
import type { GameEventType } from '../game/types.ts';
import type { LoopSpec } from './synth.ts';
import {
  GAME_OVER, HEART_FANFARE, INTRO, LEVEL_CLEAR, MENU_THEME, MONSTER_THEME, MusicPlayer, ROLE_STING,
  XMAS_GAME_OVER, XMAS_INTRO, XMAS_LEVEL_CLEAR, XMAS_ROLE_STING, XMAS_THEME, playSong, type Song,
} from './songs.ts';
import { Synth } from './synth.ts';

/** Looping background sounds, keyed by name (used by the game and the dev sound test). */
const LOOPS: Record<string, LoopSpec> = {
  monster: { wave: 'sawtooth', base: 70, depth: 20, rate: 11, vol: 0.05 },
  eyes: { wave: 'square', base: 900, depth: 350, rate: 9, lfoWave: 'sawtooth', vol: 0.04 },
  fright: { wave: 'square', base: 260, depth: 90, rate: 7, lfoWave: 'sawtooth', vol: 0.05 },
  siren: { wave: 'sine', base: 520, depth: 110, rate: 4, vol: 0.07 },
};

export type VolumeKey = 'master' | 'sfx' | 'music';
export const VOLUME_KEYS: VolumeKey[] = ['master', 'sfx', 'music'];

/** Clamps to 0..100 and rounds to the nearest 10 %. */
export function snapVolume(percent: number): number {
  if (!Number.isFinite(percent)) return 100;
  return Math.max(0, Math.min(100, Math.round(percent / 10) * 10));
}

function loadVolume(k: VolumeKey): number {
  const raw = localStorage.getItem(`paco.vol.${k}`);
  return raw === null ? 100 : snapVolume(Number(raw));
}

type SoundName = GameEventType | 'blip' | 'select' | 'monsterGulp';

/** Everything the DEV OPTIONS sound test can play. */
export const SOUND_TEST = {
  effects: [
    'dot', 'power', 'ghostEaten', 'monsterGulp', 'pacoCaught', 'death', 'wallSmash', 'monsterStart',
    'ready', 'blip', 'select',
  ] as SoundName[],
  jingles: ['intro', 'roleReveal', 'levelClear', 'heartFull', 'gameOver'] as SoundName[],
  music: [
    ['MENU THEME', MENU_THEME],
    ['MONSTER THEME', MONSTER_THEME],
    ['XMAS THEME', XMAS_THEME],
  ] as [string, Song][],
  loops: ['siren', 'fright', 'eyes', 'monster'],
};

/**
 * Turns snapshots into sound. One-shot effects come from snapshot events (each
 * `seq` is played once); looping background sounds are derived from state.
 */
export class GameAudio {
  readonly synth = new Synth();
  readonly music = new MusicPlayer(this.synth);
  private lastSeq = 0;
  private waka = false;
  /** Consecutive wall smashes (pitch climbs), reset after a short pause. */
  /** Dev sound test active: menu music must not override what the tester picked. */
  private soundTest = false;
  private smashCombo = 0;
  private lastSmashAt = 0;
  /** Christmas skin picked: festive music, jingles and bell-flavoured effects. */
  private festiveOn = false;

  constructor() {
    this.synth.setMuted(localStorage.getItem('paco.muted') === '1');
    for (const k of VOLUME_KEYS) this.synth.setLevel(k, loadVolume(k) / 100);
  }

  /** Volume in percent (0..100, steps of 10). */
  volume(which: VolumeKey): number {
    return Math.round(this.synth.levels[which] * 100);
  }

  setVolume(which: VolumeKey, percent: number): void {
    const p = snapVolume(percent);
    this.synth.setLevel(which, p / 100);
    localStorage.setItem(`paco.vol.${which}`, String(p));
  }

  unlock(): void {
    this.synth.unlock();
  }

  toggleMute(): boolean {
    this.synth.setMuted(!this.synth.muted);
    localStorage.setItem('paco.muted', this.synth.muted ? '1' : '0');
    return this.synth.muted;
  }

  get festive(): boolean {
    return this.festiveOn;
  }

  /** Switches the festive (Christmas) sound set; a playing menu theme swaps to match. */
  setFestive(on: boolean): void {
    if (on === this.festiveOn) return;
    this.festiveOn = on;
    const p = this.music.playing;
    if (!this.soundTest && (p === MENU_THEME || p === XMAS_THEME)) this.music.play(this.menuTheme);
  }

  /** The menu loop for the current sound set. */
  get menuTheme(): Song {
    return this.festiveOn ? XMAS_THEME : MENU_THEME;
  }

  /** Menu theme on/off (menus call this; starting a game stops it). */
  menuMusic(on: boolean): void {
    if (this.soundTest) return;
    if (on) this.music.play(this.menuTheme);
    else this.music.stop();
  }

  /** Little glockenspiel "ding": a sine tone with a quiet octave overtone. */
  private bell(freq: number, at = 0, vol = 0.1, len = 0.35): void {
    this.synth.tone(freq, len, { wave: 'sine', vol, at });
    this.synth.tone(freq * 2, len * 0.6, { wave: 'sine', vol: vol * 0.35, at });
  }

  /** A couple of sleigh-bell shakes (bright noise hits). */
  private sleigh(at = 0, hits = 3, vol = 0.12): void {
    for (let i = 0; i < hits; i++) this.synth.noise(0.05, { vol, at: at + i * 0.045, cutoff: 7000 });
  }

  /** Dev sound test: plays one sound by name, a looping song, a background loop, or stops everything. */
  testPlay(kind: 'sound' | 'music' | 'loop' | 'stop', name = ''): void {
    this.unlock();
    this.soundTest = true;
    if (kind === 'sound') this.play(name as SoundName);
    else if (kind === 'music') {
      this.synth.setLoop(null);
      const song = SOUND_TEST.music.find(([n]) => n === name)?.[1];
      if (song) this.music.play(song);
    } else if (kind === 'loop') {
      this.music.stop();
      this.synth.setLoop(name, LOOPS[name]);
    } else {
      this.music.stop();
      this.synth.setLoop(null);
    }
  }

  /** Leaves the sound test (menu music takes over again on the next call). */
  endSoundTest(): void {
    if (!this.soundTest) return;
    this.soundTest = false;
    this.music.stop();
    this.synth.setLoop(null);
  }

  get muted(): boolean {
    return this.synth.muted;
  }

  /** Call when a new game starts so its events aren't confused with the last one. */
  reset(): void {
    this.lastSeq = 0;
    this.synth.setLoop(null);
    this.stopMonsterMusic();
  }

  stop(): void {
    this.synth.setLoop(null);
    this.stopMonsterMusic();
  }

  private stopMonsterMusic(): void {
    if (this.music.playing === MONSTER_THEME) this.music.stop();
  }

  update(s: Snapshot): void {
    for (const e of s.events) {
      if (e.seq <= this.lastSeq) continue;
      this.lastSeq = e.seq;
      // A full heart gets its own fanfare instead of the level-clear jingle.
      if (e.type === 'levelClear' && s.heartAnim >= 0) continue;
      // Eating a ghost as Paco-Monster gets its own, heavier sound.
      this.play(e.type === 'ghostEaten' && s.monsterLeft > 0 ? 'monsterGulp' : e.type);
    }
    this.updateLoop(s);
  }

  private updateLoop(s: Snapshot): void {
    const sy = this.synth;
    const monster = s.phase === 'playing' && s.monsterLeft > 0;
    if (monster) this.music.play(MONSTER_THEME);
    else this.stopMonsterMusic();
    if (s.phase !== 'playing') return sy.setLoop(null);
    if (monster) return sy.setLoop('monster', LOOPS.monster);
    if (s.ghosts.some((g) => g.state === 'eyes' || g.state === 'entering'))
      return sy.setLoop('eyes', LOOPS.eyes);
    if (s.frightLeft > 0)
      return sy.setLoop('fright', LOOPS.fright);
    const progress = 1 - s.dotsLeft / Math.max(1, s.dotsTotal);
    sy.setLoop('siren', { ...LOOPS.siren!, base: 420 + progress * 260, rate: 2.8 + progress * 2.5 });
  }

  play(type: SoundName): void {
    if (this.festiveOn && this.playFestive(type)) return;
    const sy = this.synth;
    switch (type) {
      case 'intro':
        playSong(sy, INTRO);
        break;
      case 'ready':
        sy.tone(660, 0.08, { vol: 0.12 });
        sy.tone(990, 0.12, { vol: 0.12, at: 0.1 });
        break;
      case 'dot':
        this.waka = !this.waka;
        sy.tone(this.waka ? 220 : 480, 0.09, { wave: 'triangle', vol: 0.35, slideTo: this.waka ? 480 : 220 });
        break;
      case 'power':
        sy.tone(300, 0.15, { vol: 0.15, slideTo: 900 });
        break;
      case 'ghostEaten':
        sy.tone(180, 0.32, { vol: 0.18, slideTo: 1800 });
        break;
      case 'pacoCaught':
        sy.tone(140, 0.25, { wave: 'sawtooth', vol: 0.12, slideTo: 90 });
        break;
      case 'death':
        for (let i = 0; i < 9; i++) sy.tone(820 - i * 70, 0.11, { vol: 0.14, at: i * 0.11, slideTo: 420 - i * 35 });
        sy.tone(160, 0.06, { vol: 0.2, at: 1.08 });
        sy.tone(160, 0.06, { vol: 0.2, at: 1.2 });
        break;
      case 'levelClear':
        playSong(sy, LEVEL_CLEAR);
        break;
      case 'monsterStart':
        // Transformation: rising growl, a thunderous boom, then a brassy power chord.
        sy.noise(0.9, { vol: 0.4, cutoff: 1400, sweepTo: 90 });
        sy.tone(70, 0.8, { wave: 'sawtooth', vol: 0.2, slideTo: 280 });
        sy.tone(35, 0.9, { wave: 'square', vol: 0.2, at: 0.8, slideTo: 28 });
        sy.noise(0.5, { vol: 0.45, cutoff: 500, sweepTo: 60, at: 0.8 });
        for (const f of [147, 220, 294]) sy.tone(f, 0.5, { wave: 'sawtooth', vol: 0.1, at: 0.85 });
        break;
      case 'wallSmash': {
        // Crunch + stone rumble; successive smashes climb in pitch like a combo.
        const now = performance.now();
        this.smashCombo = now - this.lastSmashAt < 700 ? Math.min(this.smashCombo + 1, 8) : 0;
        this.lastSmashAt = now;
        const up = 2 ** (this.smashCombo / 12);
        sy.noise(0.2, { vol: 0.4, cutoff: 1100, sweepTo: 120 });
        sy.noise(0.07, { vol: 0.25, cutoff: 5000, sweepTo: 800 });
        sy.tone(110 * up, 0.16, { wave: 'square', vol: 0.14, slideTo: 40 });
        sy.tone(660 * up, 0.05, { wave: 'triangle', vol: 0.1, at: 0.02, slideTo: 220 });
        break;
      }
      case 'monsterGulp':
        // Big chomp: low "nom", a bite crunch and a rising victory tail.
        sy.tone(160, 0.18, { wave: 'sawtooth', vol: 0.2, slideTo: 50 });
        sy.noise(0.12, { vol: 0.3, cutoff: 2500, sweepTo: 200 });
        for (let i = 0; i < 3; i++) sy.tone(294 * 2 ** (i / 3), 0.07, { wave: 'square', vol: 0.12, at: 0.15 + i * 0.06 });
        break;
      case 'heartFull':
        // Lands as the heart reaches the middle of the screen.
        playSong(sy, HEART_FANFARE, { at: 0.45 });
        break;
      case 'roleReveal':
        playSong(sy, ROLE_STING);
        break;
      case 'gameOver':
        playSong(sy, GAME_OVER);
        break;
      case 'blip':
        sy.tone(880, 0.05, { vol: 0.1 });
        break;
      case 'select':
        sy.tone(660, 0.06, { vol: 0.12 });
        sy.tone(1320, 0.08, { vol: 0.12, at: 0.06 });
        break;
    }
  }

  /** Christmas variants of sounds; returns false to fall back to the normal sound. */
  private playFestive(type: SoundName): boolean {
    const sy = this.synth;
    switch (type) {
      case 'intro':
        playSong(sy, XMAS_INTRO);
        return true;
      case 'levelClear':
        playSong(sy, XMAS_LEVEL_CLEAR);
        return true;
      case 'gameOver':
        playSong(sy, XMAS_GAME_OVER);
        return true;
      case 'roleReveal':
        playSong(sy, XMAS_ROLE_STING);
        return true;
      case 'ready':
        this.bell(1047, 0, 0.12);
        this.bell(1568, 0.1, 0.12);
        this.sleigh(0.05);
        return true;
      case 'dot':
        // Normal waka plus a tiny high bell tick on every other dot.
        this.waka = !this.waka;
        sy.tone(this.waka ? 220 : 480, 0.09, { wave: 'triangle', vol: 0.3, slideTo: this.waka ? 480 : 220 });
        if (this.waka) this.bell(2093, 0, 0.035, 0.12);
        return true;
      case 'power':
        [1047, 1319, 1568, 2093].forEach((f, i) => this.bell(f, i * 0.06, 0.1, 0.25));
        this.sleigh(0, 4, 0.1);
        return true;
      case 'ghostEaten':
        sy.tone(180, 0.3, { vol: 0.14, slideTo: 1800 });
        this.bell(2093, 0.22, 0.1);
        this.bell(2637, 0.3, 0.08);
        return true;
      case 'blip':
        this.bell(1760, 0, 0.09, 0.15);
        return true;
      case 'select':
        this.bell(1319, 0, 0.1, 0.2);
        this.bell(1976, 0.07, 0.1, 0.3);
        this.sleigh(0.02, 3, 0.08);
        return true;
      default:
        return false;
    }
  }
}
