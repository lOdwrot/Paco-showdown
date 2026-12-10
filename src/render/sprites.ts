import { ghostSkin, pacSkin } from '../skins/catalog.ts';
import type { Dir } from '../game/types.ts';
import { PixelGrid, type Overlay } from './pixels.ts';

/**
 * All character sprites, generated at runtime from code.
 * Sprite canvases are SPRITE×SPRITE native pixels, centred on the actor.
 * Paco is drawn facing right and rotated/mirrored at draw time (like the arcade).
 */
export const SPRITE = 20;
const C = SPRITE / 2;
const K = '#000000';
const W = '#ffffff';

// ------------------------------------------------------------------ Paco

/** Mouth half-angles for the 4-frame chomp cycle. */
const MOUTH = [0.12, 0.45, 0.85, 0.45];

interface PacAccessory {
  eye: boolean;
  overlays: Overlay[];
}

/** Accessories for each Paco skin, in the facing-right frame of reference. */
const PAC_ACCESSORIES: Record<string, PacAccessory> = {
  classic: { eye: false, overlays: [] },
  girl: {
    eye: true,
    overlays: [
      {
        x: 3,
        y: 1,
        rows: ['RR...RR', 'RRR.RRR', 'RRRKRRR', 'RRR.RRR', 'RR...RR'],
        pal: { R: '#ff2050', K: '#ffd0e0' },
      },
      { x: 9, y: 4, rows: ['k.k.k', '.....'], pal: { k: K } }, // lashes
      { x: 11, y: 14, rows: ['k'], pal: { k: '#a03000' } }, // beauty mark
    ],
  },
  president: {
    eye: true,
    overlays: [
      {
        x: 5,
        y: 0,
        // Silver rim + sheen so the black hat stays readable on the black maze background.
        rows: ['..LLLLLL..', '..LKHKKL..', '..LKHKKL..', '..LRRRRL..', 'LLLLLLLLLL'],
        pal: { K: '#2a2e40', H: '#8a94b8', L: '#b8c0d8', R: '#e01828' },
      },
      { x: 9, y: 5, rows: ['YYYY', 'Y..Y', 'Y..Y', 'YYYY', '.Y..', 'Y...', 'Y...'], pal: { Y: '#f0c020' } },
    ],
  },
  punk: {
    eye: true,
    overlays: [
      { x: 5, y: 0, rows: ['.G..G..G', '.GG.GG.G', 'GGGGGGGG', '.MMMMMM.'], pal: { G: '#20e040', M: '#ff30c0' } },
      { x: 9, y: 4, rows: ['kk.', '..k'], pal: { k: K } },
    ],
  },
  ninja: {
    eye: false,
    overlays: [
      { x: 4, y: 5, rows: ['RRRRRRRRRRR', 'RRRRRRWWkRR', 'RRRRRRRRRRR'], pal: { R: '#d01818', W: W, k: K } },
      { x: 0, y: 5, rows: ['.RRR', 'RR..', 'R...', '.R..'], pal: { R: '#d01818' } },
    ],
  },
  cool: {
    eye: false,
    overlays: [{ x: 7, y: 5, rows: ['KKKKKKK', '.KKWKKK', '..KKKK.'], pal: { K: '#101010', W: '#80c0ff' } }],
  },
  queen: {
    eye: true,
    overlays: [
      {
        x: 5,
        y: 0,
        rows: ['....P....', '.Y..Y..Y.', 'YWYYPYYWY', 'YYYYYYYYY'],
        pal: { Y: '#f0c020', W: '#fff8f0', P: '#ff40a0' },
      },
      { x: 9, y: 5, rows: ['k.k.k'], pal: { k: K } }, // lashes
      { x: 1, y: 6, rows: ['.VV', 'VV.', 'VV.', 'VV.', 'VV.', 'VV.', '.VV'], pal: { V: '#9030d0' } }, // robe
    ],
  },
  king: {
    eye: true,
    overlays: [
      {
        x: 5,
        y: 0,
        rows: ['Y...Y...Y', 'YY.YYY.YY', 'YRYYBYYRY', 'YYYYYYYYY'],
        pal: { Y: '#f0c020', R: '#e02020', B: '#2060ff' },
      },
      { x: 1, y: 6, rows: ['.RR', 'RW.', 'RR.', 'RR.', 'RW.', 'RR.', '.RR'], pal: { R: '#d01818', W: W } }, // cape
    ],
  },
  pope: {
    eye: true,
    overlays: [
      {
        // White mitre with a gold cross and gold band.
        x: 5,
        y: 0,
        rows: ['...WWW...', '..WWGWW..', '.WWGGGWW.', '.WWWGWWW.', 'GGGGGGGGG'],
        pal: { W: '#f8f8f0', G: '#d8a010' },
      },
      { x: 1, y: 6, rows: ['.WW', 'WG.', 'WW.', 'WW.', 'WG.', 'WW.', '.WW'], pal: { W: '#f8f8f0', G: '#d8a010' } }, // mantle
    ],
  },
  santa: {
    eye: true,
    overlays: [
      {
        // Red hat flopping backwards with a white pom-pom and white brim.
        x: 0,
        y: 0,
        rows: ['.......RRRR....', '....RRRRRRRRR..', '..RRRRRRRRRRRR.', 'WWR..RRRRRRRRR.', 'WW..WWWWWWWWWWW'],
        pal: { R: '#e01818', W: '#f8f8f0' },
      },
      { x: 8, y: 9, rows: ['PP'], pal: { P: '#ff8060' } }, // rosy cheek
      { x: 6, y: 13, rows: ['WWWWWW..', 'WWWWWWW.', '.WWWWW..', '..WWW...'], pal: { W: '#f8f8f0' } }, // beard
    ],
  },
  reindeer: {
    eye: true,
    overlays: [
      { x: 5, y: 0, rows: ['B.B..B.B', 'BBB..BBB', '.B....B.', '.BB..BB.'], pal: { B: '#f0d8a0' } }, // antlers
      { x: 12, y: 4, rows: ['RR', 'RR'], pal: { R: '#ff2020' } }, // red nose
      { x: 3, y: 7, rows: ['DD', 'D.'], pal: { D: '#7a4818' } }, // ear
    ],
  },
  gingerbread: {
    eye: false,
    overlays: [
      // White icing zigzag across the forehead.
      { x: 4, y: 5, rows: ['....W', '..WW.', '..W..', 'WW...', 'W....'], pal: { W: '#fff8f0' } },
      { x: 10, y: 5, rows: ['.BB', 'WW.', 'WK.'], pal: { B: '#60c0ff', W: '#fff8f0', K: K } }, // angry brow + iced eye
      { x: 5, y: 9, rows: ['R.R.R', '.R.R.'], pal: { R: '#ff2040' } }, // red icing teeth
      { x: 11, y: 12, rows: ['G.', '.R'], pal: { G: '#30d040', R: '#ff2040' } }, // gumdrop buttons
      { x: 5, y: 13, rows: ['.B...B.', 'B.B.B.B'], pal: { B: '#60c0ff' } }, // blue icing
      { x: 7, y: 15, rows: ['WWWWWWW'], pal: { W: '#fff8f0' } }, // white icing
    ],
  },
  elf: {
    eye: true,
    overlays: [
      {
        // Pointy green hat with a golden bell and red band.
        x: 3,
        y: 0,
        rows: ['B..........', '.G.........', '..GG.......', '..GGGGG....', '..GGGGGGGG.', '.RRRRRRRRRR'],
        pal: { G: '#20b040', R: '#e01818', B: '#ffd040' },
      },
      { x: 0, y: 6, rows: ['OO....', 'OEEO..', '.OEEEE'], pal: { E: '#ffe600', O: '#b08000' } }, // pointy ear
      { x: 8, y: 9, rows: ['PP'], pal: { P: '#ff8060' } }, // rosy cheek
    ],
  },
};

