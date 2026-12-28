import type { Kit } from '../../../shared/types.ts';

/** Joint angles in radians. 0 points down the body, positive swings to the right. */
export interface Pose { rot: number; lift: number; lean: number; armL: [number, number]; armR: [number, number]; legL: [number, number]; legR: [number, number]; head: number }
const P = (o: Partial<Pose>): Pose => ({ rot: 0, lift: 0, lean: 0, armL: [-0.25, -0.15], armR: [0.25, 0.15], legL: [-0.12, -0.05], legR: [0.12, 0.05], head: 0, ...o });
export const POSES = {
  stand: P({}),
  breathe: P({ lift: -0.6, armL: [-0.32, -0.2], armR: [0.32, 0.2] }),
  runA: P({ lean: 0.18, lift: 1, armL: [0.9, 1.7], armR: [-0.8, 0.3], legL: [-0.7, -1.5], legR: [0.75, 0.2] }),
  runB: P({ lean: 0.18, lift: 1, armL: [-0.8, 0.3], armR: [0.9, 1.7], legL: [0.75, 0.2], legR: [-0.7, -1.5] }),
  windup: P({ lean: -0.18, armL: [-1.5, -1.3], armR: [1.1, 1.5], legL: [0.1, 0.1], legR: [-1.15, -2.2] }),
  strike: P({ lean: -0.3, lift: 1, armL: [1.0, 1.3], armR: [-1.2, -1.0], legL: [-0.1, 0], legR: [1.35, 1.2] }),
  volley: P({ lean: -0.75, lift: 2, armL: [-1.7, -1.6], armR: [1.9, 2.1], legL: [-0.15, -0.1], legR: [1.85, 1.75] }),
  slide: P({ rot: -1.05, lift: -7, armL: [-0.9, -1.2], armR: [1.4, 1.7], legL: [-0.5, -1.3], legR: [0.5, 0.35] }),
  bikeUp: P({ rot: -1.2, lift: 26, armL: [-1.6, -1.2], armR: [1.4, 1.1], legL: [1.0, 0.3], legR: [-0.3, -1.1] }),
  bikeHit: P({ rot: -2.75, lift: 40, armL: [-1.7, -1.9], armR: [1.7, 1.9], legL: [-0.7, -1.5], legR: [0.55, 0.45] }),
  bikeEnd: P({ rot: -3.5, lift: 18, armL: [-2.1, -2.3], armR: [2.1, 2.3], legL: [0.4, 0.8], legR: [-0.3, -0.2] }),
  landed: P({ rot: -1.55, lift: -9, armL: [-1.6, -1.8], armR: [1.6, 1.8], legL: [-0.2, 0.5], legR: [0.3, 0.9] }),
  joyA: P({ lift: 6, armL: [-2.6, -2.9], armR: [2.6, 2.9], legL: [-0.4, -0.9], legR: [0.4, 0.9] }),
  joyB: P({ lift: 0, armL: [-2.2, -2.5], armR: [2.2, 2.5], legL: [-0.25, -0.2], legR: [0.25, 0.2] }),
  slump: P({ lean: 0.1, head: 2, lift: -1, armL: [0.35, 2.3], armR: [-0.35, -2.3], legL: [-0.2, 0.1], legR: [0.2, -0.1] }),
  ready: P({ lift: -2, armL: [-1.0, -1.5], armR: [1.0, 1.5], legL: [-0.55, 0.15], legR: [0.55, -0.15] }),
  diveR: P({ rot: 1.35, lift: 10, armL: [-2.75, -3.0], armR: [2.9, 3.05], legL: [-0.35, -0.6], legR: [0.25, 0.1] }),
  diveL: P({ rot: -1.35, lift: 10, armL: [-2.9, -3.05], armR: [2.75, 3.0], legL: [-0.25, -0.1], legR: [0.35, 0.6] }),
  beaten: P({ lift: -2, armL: [-1.6, -2.0], armR: [1.6, 2.0], legL: [-0.35, 0], legR: [0.35, 0], head: -1 }),
} satisfies Record<string, Pose>;
export type PoseName = keyof typeof POSES;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function mix(a: Pose, b: Pose, t: number): Pose {
  const j = (x: [number, number], y: [number, number]): [number, number] => [lerp(x[0], y[0], t), lerp(x[1], y[1], t)];
  return { rot: lerp(a.rot, b.rot, t), lift: lerp(a.lift, b.lift, t), lean: lerp(a.lean, b.lean, t), head: lerp(a.head, b.head, t), armL: j(a.armL, b.armL), armR: j(a.armR, b.armR), legL: j(a.legL, b.legL), legR: j(a.legR, b.legR) };
}

const DIGITS = ['757557', '26227', '71747', '71717', '55711', '74717', '74757', '71122', '75757', '75717'].map((d, i) => (i === 0 ? '75557' : d));
export const shade = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

const SIZE = 104, MID = SIZE / 2, HIP = 60;
const layer = () => { const c = document.createElement('canvas'); c.width = c.height = SIZE; return c.getContext('2d')!; };
let body: CanvasRenderingContext2D, ink: CanvasRenderingContext2D;

export interface FigureOpts { kit: Kit; front?: boolean; keeper?: boolean; scale?: number; flip?: boolean; tint?: string }

