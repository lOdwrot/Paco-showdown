import { describe, expect, it } from 'vitest';
import { INTRO, songLength } from '../src/audio/songs.ts';
import { midi } from '../src/audio/synth.ts';
import { PHASE } from '../src/config.ts';

describe('audio data', () => {
  it('intro jingle fits inside the intro freeze', () => {
    expect(songLength(INTRO)).toBeLessThanOrEqual(PHASE.introTime);
    expect(songLength(INTRO)).toBeGreaterThan(PHASE.introTime - 0.6);
  });
  it('parses note names', () => {
    expect(midi('A4')).toBe(69);
    expect(midi('C#5')).toBe(73);
    expect(midi('Bb3')).toBe(58);
  });
});

describe('menu theme', () => {
  it('all tracks have the same loop length (seamless loop)', async () => {
    const { MENU_THEME } = await import('../src/audio/songs.ts');
    const lens = MENU_THEME.tracks.map((t) => songLength({ step: MENU_THEME.step, tracks: [t] }));
    expect(new Set(lens).size).toBe(1);
    expect(lens[0]).toBeCloseTo(64 * MENU_THEME.step);
  });
});

describe('volume settings', () => {
  it('snaps volume to 10 % steps within 0..100', async () => {
    const { snapVolume } = await import('../src/audio/audio.ts');
    expect(snapVolume(0)).toBe(0);
    expect(snapVolume(44)).toBe(40);
    expect(snapVolume(45)).toBe(50);
    expect(snapVolume(-20)).toBe(0);
    expect(snapVolume(170)).toBe(100);
    expect(snapVolume(NaN)).toBe(100);
  });
});

describe('festive skins', () => {
  it('pope, santa, elf and reindeer exist for Paco and ghosts', async () => {
    const { PAC_SKINS, GHOST_SKINS } = await import('../src/skins/catalog.ts');
    const pac = PAC_SKINS.map((s) => s.id);
    const ghost = GHOST_SKINS.map((s) => s.id);
    for (const id of ['pope', 'santa', 'elf', 'reindeer', 'gingerbread']) expect(pac).toContain(id);
    for (const id of ['gpope', 'gsanta', 'gelf', 'gdeer', 'gginger']) expect(ghost).toContain(id);
    for (const s of [...PAC_SKINS, ...GHOST_SKINS]) expect(s.name.length).toBeLessThanOrEqual(14);
    expect(new Set(ghost).size).toBe(ghost.length);
  });
});

describe('festive (Christmas) mode', () => {
  it('only the Christmas skins are festive', async () => {
    const { isFestiveSkin } = await import('../src/skins/catalog.ts');
    for (const id of ['santa', 'elf', 'reindeer', 'gingerbread', 'gsanta', 'gelf', 'gdeer', 'gginger'])
      expect(isFestiveSkin(id)).toBe(true);
    for (const id of ['classic', 'pope', 'king', 'blaze', 'gpope', 'nope']) expect(isFestiveSkin(id)).toBe(false);
  });
  it('festive intro fits the intro freeze and the theme loops seamlessly', async () => {
    const { XMAS_INTRO, XMAS_THEME } = await import('../src/audio/songs.ts');
    expect(songLength(XMAS_INTRO)).toBeLessThanOrEqual(PHASE.introTime);
    expect(songLength(XMAS_INTRO)).toBeGreaterThan(PHASE.introTime - 0.6);
    const lens = XMAS_THEME.tracks.map((t) => songLength({ step: XMAS_THEME.step, tracks: [t] }));
    expect(new Set(lens).size).toBe(1);
    expect(lens[0]).toBeCloseTo(64 * XMAS_THEME.step);
  });
});