function pacGrid(body: string, mouth: number, acc: PacAccessory | null, monster = false): PixelGrid {
  const g = new PixelGrid(SPRITE, SPRITE);
  for (let y = 0; y < SPRITE; y++)
    for (let x = 0; x < SPRITE; x++) {
      const dx = x + 0.5 - C;
      const dy = y + 0.5 - C;
      if (dx * dx + dy * dy > 6.6 * 6.6) continue;
      if (Math.abs(Math.atan2(dy, dx)) < mouth) continue;
      g.set(x, y, body);
    }
  if (acc) {
    if (acc.eye) g.overlay({ x: 10, y: 6, rows: ['kk', 'kk'], pal: { k: K } });
    for (const o of acc.overlays) g.overlay(o);
  }
  if (monster) {
    g.overlay({ x: 9, y: 4, rows: ['kk...', '.kkk.', '..RR.', '..RR.'], pal: { k: K, R: '#ff0000' } });
    // Teeth along the mouth edges.
    const t = Math.tan(mouth);
    for (let dx = 2; dx <= 5; dx += 2) {
      const dy = Math.round(dx * t);
      g.set(C + dx, C - dy, W);
      g.set(C + dx, C + dy - 1, W);
    }
  }
  return g;
}

const cache = new Map<string, HTMLCanvasElement>();
function cached(key: string, make: () => PixelGrid): HTMLCanvasElement {
  let c = cache.get(key);
  if (!c) {
    c = make().toCanvas();
    cache.set(key, c);
  }
  return c;
}