/** Draws a jointed footballer with a one-pixel outline. (x, y) is where the feet meet the grass. */
export function drawFigure(ctx: CanvasRenderingContext2D, x: number, y: number, pose: Pose, o: FigureOpts) {
  body ??= layer(); ink ??= layer();
  const g = body, { kit } = o;
  g.clearRect(0, 0, SIZE, SIZE);
  const cos = Math.cos(pose.rot), sin = Math.sin(pose.rot);
  // Body space to layer space: rotate around the hips.
  const at = (px: number, py: number): [number, number] => [MID + px * cos - py * sin, HIP + px * sin + py * cos];
  const dot = (px: number, py: number, r: number, c: string) => {
    const [ax, ay] = at(px, py);
    g.fillStyle = c;
    const s = Math.round(r * 2);
    g.fillRect(Math.round(ax - r), Math.round(ay - r), s, s);
  };
  const limb = (px: number, py: number, a: number, len: number, r: number, c: string): [number, number] => {
    const ex = px + Math.sin(a) * len, ey = py + Math.cos(a) * len;
    for (let i = 0; i <= len * 1.5; i++) dot(lerp(px, ex, i / (len * 1.5)), lerp(py, ey, i / (len * 1.5)), r, c);
    return [ex, ey];
  };
  const skin = kit.skin, dark = shade(skin, -0.18), glove = '#f4f1e6';
  const leg = (hx: number, [a, b]: [number, number], back: boolean) => {
    const [kx, ky] = limb(hx, 1, a, 5, 2.5, back ? shade(kit.shorts, -0.2) : kit.shorts);
    const [mx, my] = limb(kx, ky, lerp(a, b, 0.4), 2, 1.5, back ? dark : skin);
    const [fx, fy] = limb(mx, my, b, 6, 2, back ? shade(kit.trim, -0.18) : kit.trim);
    dot(fx + (o.keeper ? 0 : 0.6), fy + 1, 2, '#1b1726');
  };
  const sx = Math.sin(pose.lean) * -13, sy = -Math.cos(pose.lean) * 13;
  const arm = (side: -1 | 1, [a, b]: [number, number], back: boolean) => {
    const c = back ? shade(kit.shirt, -0.2) : kit.shirt;
    const [ex, ey] = limb(sx + side * 5, sy + 1.5, a, 4.5, 2, c);
    const [hx, hy] = limb(ex, ey, b, 6, 1.5, o.keeper ? c : back ? dark : skin);
    dot(hx, hy, o.keeper ? 2.5 : 1.5, o.keeper ? glove : back ? dark : skin);
  };
  leg(-2.5, pose.legL, true);
  arm(-1, pose.armL, true);
  leg(2.5, pose.legR, false);

  for (let t = 0; t <= 14; t += 0.5) for (let u = -5; u <= 5; u += 0.5) {
    const k = t / 13;
    if (Math.abs(u) > 4.2 + k * 1.1) continue;
    let c = kit.shirt;
    if (kit.style === 'stripes' && Math.floor((u + 6) / 2) % 2) c = kit.trim;
    if (kit.style === 'hoops' && Math.floor(t / 3) % 2) c = kit.trim;
    if (kit.style === 'sash' && Math.abs(u + 5 - t * 0.75) < 1.7) c = kit.trim;
    if (u < -3.6) c = c === kit.trim ? shade(kit.trim, -0.16) : shade(kit.shirt, -0.22);
    if (t < 1.6) c = kit.shorts;
    const [ax, ay] = at(sx * k + u, sy * k);
    g.fillStyle = c; g.fillRect(Math.round(ax), Math.round(ay), 1, 1);
  }
  arm(1, pose.armR, false);
  // Head: neck, face or back of the head, hair.
  const hx = sx * 1.35, hy = sy - 5 + pose.head;
  dot(sx * 1.08, sy - 0.5, 1.5, dark);
  for (let v = -4; v <= 4; v += 0.5) for (let u = -3.5; u <= 3.5; u += 0.5) {
    if (Math.abs(u) > 3 && Math.abs(v) > 3) continue;
    const hair = o.front ? v < -1.6 || (Math.abs(u) > 2.9 && v < 0) : v < 1.8;
    const [ax, ay] = at(hx + u, hy + v);
    g.fillStyle = hair ? (u < -1.5 ? shade(kit.hair, -0.25) : kit.hair) : u < -2 ? dark : skin;
    g.fillRect(Math.round(ax), Math.round(ay), 1, 1);
  }
  if (o.front) for (const e of [-1.5, 1.5]) { const [ax, ay] = at(hx + e, hy + 0.2); g.fillStyle = '#1b1726'; g.fillRect(Math.round(ax), Math.round(ay), 1, 2); }

  if (!o.keeper && Math.abs(pose.rot) < 0.5) {
    const s = String(kit.number), w = s.length * 4 - 1;
    const plain = kit.style === 'plain' || kit.style === 'sash';
    const [cx, cy] = at(sx * 0.62 + 0.5, sy * 0.62);
    if (!plain) { g.fillStyle = kit.shirt; g.fillRect(Math.round(cx - w / 2) - 1, Math.round(cy) - 3, w + 2, 7); }
    g.fillStyle = kit.trim;
    [...s].forEach((d, i) => [...DIGITS[+d]].forEach((row, r) => { for (let b = 0; b < 3; b++) if (+row & (4 >> b)) g.fillRect(Math.round(cx - w / 2) + i * 4 + b, Math.round(cy) - 2 + r, 1, 1); }));
  }

  ink.globalCompositeOperation = 'source-over';
  ink.clearRect(0, 0, SIZE, SIZE);
  ink.drawImage(g.canvas, 0, 0);
  ink.globalCompositeOperation = 'source-in';
  ink.fillStyle = o.tint ?? '#1b1726';
  ink.fillRect(0, 0, SIZE, SIZE);

  const s = o.scale ?? 1;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(Math.round(x), Math.round(y - pose.lift * s));
  ctx.scale(o.flip ? -s : s, s);
  const ox = -MID, oy = -HIP - 15;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) ctx.drawImage(ink.canvas, ox + dx, oy + dy);
  ctx.drawImage(g.canvas, ox, oy);
  ctx.restore();
}
