/**
 * Skin catalogue (data only – safe to import from the simulation).
 * Pixel-art accessories for each id live in src/render/sprites.ts.
 * To add a skin: add an entry here, then draw its accessory in sprites.ts
 * (see .claude/skills/add-skin/SKILL.md).
 */
export interface PacSkin {
  id: string;
  name: string;
  body: string;
  blurb: string;
  /** Christmas skin: picking it switches the game to festive music, sounds and snow. */
  festive?: boolean;
}

export interface GhostSkin {
  id: string;
  name: string;
  body: string;
  blurb: string;
  festive?: boolean;
}

export const PAC_SKINS: readonly PacSkin[] = [
  { id: 'classic', name: 'PACO', body: '#ffe600', blurb: 'The original chomper' },
  { id: 'girl', name: 'PACO-GIRL', body: '#ffe600', blurb: 'Bow, lashes & style' },
  { id: 'president', name: 'PACO-PRESIDENT', body: '#ffe600', blurb: 'Top hat & monocle' },
  { id: 'punk', name: 'PACO-PUNK', body: '#ffe600', blurb: 'Mohawk of fury' },
  { id: 'ninja', name: 'PACO-NINJA', body: '#ffd000', blurb: 'Silent but hungry' },
  { id: 'cool', name: 'PACO-COOL', body: '#ffe600', blurb: 'Shades on, always' },
  { id: 'queen', name: 'PACO QUEEN', body: '#ffe600', blurb: 'Tiara & royal robe' },
  { id: 'king', name: 'PACO KING', body: '#ffe600', blurb: 'Crown & ermine cape' },
  { id: 'pope', name: 'PACO POPE', body: '#ffe600', blurb: 'Mitre & holy mantle' },
  { id: 'santa', name: 'PACO SANTA', body: '#ffe600', blurb: 'Ho-ho-hungry!', festive: true },
  { id: 'elf', name: 'PACO ELF', body: '#ffe600', blurb: "Santa's little helper", festive: true },
  { id: 'reindeer', name: 'PACO REINDEER', body: '#c88040', blurb: 'Antlers & a red nose', festive: true },
  { id: 'gingerbread', name: 'PACO GINGER', body: '#8a5428', blurb: 'Iced, spiced & angry', festive: true },
];

export const GHOST_SKINS: readonly GhostSkin[] = [
  { id: 'blaze', name: 'BLAZE', body: '#ff2020', blurb: 'Hot on your tail' },
  { id: 'bubblegum', name: 'BUBBLEGUM', body: '#ffb8ff', blurb: 'Sweet ambusher' },
  { id: 'frosty', name: 'FROSTY', body: '#00ffff', blurb: 'Cold & tricky' },
  { id: 'pumpkin', name: 'PUMPKIN', body: '#ffb852', blurb: 'Shy, then spooky' },
  { id: 'count', name: 'COUNT BOO', body: '#a040ff', blurb: 'Vampire cape' },
  { id: 'sirspook', name: 'SIR SPOOK', body: '#30d050', blurb: 'Top hat gentleman' },
  { id: 'pirate', name: 'GHOSTBEARD', body: '#8090b0', blurb: 'Arr, eyepatch' },
  { id: 'wisp', name: 'LADY WISP', body: '#f0f0ff', blurb: 'Elegant & eerie' },
  { id: 'gqueen', name: 'GHOST QUEEN', body: '#40c890', blurb: 'Haunts with grace' },
  { id: 'gking', name: 'GHOST KING', body: '#d02870', blurb: 'Rules the maze' },
  { id: 'gpope', name: 'GHOST POPE', body: '#c8b8f0', blurb: 'Holy haunting' },
  { id: 'gsanta', name: 'GHOST SANTA', body: '#e83838', blurb: 'Ho-ho-BOO!', festive: true },
  { id: 'gelf', name: 'GHOST ELF', body: '#90e060', blurb: 'Naughty list helper', festive: true },
  { id: 'gdeer', name: 'GHOST DEER', body: '#a06030', blurb: 'Glowing red nose', festive: true },
  { id: 'gginger', name: 'GHOST GINGER', body: '#8a5428', blurb: 'Run, run, fast as you can', festive: true },
];

/** Default ghost skin per slot for AI ghosts. */
export const DEFAULT_GHOST_SKINS = ['blaze', 'bubblegum', 'frosty', 'pumpkin'] as const;

export function pacSkin(id: string): PacSkin {
  return PAC_SKINS.find((s) => s.id === id) ?? PAC_SKINS[0]!;
}

export function ghostSkin(id: string): GhostSkin {
  return GHOST_SKINS.find((s) => s.id === id) ?? GHOST_SKINS[0]!;
}

/** Assigns a skin per ghost slot: humans use their choice; AI fill with unused defaults. */
export function assignGhostSkins(owners: (string | null)[], chosen: Map<string, string>): string[] {
  const used = new Set<string>();
  owners.forEach((o) => o && used.add(chosen.get(o) ?? 'blaze'));
  const pool = [...DEFAULT_GHOST_SKINS, ...GHOST_SKINS.map((s) => s.id)].filter((id, i, a) => a.indexOf(id) === i);
  return owners.map((o, slot) => {
    if (o) return chosen.get(o) ?? DEFAULT_GHOST_SKINS[slot]!;
    const pref = DEFAULT_GHOST_SKINS[slot]!;
    if (!used.has(pref)) {
      used.add(pref);
      return pref;
    }
    const free = pool.find((id) => !used.has(id)) ?? pref;
    used.add(free);
    return free;
  });
}

/** True when the skin is one of the Christmas ones (santa, elf, reindeer, gingerbread). */
export function isFestiveSkin(id: string): boolean {
  return [...PAC_SKINS, ...GHOST_SKINS].some((s) => s.id === id && s.festive === true);
}