/** Facing-right Paco frame. frame = 0..3 (chomp cycle). */
export function pacFrame(skinId: string, frame: number, monster = false, monsterHot = false): HTMLCanvasElement {
  const skin = pacSkin(skinId);
  const body = monster && monsterHot ? '#ff8a00' : skin.body;
  return cached(`pac:${skin.id}:${frame}:${monster}:${monsterHot}`, () =>
    pacGrid(body, MOUTH[frame % 4]!, PAC_ACCESSORIES[skin.id] ?? null, monster),
  );
}

/** Death animation frame, progress 0..1 (mouth opens until Paco vanishes). */
export function pacDeathFrame(skinId: string, progress: number): HTMLCanvasElement {
  const step = Math.min(15, Math.floor(progress * 16));
  const skin = pacSkin(skinId);
  return cached(`pacdeath:${skin.id}:${step}`, () => pacGrid(skin.body, 0.2 + (step / 15) * (Math.PI - 0.15), null));
}

/** Rotation (radians) and mirror to apply to a facing-right sprite. */
export function pacTransform(dir: Dir): { rot: number; flip: boolean } {
  switch (dir) {
    case 'left':
      return { rot: 0, flip: true };
    case 'up':
      return { rot: -Math.PI / 2, flip: false };
    case 'down':
      return { rot: Math.PI / 2, flip: false };
    default:
      return { rot: 0, flip: false };
  }
}

// ------------------------------------------------------------------ Ghosts

const GHOST_BODY = [
  '.....####.....',
  '...########...',
  '..##########..',
  '.############.',
  '.############.',
  '##############',
  '##############',
  '##############',
  '##############',
  '##############',
  '##############',
  '##############',
];
const GHOST_SKIRT = [
  ['##.###..###.##', '#...##..##...#'],
  ['####.####.####', '.##...##...##.'],
];
const BX = 3; // body offset inside the sprite
const BY = 3;

const EYE_WHITE = ['.##.', '####', '####', '####', '.##.'];
const PUPIL: Record<Dir, [number, number]> = { right: [2, 2], left: [0, 2], up: [1, 0], down: [1, 3] };
const EYE_SHIFT: Record<Dir, [number, number]> = { right: [1, 0], left: [-1, 0], up: [0, -1], down: [0, 1] };

