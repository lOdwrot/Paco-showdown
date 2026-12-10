/**
 * Pixel-art snowfall over the character-select screens (shown while a
 * Christmas skin is picked). Draws on a low-res canvas scaled up with
 * nearest-neighbour filtering, so every flake is made of chunky pixels.
 * Cosmetic only, so plain Math.random is fine here (not simulation code).
 */

/** Flake shapes as pixel masks ('#' = white pixel, '+' = pale blue). */
const SHAPES: readonly string[][] = [
  ['#'],
  ['##', '##'],
  [' # ', '###', ' # '],
  ['+ +', ' # ', '+ +'],
  ['  #  ', '+ # +', '#####', '+ # +', '  #  '],
  ['# # #', ' ### ', '## ##', ' ### ', '# # #'],
];

interface Flake {
  x: number;
  y: number;
  vy: number;
  phase: number;
  sway: number;
  shape: number;
}

/** Screen pixels per snow pixel. */
const SCALE = 3;

export class Snow {
  private flakes: Flake[] = [];
  private w = 0;
  private h = 0;
  private on = false;

  constructor(readonly canvas: HTMLCanvasElement) {}

  /** Shows/hides the snow (call every frame with the desired state). */
  setActive(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.canvas.classList.toggle('hidden', !on);
    if (!on) this.flakes = [];
  }

  get active(): boolean {
    return this.on;
  }

  private resize(): void {
    const w = Math.ceil(window.innerWidth / SCALE);
    const h = Math.ceil(window.innerHeight / SCALE);
    if (w === this.w && h === this.h) return;
    this.w = this.canvas.width = w;
    this.h = this.canvas.height = h;
    const want = Math.round((w * h) / 450);
    while (this.flakes.length < want) this.flakes.push(this.spawn(true));
    this.flakes.length = Math.min(this.flakes.length, want);
  }

  private spawn(anywhere: boolean): Flake {
    // Bigger flakes are rarer and fall a little faster (parallax).
    const r = Math.random();
    const shape = r < 0.4 ? 0 : r < 0.6 ? 1 : r < 0.78 ? 2 : r < 0.9 ? 3 : r < 0.96 ? 4 : 5;
    return {
      x: Math.random() * this.w,
      y: anywhere ? Math.random() * this.h : -6,
      vy: 6 + shape * 2.5 + Math.random() * 6,
      phase: Math.random() * Math.PI * 2,
      sway: 2 + Math.random() * 5,
      shape,
    };
  }

  /** Advances and draws one frame. */
  draw(dt: number, time: number): void {
    if (!this.on) return;
    this.resize();
    const ctx = this.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, this.w, this.h);
    for (let i = 0; i < this.flakes.length; i++) {
      const f = this.flakes[i]!;
      f.y += f.vy * dt;
      if (f.y > this.h + 6) {
        this.flakes[i] = this.spawn(false);
        continue;
      }
      const x = Math.round(f.x + Math.sin(time * 1.3 + f.phase) * f.sway);
      const y = Math.round(f.y);
      const rows = SHAPES[f.shape]!;
      const off = Math.floor(rows[0]!.length / 2);
      for (let ry = 0; ry < rows.length; ry++) {
        const row = rows[ry]!;
        for (let rx = 0; rx < row.length; rx++) {
          const c = row[rx];
          if (c === ' ') continue;
          ctx.fillStyle = c === '#' ? 'rgba(255,255,255,0.9)' : 'rgba(170,210,255,0.7)';
          ctx.fillRect(x + rx - off, y + ry - off, 1, 1);
        }
      }
    }
  }
}