interface GhostAccessory {
  /** Drawn in every visible state except eyes-only (hats, stems…). */
  top?: Overlay[];
  /** Drawn only in the normal (not frightened) state. */
  face?: Overlay[];
  /** Pupil colour in the normal look (default blue). */
  pupil?: string;
}

const GHOST_ACCESSORIES: Record<string, GhostAccessory> = {
  pumpkin: { top: [{ x: 9, y: 0, rows: ['..GG', '.GG.', '.G..'], pal: { G: '#20a020' } }] },
  count: {
    top: [
      { x: 8, y: 3, rows: ['KKKK'], pal: { K: '#3a1060' } },
      { x: 6, y: 4, rows: ['KKKKKKKK', '..KKKK..', '...KK...'], pal: { K: '#3a1060' } },
      { x: 2, y: 9, rows: ['R..............R', 'R..............R', 'RR............RR'], pal: { R: '#d01020' } },
    ],
    face: [{ x: 8, y: 13, rows: ['W..W', 'W..W'], pal: { W } }],
  },
  sirspook: {
    top: [{ x: 5, y: 0, rows: ['..KKKKKK..', '..RRRRRR..', 'KKKKKKKKKK'], pal: { K: '#111111', R: '#c01020' } }],
    face: [
      {
        x: 10,
        y: 5,
        rows: ['.YYYY.', 'Y....Y', 'Y....Y', 'Y....Y', 'Y....Y', '.YYYY.', '.Y....', 'Y.....'],
        pal: { Y: '#f0c020' },
      },
    ],
  },
  pirate: {
    top: [
      { x: 6, y: 3, rows: ['..RRRR..', 'RRRRRRRR'], pal: { R: '#e02020' } },
      { x: 16, y: 4, rows: ['RR.', '.RR', 'R..'], pal: { R: '#e02020' } },
    ],
    face: [
      { x: 4, y: 6, rows: ['KKKKK', 'KKKKK', 'KKKKK', 'KKKKK', '.KKK.'], pal: { K: '#101010' } },
      { x: 9, y: 6, rows: ['KKKKKK'], pal: { K: '#101010' } },
    ],
  },
  wisp: { top: [{ x: 12, y: 1, rows: ['P...P', 'PP.PP', 'PPKPP', 'PP.PP'], pal: { P: '#ff60b0', K: '#ffd0e8' } }] },
  gqueen: {
    top: [{ x: 7, y: 0, rows: ['..PP..', 'Y.PP.Y', 'YYYYYY'], pal: { Y: '#f0c020', P: '#ff40a0' } }],
    face: [
      { x: 5, y: 5, rows: ['k.k...k.k'], pal: { k: K } },
      { x: 9, y: 13, rows: ['RR'], pal: { R: '#ff2050' } },
    ],
  },
  gpope: {
    top: [{ x: 6, y: 0, rows: ['...W...', '..WGW..', '.WGGGW.', '.WWGWW.', 'GGGGGGG'], pal: { W: '#f8f8f0', G: '#d8a010' } }],
    face: [{ x: 9, y: 11, rows: ['.G.', 'GGG', '.G.', '.G.'], pal: { G: '#d8a010' } }],
  },
  gsanta: {
    top: [
      {
        x: 2,
        y: 0,
        rows: ['......RRRR....', '....RRRRRRR...', '..RRRRRRRRRR..', 'WWR.RRRRRRRRR.', 'WW.WWWWWWWWWW.'],
        pal: { R: '#a00818', W: '#f8f8f0' },
      },
    ],
    face: [
      { x: 4, y: 11, rows: ['W..........W', 'WWWWWWWWWWWW', '.WWWWWWWWWW.', '..WWWWWWWW..', '....WWWW....'], pal: { W: '#f8f8f0' } },
    ],
  },
  gelf: {
    top: [{ x: 5, y: 0, rows: ['B.........', '.GG.......', '.GGGGGG...', '.RRRRRRRR.'], pal: { G: '#108030', R: '#e01818', B: '#ffd040' } }],
    face: [
      { x: 1, y: 6, rows: ['BB.', '.BB'], pal: { B: '#90e060' } }, // ears
      { x: 16, y: 6, rows: ['.BB', 'BB.'], pal: { B: '#90e060' } },
      { x: 8, y: 12, rows: ['R..R', '.RR.'], pal: { R: '#e01818' } }, // grin
    ],
  },
  gdeer: {
    top: [{ x: 4, y: 0, rows: ['B.B......B.B', 'BBB......BBB', '.B........B.', '..BB....BB..'], pal: { B: '#f0d8a0' } }],
    face: [{ x: 9, y: 11, rows: ['RR', 'RR'], pal: { R: '#ff2020' } }],
  },
  gginger: {
    pupil: '#60c0ff',
    top: [
      { x: 6, y: 3, rows: ['..W.W.W.', 'WW.W.W.W'], pal: { W: '#fff8f0' } }, // forehead icing
    ],
    face: [
      { x: 3, y: 13, rows: ['..W...W...W...', 'WW.WWW.WWW.WWW'], pal: { W: '#fff8f0' } }, // hem icing
      { x: 3, y: 11, rows: ['R.R', '.R.'], pal: { R: '#ff2040' } }, // icing cheeks
      { x: 14, y: 11, rows: ['R.R', '.R.'], pal: { R: '#ff2040' } },
      { x: 9, y: 10, rows: ['G', 'R', 'G'], pal: { G: '#30d040', R: '#ff2040' } }, // gumdrop buttons
    ],
  },
  gking: {
    top: [
      { x: 6, y: 0, rows: ['Y..YY..Y', 'YY.YY.YY', 'YRYBBYRY', 'YYYYYYYY'], pal: { Y: '#f0c020', R: '#e02020', B: '#2060ff' } },
    ],
    face: [{ x: 6, y: 12, rows: ['WW....WW', '.WWWWWW.'], pal: { W } }],
  },
};

export type GhostLook = 'normal' | 'fright' | 'flash' | 'eyes';

/** Ghost sprite for a skin/look/direction/skirt frame (0|1). */
export function ghostFrame(skinId: string, look: GhostLook, dir: Dir, frame: number): HTMLCanvasElement {
  const skin = ghostSkin(skinId);
  const f = frame & 1;
  return cached(`ghost:${skin.id}:${look}:${dir}:${f}`, () => {
    const g = new PixelGrid(SPRITE, SPRITE);
    const acc = GHOST_ACCESSORIES[skin.id] ?? {};
    if (look !== 'eyes') {
      const body = look === 'normal' ? skin.body : look === 'fright' ? '#2121ff' : W;
      g.stamp(GHOST_BODY, BX, BY, body);
      g.stamp(GHOST_SKIRT[f]!, BX, BY + GHOST_BODY.length, body);
    }
    if (look === 'fright' || look === 'flash') {
      const face = look === 'fright' ? '#ffb8ae' : '#ff0000';
      g.stamp(['##', '##'], BX + 4, BY + 5, face);
      g.stamp(['##', '##'], BX + 8, BY + 5, face);
      g.stamp(['.##..##..##.', '#..##..##..#'], BX + 1, BY + 9, face);
    } else {
      const [sx, sy] = EYE_SHIFT[dir];
      const [px, py] = PUPIL[dir];
      for (const ex of [BX + 2, BX + 8]) {
        g.stamp(EYE_WHITE, ex + sx, BY + 3 + sy, W);
        g.stamp(['##', '##'], ex + sx + px, BY + 3 + sy + py, look === 'normal' ? (acc.pupil ?? '#2121ff') : '#2121ff');
      }
    }
    if (look !== 'eyes') for (const o of acc.top ?? []) g.overlay(o);
    if (look === 'normal') for (const o of acc.face ?? []) g.overlay(o);
    return g;
  });
}

/** Thumbnail helpers for the character-select screen. */
export function pacPreview(skinId: string, frame: number): HTMLCanvasElement {
  return pacFrame(skinId, frame);
}
