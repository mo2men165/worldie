import type { Kit, Tier } from '../../../shared/types.ts';
import { DEFAULT_KIT } from '../../../shared/types.ts';
import { drawFigure, mix, POSES, shade, type Pose, type PoseName } from './figure.ts';
import { sfx } from './sound.ts';

/**
 * The match scene. The world is drawn 1:1 into a small buffer, then the camera
 * blows a crop of it up to the screen, so every zoom keeps hard pixel edges.
 */
const W = 560, H = 620, OY = 170; // buffer size; world y starts at -OY
const CX = W / 2;
const GOAL = { l: CX - 72, r: CX + 72, top: 56, line: 116 };
const SPOT = { x: CX + 4, y: 192 };
const KEEPER_KIT: Kit = { shirt: '#1f9e89', trim: '#fff3d6', shorts: '#14463f', skin: '#e0ac7e', hair: '#3d2a1c', number: 1, style: 'plain' };
const RAINBOW = ['#ff5d5d', '#ff9f43', '#ffe066', '#5ee6a8', '#58b7ff', '#b98cff'];

type V2 = { x: number; y: number };
interface Particle { x: number; y: number; vx: number; vy: number; g: number; life: number; max: number; c: string; s: number; spin?: number; drag?: number }
export type MissKind = 'save' | 'over' | 'post' | 'none';
export interface ShotOpts { kit?: Kit; /** Players sharing the goal: they run up alongside and celebrate together. */ mates?: Kit[]; quick?: boolean; miss?: MissKind }

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
const outBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

interface Shot {
  tier: Tier; miss: MissKind; quick: boolean; side: -1 | 1; t: number; kickAt: number; fly: number; end: number;
  from: V2; ctrl: V2; to: V2; kicked: boolean; landed: boolean; done: () => void; onGoal?: () => void;
}

export class Pitch {
  private view: CanvasRenderingContext2D;
  private buf = document.createElement('canvas').getContext('2d')!;
  private back: HTMLCanvasElement; private fore: HTMLCanvasElement; private rows: HTMLCanvasElement[][] = [];
  private raf = 0; private last = 0; private clock = 0;
  private kit = DEFAULT_KIT; private shotKit: Kit | null = null; private mates: Kit[] = [];
  private shot: Shot | null = null;
  private cam = { x: CX, y: 110, z: 1, tx: CX, ty: 110, tz: 1, shake: 0 };
  private slow = 1; private slowTo = 1; private freeze = 0; private flash = 0; private bars = 0; private barsTo = 0; private dim = 0;
  private hype = 0; private strobe = 0;
  private parts: Particle[] = []; private trail: (V2 & { r: number; life: number; i: number })[] = [];
  private ball = { x: SPOT.x + 9, y: SPOT.y, r: 5, spin: 0, show: true, h: 0 };
  private net: { z: number; v: number }[] = Array.from({ length: 19 * 9 }, () => ({ z: 0, v: 0 }));
  private keeper = { x: CX, y: GOAL.line + 2, pose: POSES.ready as Pose };
  private striker = { x: SPOT.x - 10, y: SPOT.y + 6, pose: POSES.stand as Pose, flip: false };
  private panel = 0; private mode: 'home' | 'play' = 'home';
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private glint: (V2 & { t: number }) | null = null;
  private slumpT = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.view = canvas.getContext('2d', { alpha: false })!;
    this.buf.canvas.width = W; this.buf.canvas.height = H;
    this.back = this.paintBack(); this.fore = this.paintGrass();
    this.paintCrowd();
    const loop = (now: number) => { this.raf = requestAnimationFrame(loop); const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016); this.last = now; this.step(dt); this.draw(); };
    this.raf = requestAnimationFrame(loop);
  }
  destroy() { cancelAnimationFrame(this.raf); }

  setKit(k: Kit) { this.kit = k; }
  setMode(m: 'home' | 'play') { this.mode = m; if (!this.shot) this.reset(); }
  /** Height in CSS pixels hidden by UI at the bottom; the camera keeps the action above it. */
  setPanel(px: number) { this.panel = px; }
  cheer(n = 0.6) { this.hype = Math.max(this.hype, n); }
  confetti(n = 120) { for (let i = 0; i < n; i++) this.parts.push({ x: rnd(CX - 190, CX + 190), y: rnd(-150, -10), vx: rnd(-14, 14), vy: rnd(20, 70), g: 26, life: 0, max: rnd(2.2, 4.2), c: pick(RAINBOW), s: rnd(1, 3), spin: rnd(4, 11), drag: 0.9 }); }
  boom() { this.shake(16); this.flash = this.calm ? 0 : 0.9; this.hype = 1; this.burst(CX, 150, 70, ['#fff3d6', '#ffb03b', '#e4572e', '#5b2333'], 190); }
  slump() { this.slumpT = 1.6; sfx.groan(); }

  /** Plays one attempt and resolves when it is over. `onGoal` fires as the ball hits the net. */
  shoot(tier: Tier, o: ShotOpts = {}, onGoal?: () => void): Promise<void> {
    this.shot?.done();
    this.reset();
    this.shotKit = o.kit ?? null; this.mates = (o.mates ?? []).slice(0, 4);
    const quick = !!o.quick, side = pick([-1, 1] as const);
    const miss = tier ? 'none' : (o.miss ?? pick<MissKind>(['save', 'over', 'post']));
    const run = quick ? 0.12 : [0.5, 0.6, 0.6, 0.62, 0.72, 1.15][tier];
    const fly = [0.5, 0.8, 0.55, 0.45, 0.27, 0.85][tier] * (quick ? 0.75 : 1);
    const cornerX = side < 0 ? GOAL.l : GOAL.r, inX = (d: number) => cornerX - side * d;
    let to: V2 = [{ x: 0, y: 0 }, { x: CX + side * rnd(8, 26), y: 111 }, { x: inX(9), y: 109 }, { x: inX(rnd(14, 26)), y: rnd(74, 86) }, { x: CX + side * rnd(16, 44), y: rnd(66, 76) }, { x: inX(6), y: GOAL.top + 6 }][tier];
    if (miss === 'save') to = { x: CX + side * rnd(24, 44), y: rnd(84, 98) };
    if (miss === 'over') to = { x: CX + side * rnd(10, 60), y: rnd(-14, 14) };
    if (miss === 'post') to = { x: cornerX, y: rnd(72, 98) };
    const from = tier === 5 ? { x: SPOT.x - 2, y: SPOT.y - 58 } : tier === 3 ? { x: SPOT.x + 14, y: SPOT.y - 17 } : { x: SPOT.x + 9, y: SPOT.y };
    const mid = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) };
    const ctrl = tier === 5 ? { x: CX - side * 58, y: 34 } : tier === 2 ? { x: mid.x - side * 22, y: 138 } : tier === 1 ? { x: mid.x, y: 150 } : { x: mid.x - side * 8, y: mid.y + (miss === 'over' ? 10 : 14) };
    return new Promise((res) => {
      this.shot = { tier, miss, quick, side, t: 0, kickAt: run, fly, end: run + fly + (quick ? 0.35 : [0.75, 1.1, 1.2, 1.35, 1.6, 2.6][tier]), from, ctrl, to, kicked: false, landed: false, done: () => { this.shot = null; res(); }, onGoal };
      if (tier === 5 && !quick) { this.barsTo = 1; this.slowTo = 0.55; sfx.hush(); }
    });
  }

  /** Cuts a replay short, so it can't run on into whatever comes next. */
  stop() { if (this.shot) { this.shot.done(); this.reset(); } }

  private reset() {
    this.trail = []; this.slow = this.slowTo = 1; this.barsTo = 0; this.freeze = 0; this.dim = 0; this.shotKit = null; this.mates = [];
    this.ball = { x: SPOT.x + 9, y: SPOT.y, r: 5, spin: 0, show: true, h: 0 };
    this.striker = { x: SPOT.x - 10, y: SPOT.y + 6, pose: POSES.stand, flip: false };
    this.keeper = { x: CX, y: GOAL.line + 2, pose: POSES.ready };
  }
  private shake(n: number) { if (!this.calm) this.cam.shake = Math.max(this.cam.shake, n); }
  private burst(x: number, y: number, n: number, colors: string[], speed: number, g = 150, up = 0) {
    for (let i = 0; i < n; i++) { const a = rnd(0, Math.PI * 2), v = rnd(0.2, 1) * speed; this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - up, g, life: 0, max: rnd(0.35, 1), c: pick(colors), s: rnd(1, 3) }); }
  }
  private punch(x: number, y: number, power: number) {
    for (let j = 0; j < 9; j++) for (let i = 0; i < 19; i++) {
      const nx = lerp(GOAL.l, GOAL.r, i / 18), ny = lerp(GOAL.top, GOAL.line, j / 8);
      this.net[j * 19 + i].v += power * Math.exp(-((nx - x) ** 2 + (ny - y) ** 2) / (260 + power));
    }
  }

  // ---------------------------------------------------------------- simulation
  private step(real: number) {
    if (this.freeze > 0) { this.freeze -= real; return; }
    this.slow += (this.slowTo - this.slow) * Math.min(1, real * 14);
    const dt = real * this.slow;
    this.clock += dt;
    this.hype = Math.max(0, this.hype - real * 0.32);
    this.flash = Math.max(0, this.flash - real * 3.2);
    this.strobe = Math.max(0, this.strobe - real);
    this.slumpT = Math.max(0, this.slumpT - real);
    this.bars += (this.barsTo - this.bars) * Math.min(1, real * 7);
    if (this.glint && (this.glint.t += real) > 0.5) this.glint = null;

    if (this.shot) this.stepShot(this.shot, dt); else this.idle();

    // Net: each knot is a damped spring tied to its neighbours. Fixed step, so slow motion stays stable.
    for (let n = Math.max(1, Math.round(dt / 0.008)); n--;) for (let j = 1; j < 9; j++) for (let i = 0; i < 19; i++) {
      const c = this.net[j * 19 + i], l = this.net[j * 19 + Math.max(0, i - 1)], r = this.net[j * 19 + Math.min(18, i + 1)], u = this.net[(j - 1) * 19 + i], d = this.net[Math.min(8, j + 1) * 19 + i];
      c.v += ((l.z + r.z + u.z + d.z - 4 * c.z) * 420 - c.z * 60 - c.v * 5) * 0.008;
      c.z = clamp(c.z + c.v * 0.008, -14, 26);
    }
    this.parts = this.parts.filter((p) => { p.life += dt; p.vy += p.g * dt; if (p.drag) { p.vx *= 1 - p.drag * dt; p.vy *= 1 - p.drag * dt; } p.x += p.vx * dt; p.y += p.vy * dt; return p.life < p.max; });
    this.trail = this.trail.filter((p) => (p.life -= dt) > 0);

    const c = this.cam, k = 1 - Math.exp(-real * (this.shot?.tier === 5 ? 5 : 7));
    c.x += (c.tx - c.x) * k; c.y += (c.ty - c.y) * k; c.z += (c.tz - c.z) * k; c.shake *= Math.exp(-real * 7);
  }

  private idle() {
    const t = this.clock, c = this.cam;
    c.tx = CX; c.ty = 118; c.tz = 1;
    if (this.slumpT > 0) { this.striker.pose = mix(this.striker.pose, POSES.slump, 0.2); this.keeper.pose = mix(POSES.joyA, POSES.joyB, 0.5 + 0.5 * Math.sin(t * 11)); return; }
    this.keeper.x = CX + Math.sin(t * 1.3) * 15; this.keeper.pose = mix(POSES.ready, POSES.breathe, 0.25 + 0.25 * Math.sin(t * 5));
    if (this.mode === 'home') {
      // Keepy-uppies, alternating feet.
      const beat = t * 1.35, f = beat % 1, foot = Math.floor(beat) % 2 ? 1 : -1, h = 4 * f * (1 - f);
      const swing = Math.max(0, 1 - Math.min(f, 1 - f) * 5);
      const kickPose: Pose = { ...POSES.stand, lift: swing, ...(foot > 0 ? { legR: [0.75, 0.55], armL: [-0.8, -0.5] } : { legL: [-0.75, -0.55], armR: [0.8, 0.5] }) };
      const lastFoot = f < 0.5 ? foot : -foot;
      this.striker.x = CX; this.striker.pose = mix(POSES.stand, f < 0.5 ? kickPose : (lastFoot > 0 ? { ...POSES.stand, legR: [0.75, 0.55], armL: [-0.8, -0.5] } : { ...POSES.stand, legL: [-0.75, -0.55], armR: [0.8, 0.5] }) as Pose, swing);
      this.ball = { ...this.ball, x: CX + lerp(foot, -foot, f) * 9, y: SPOT.y - 8 - h * 34, r: 4.5, spin: t * 9, h: 8 + h * 34, show: true };
      return;
    }
    this.striker.pose = mix(POSES.stand, POSES.breathe, 0.5 + 0.5 * Math.sin(t * 3.2));
  }

  private stepShot(s: Shot, dt: number) {
    s.t += dt;
    const c = this.cam, st = this.striker, b = this.ball, t = s.t, big = s.tier === 5 && !s.quick;
    const f = clamp((t - s.kickAt) / s.fly);

    // Run-up
    if (t < s.kickAt) {
      const k = t / s.kickAt;
      if (s.tier === 5) {
        // The cross floats in, he leaves the ground, everything slows down.
        const start = s.quick ? 0.0 : 0.42;
        if (k < start) { st.x = lerp(SPOT.x - 44, SPOT.x - 4, k / start); st.pose = mix(POSES.runA, POSES.runB, 0.5 + 0.5 * Math.sin(t * 26)); }
        else { const j = (k - start) / (1 - start); st.x = SPOT.x - 4; st.pose = j < 0.5 ? mix(POSES.windup, POSES.bikeUp, ease(j * 2)) : mix(POSES.bikeUp, POSES.bikeHit, ease(j * 2 - 1)); if (!this.dim && !s.quick) { sfx.whoosh(); this.slowTo = 0.32; } this.dim = Math.min(0.5, this.dim + dt * 3); }
        const j = ease(k);
        b.x = lerp(CX - s.side * 150, s.from.x, j); b.y = lerp(60, s.from.y, k) - Math.sin(k * Math.PI) * 46; b.r = lerp(4, 6, k); b.h = SPOT.y - b.y;
        c.tx = lerp(CX, SPOT.x, 0.7); c.ty = 138; c.tz = 1.55;
      } else if (s.tier === 3) {
        const k2 = clamp(k * 1.05);
        b.x = lerp(SPOT.x + 74, s.from.x, k2); const h = k2 < 0.55 ? Math.cos((k2 / 0.55) * (Math.PI / 2)) * 46 : Math.sin(((k2 - 0.55) / 0.45) * Math.PI * 0.72) * 24; b.y = SPOT.y - h; b.h = h; b.spin += dt * 9;
        st.pose = k < 0.6 ? mix(POSES.stand, POSES.breathe, k) : mix(POSES.windup, POSES.volley, ease((k - 0.6) / 0.4)); c.tz = 1.12;
      } else {
        st.x = lerp(SPOT.x - 46, SPOT.x - 9, k); st.y = lerp(SPOT.y + 20, SPOT.y + 5, k);
        st.pose = k < 0.68 ? mix(POSES.runA, POSES.runB, 0.5 + 0.5 * Math.sin(t * 24)) : mix(POSES.windup, POSES.strike, ease((k - 0.68) / 0.32) ** 2);
        c.tz = s.tier === 4 ? 1.22 : 1.06; c.ty = 124;
        if (Math.random() < dt * 24) this.parts.push({ x: st.x, y: st.y, vx: rnd(-20, 4), vy: rnd(-26, -8), g: 120, life: 0, max: 0.4, c: '#5fae57', s: 1 });
      }
      return;
    }

    if (!s.kicked) {
      s.kicked = true;
      sfx.kick(s.tier === 0 ? 0.8 : 0.5 + s.tier * 0.18);
      this.burst(s.from.x, s.from.y + 3, s.tier >= 4 ? 26 : 9, s.tier >= 4 ? ['#fff3d6', '#ffe066', '#ffb03b'] : ['#5fae57', '#8fd17c'], s.tier >= 4 ? 120 : 55, 160, 20);
      if (s.tier === 4) { this.shake(5); if (!s.quick) this.freeze = 0.06; }
      if (s.tier === 5) { this.flash = this.calm ? 0 : 0.75; this.shake(6); if (!s.quick) { this.freeze = 0.16; this.slowTo = 0.42; } }
    }

    // Striker follow-through and celebration
    const after = t - s.kickAt;
    if (s.tier === 5) st.pose = after < 0.3 ? mix(POSES.bikeHit, POSES.bikeEnd, after / 0.3) : POSES.landed;
    else if (after < 0.3) st.pose = mix(s.tier === 3 ? POSES.volley : POSES.strike, POSES.stand, ease(after / 0.3) * 0.4);
    if (s.tier === 5 && after >= 0.3 && after < 0.62) st.pose = mix(POSES.bikeEnd, { ...POSES.landed, rot: -4.7 }, (after - 0.3) / 0.32);

    if (f < 1) {
      const q = s.tier === 4 ? f : s.tier === 1 ? 1 - (1 - f) ** 1.5 : f;
      b.x = (1 - q) ** 2 * s.from.x + 2 * q * (1 - q) * s.ctrl.x + q * q * s.to.x;
      b.y = (1 - q) ** 2 * s.from.y + 2 * q * (1 - q) * s.ctrl.y + q * q * s.to.y;
      b.r = lerp(s.tier === 5 ? 6 : 5, s.miss === 'over' ? 1.8 : 3, q); b.spin += dt * (10 + s.tier * 6);
      b.h = Math.max(0, lerp(SPOT.y, GOAL.line, q) - b.y);
      if (s.tier >= 3) this.trail.push({ x: b.x, y: b.y, r: b.r * (s.tier >= 4 ? 1.1 : 0.7), life: s.tier === 5 ? 0.55 : 0.22, i: this.trail.length });
      if (s.tier === 4) this.parts.push({ x: b.x, y: b.y, vx: rnd(-20, 20), vy: rnd(-10, 30), g: -30, life: 0, max: rnd(0.2, 0.5), c: pick(['#ffe066', '#ff9f43', '#e4572e', '#8c2f2f']), s: rnd(1, 4) });
      if (s.tier === 5) this.parts.push({ x: b.x + rnd(-2, 2), y: b.y + rnd(-2, 2), vx: rnd(-14, 14), vy: rnd(-14, 14), g: 14, life: 0, max: rnd(0.4, 0.9), c: pick(['#fff3d6', ...RAINBOW]), s: 1 });
      if (big) { c.tx = lerp(SPOT.x, b.x, 0.85); c.ty = lerp(140, b.y + 14, 0.8); c.tz = lerp(1.55, 1.9, f); if (f > 0.7) this.slowTo = 0.3; }
      else { c.tx = lerp(CX, b.x, 0.25); c.ty = s.miss === 'over' ? 74 : 108; c.tz = 1.1 + s.tier * 0.03; }
    }

    // Keeper
    const kp = this.keeper, react = s.tier === 4 ? 0.8 : s.tier === 1 ? 0.15 : 0.25;
    if (f > react) {
      const d = clamp((f - react) / (1 - react) + Math.max(0, t - s.kickAt - s.fly) * 2);
      const dir = s.tier === 1 ? -s.side : s.side;
      if (s.miss === 'over') kp.pose = mix(POSES.ready, POSES.beaten, d);
      else if (s.tier === 4) kp.pose = mix(POSES.ready, POSES.beaten, clamp(d * 2));
      else {
        const reach = s.miss === 'save' ? Math.abs(s.to.x - CX) - 20 : s.tier === 1 ? 26 : 32;
        const fall = clamp((t - s.kickAt - s.fly) / 0.35);
        const dive = dir < 0 ? POSES.diveL : POSES.diveR;
        kp.x = lerp(kp.x, CX + dir * reach, clamp(dt * 11 + d * 0.12));
        kp.pose = { ...mix(POSES.ready, dive, ease(d)), lift: lerp(lerp(-2, s.miss === 'save' ? 22 : 16 + (s.tier >= 3 ? 10 : 0), Math.sin(d * Math.PI * 0.55)), -8, ease(fall)) };
      }
    }

    if (f >= 1 && !s.landed) { s.landed = true; this.land(s); }
    if (s.landed) {
      const a = t - s.kickAt - s.fly;
      if (s.tier) {
        // The ball drops down the net and settles.
        const floor = GOAL.line - 3; b.y = Math.min(floor, s.to.y + 260 * a * a - (s.tier === 4 ? 0 : 6 * a)); b.x = s.to.x - s.side * Math.min(10, a * 14); b.spin += dt * 5 * Math.max(0, 1 - a); b.h = floor - b.y;
        if (big && a > 0.35) { this.slowTo = 1; c.tz = 1.0; c.tx = CX; c.ty = 100; this.dim = Math.max(0, this.dim - dt * 2); if (a > 0.5) this.barsTo = 0; }
        else if (!big) { c.tz = 1.02; c.tx = CX; c.ty = 112; }
        if (s.tier !== 5 || a > 0.9) { st.pose = mix(POSES.joyA, POSES.joyB, 0.5 + 0.5 * Math.sin(this.clock * (9 + s.tier))); if (s.tier >= 4) st.x += Math.sin(this.clock * 3) * 0.5; }
        if (s.tier === 5 && Math.random() < dt * 5) this.burst(rnd(CX - 150, CX + 150), rnd(-60, 20), 26, [pick(RAINBOW), '#fff3d6'], 80, 60);
      } else {
        if (s.miss === 'save') { b.x = s.to.x + s.side * 70 * a; b.y = Math.min(GOAL.line + 26, s.to.y + 190 * a * a - 50 * a); b.spin += dt * 8; b.h = Math.max(0, GOAL.line + 26 - b.y); }
        if (s.miss === 'post') { b.x = s.to.x + s.side * 95 * a; b.y = Math.min(GOAL.line + 14, s.to.y + 200 * a * a - 34 * a); b.spin += dt * 12; b.h = Math.max(0, GOAL.line + 14 - b.y); }
        if (s.miss === 'over') b.show = false;
        st.pose = mix(st.pose, POSES.slump, clamp(dt * 9));
        c.tz = 1.02; c.tx = CX; c.ty = s.miss === 'over' && a < 0.4 ? 74 : 116;
      }
    }
    if (t >= s.end) { const d = s.done; d(); this.reset(); }
  }

  private land(s: Shot) {
    const { x, y } = s.to;
    if (!s.tier) {
      if (s.miss === 'save') { sfx.save(); this.burst(x, y, 8, ['#fff3d6'], 60); this.shake(3); }
      if (s.miss === 'post') { sfx.bar(); this.glint = { x, y, t: 0 }; this.shake(4); }
      if (s.miss === 'over') this.burst(x, y, 6, ['#fff3d6', '#ffb03b'], 30);
      sfx.groan();
      return;
    }
    const p = [0, 90, 170, 260, 520, 460][s.tier];
    this.punch(x, y, p);
    if (s.tier === 5) { sfx.bar(); this.glint = { x: x - s.side * 2, y: GOAL.top, t: 0 }; }
    sfx.net(0.5 + s.tier * 0.12); sfx.roar(s.tier);
    this.hype = Math.max(this.hype, [0, 0.25, 0.45, 0.65, 0.9, 1.25][s.tier]);
    this.shake([0, 0, 1.5, 3, 11, 9][s.tier]);
    if (s.tier >= 3) this.burst(x, y, 12 * s.tier, ['#fff3d6', '#ffe066', '#ffb03b'], 40 + s.tier * 18);
    if (s.tier === 4 && !s.quick) this.freeze = 0.05;
    if (s.tier === 5) { this.flash = this.calm ? 0 : 1; this.strobe = 2; this.confetti(s.quick ? 50 : 190); if (!s.quick) { this.freeze = 0.09; sfx.fanfare(); } }
    s.onGoal?.();
  }

  // ---------------------------------------------------------------- painting
  private sheet(w = W, h = H) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; g.translate(0, OY); return [c, g] as const; }
  private paintBack() {
    const [c, g] = this.sheet();
    // Dusk, in flat bands.
    const sky = ['#231942', '#2f1f52', '#432860', '#5f316b', '#823b6d', '#a84a66', '#cf5f58', '#ec7f4d', '#f7a653'];
    sky.forEach((col, i) => { g.fillStyle = col; g.fillRect(0, -OY + i * 22, W, 23); if (i) for (let x = i % 2; x < W; x += 3) g.fillRect(x, -OY + i * 22 - 2, 1, 1); });
    for (let i = 0; i < 70; i++) { g.fillStyle = i % 4 ? '#8d79b8' : '#fff3d6'; g.fillRect(Math.floor(Math.random() * W), -OY + Math.floor(Math.random() ** 2 * 90), 1, 1); }
    // Stand: roof, back wall, steps.
    g.fillStyle = '#1b1726'; g.fillRect(0, -2, W, 110);
    g.fillStyle = '#2b2440'; g.fillRect(0, -14, W, 13); g.fillStyle = '#40355c'; g.fillRect(0, -16, W, 3); g.fillStyle = '#5a4a7d'; g.fillRect(0, -16, W, 1);
    for (let x = 14; x < W; x += 38) { g.fillStyle = '#352b4e'; g.fillRect(x, -2, 2, 14); }
    for (let r = 0; r < 9; r++) { g.fillStyle = r % 2 ? '#262038' : '#2c2541'; g.fillRect(0, 10 + r * 10, W, 10); }
    // Floodlights
    for (const x of [70, W - 70]) {
      g.fillStyle = '#1b1726'; g.fillRect(x - 2, -92, 4, 80); g.fillRect(x - 19, -112, 38, 22);
      for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { g.fillStyle = '#fff3d6'; g.fillRect(x - 17 + i * 7, -110 + j * 7, 5, 5); g.fillStyle = '#ffffff'; g.fillRect(x - 16 + i * 7, -109 + j * 7, 3, 3); }
      const glow = g.createRadialGradient(x, -100, 4, x, -100, 74); glow.addColorStop(0, 'rgba(255,243,214,.42)'); glow.addColorStop(1, 'rgba(255,243,214,0)'); g.fillStyle = glow; g.fillRect(x - 80, -170, 160, 150);
    }
    return c;
  }
  private paintCrowd() {
    const shirts = ['#e4572e', '#c8452a', '#fff3d6', '#d9c7a0', '#e4572e', '#2f7fd1', '#f2b705', '#1f9e89', '#7a4f8f'], skins = ['#f1c79b', '#c68a5c', '#8a5a3a', '#e0ac7e', '#5e3b26'];
    for (let r = 0; r < 9; r++) {
      const seats = Array.from({ length: Math.floor(W / 7) + 1 }, () => ({ s: pick(shirts), k: pick(skins), h: pick(['#2a1a14', '#1b1726', '#6b4226', '#e4572e', '#fff3d6']), up: Math.random() < 0.6, flag: Math.random() < 0.035, gone: Math.random() < 0.05, dx: Math.random() < 0.5 ? 0 : 1 }));
      this.rows.push([0, 1].map((frame) => {
        const c = document.createElement('canvas'); c.width = W; c.height = 24; const g = c.getContext('2d')!, dark = 1 - r * 0.045;
        seats.forEach((p, i) => {
          if (p.gone) return;
          const x = i * 7 + (r % 2) * 3 + p.dx - 3, y = 12;
          g.fillStyle = shade(p.s, -(1 - dark) - 0.12); g.fillRect(x, y + 4, 5, 8);
          g.fillStyle = p.k; g.fillRect(x + 1, y, 3, 4); g.fillStyle = p.h; g.fillRect(x + 1, y - 1, 3, 2);
          if (frame && p.up) { g.fillStyle = p.k; g.fillRect(x - 1, y - 2, 1, 6); g.fillRect(x + 5, y - 2, 1, 6); }
          if (p.flag) { g.fillStyle = '#d9c7a0'; g.fillRect(x + 5, y - 10, 1, 13); g.fillStyle = p.s; g.fillRect(x + 6, y - 10 + frame, 8, 5); }
        });
        return c;
      }));
    }
  }
  private paintGrass() {
    const [c, g] = this.sheet();
    g.fillStyle = '#3d8b4a'; g.fillRect(0, 108, W, 400);
    // Mown stripes fan out from a vanishing point.
    const vy = -40;
    for (let i = -14; i < 14; i++) {
      if (i % 2 === 0) continue;
      g.fillStyle = '#46994f'; g.beginPath();
      const at = (k: number, y: number) => CX + k * 17 * ((y - vy) / (108 - vy));
      g.moveTo(at(i, 108), 108); g.lineTo(at(i + 1, 108), 108); g.lineTo(at(i + 1, 450), 450); g.lineTo(at(i, 450), 450); g.fill();
    }
    for (let i = 0; i < 900; i++) { const y = 112 + Math.random() ** 0.8 * 330; g.fillStyle = Math.random() < 0.5 ? '#357c42' : '#57ab5c'; g.fillRect(Math.floor(Math.random() * W), Math.floor(y), 1, y > 190 ? 2 : 1); }
    const line = (x1: number, y1: number, x2: number, y2: number, w: number) => { const n = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)); for (let i = 0; i <= n; i++) g.fillRect(Math.round(lerp(x1, x2, i / n)), Math.round(lerp(y1, y2, i / n)), w, w > 1 ? 2 : 1); };
    g.fillStyle = '#e9f2df';
    line(0, GOAL.line, W, GOAL.line, 1);
    line(CX - 108, GOAL.line, CX - 128, 140, 1); line(CX + 108, GOAL.line, CX + 128, 140, 1); line(CX - 128, 140, CX + 128, 140, 1);
    line(CX - 190, GOAL.line, CX - 262, 214, 2); line(CX + 190, GOAL.line, CX + 262, 214, 2); line(CX - 262, 214, CX + 262, 214, 2);
    g.fillRect(SPOT.x + 5, SPOT.y + 4, 9, 2);
    return c;
  }

  private draw() {
    const g = this.buf, t = this.clock;
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false;
    g.drawImage(this.back, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, OY);
    // Crowd: calm sway, building to a Mexican wave of raised arms.
    const h = Math.min(1, this.hype);
    this.rows.forEach((fr, r) => {
      const wave = Math.sin(t * (2 + h * 12) + r * 0.9), jump = h * 5 * Math.max(0, wave) + (wave > 0.6 ? 0.6 : 0);
      g.drawImage(fr[h > 0.15 && wave > -0.2 ? 1 : 0], 0, Math.round(1 + r * 10 - jump));
    });
    g.fillStyle = `rgba(35,25,66,${0.3 - h * 0.18})`; g.fillRect(0, 0, W, 96);
    for (let i = 0; i < (this.strobe > 0 ? 9 : h > 0.3 ? 3 : Math.random() < 0.03 ? 1 : 0); i++) { const x = rnd(0, W), y = rnd(6, 90); g.fillStyle = '#ffffff'; g.fillRect(x, y - 1, 1, 3); g.fillRect(x - 1, y, 3, 1); }
    // Boards
    g.fillStyle = '#1b1726'; g.fillRect(0, 95, W, 14); g.fillStyle = '#e4572e'; g.fillRect(0, 96, W, 11);
    g.fillStyle = '#fff3d6'; g.font = '400 8px "Silkscreen"'; g.textBaseline = 'middle';
    const msg = 'WORLDIE  ✦  RARE ANSWERS, BETTER GOALS  ✦  TOP CORNER OR NOTHING  ✦  ', mw = Math.ceil(g.measureText(msg).width) || 300, off = Math.floor((t * 16) % mw);
    for (let x = -off; x < W; x += mw) g.fillText(msg, x, 102);
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.fore, 0, 0); g.setTransform(1, 0, 0, 1, 0, OY);

    const inNet = !!this.shot?.landed && this.shot.tier > 0;
    const shadow = (x: number, y: number, w: number) => { g.fillStyle = 'rgba(20,30,20,.32)'; g.fillRect(Math.round(x - w), Math.round(y) - 1, Math.round(w * 2), 3); g.fillRect(Math.round(x - w * 0.7), Math.round(y) - 2, Math.round(w * 1.4), 5); };
    this.drawNet(g);
    if (inNet) this.drawBall(g);
    this.drawFrame(g);
    shadow(this.keeper.x, GOAL.line + 2, 9);
    drawFigure(g, this.keeper.x, this.keeper.y, this.keeper.pose, { kit: KEEPER_KIT, front: true, keeper: true, scale: 1 });
    if (this.dim > 0.01) { g.fillStyle = `rgba(23,15,40,${this.dim})`; g.fillRect(0, -OY, W, H); }
    this.trail.forEach((p) => { const s = Math.max(1, Math.round(p.r * 2 * Math.min(1, p.life * 4))); g.globalAlpha = Math.min(0.85, p.life * 2.4); if (this.shot?.tier === 5) RAINBOW.forEach((c, i) => { g.fillStyle = c; g.fillRect(Math.round(p.x - s / 2), Math.round(p.y - 6 + i * 2), s, 2); }); else { g.fillStyle = this.shot?.tier === 4 ? '#ffb03b' : '#fff3d6'; g.fillRect(Math.round(p.x - s / 2), Math.round(p.y - s / 2), s, s); } });
    g.globalAlpha = 1;
    const st = this.striker, ballFirst = !this.shot?.kicked || this.shot.landed;
    if (!inNet && this.ball.show) shadow(this.ball.x, lerp(SPOT.y, GOAL.line, clamp((5 - this.ball.r) / 2)) + 4, Math.max(2, this.ball.r * (1 - this.ball.h / 160)));
    if (!inNet && !ballFirst) this.drawBall(g);
    this.mates.forEach((kit, i) => {
      const s = this.shot, side = i % 2 ? -1 : 1, x = st.x + side * 34 * (1 + (i >> 1)), y = st.y + 1;
      const pose = !s || s.t < s.kickAt ? (s && s.t < s.kickAt * 0.7 ? mix(POSES.runA, POSES.runB, 0.5 + 0.5 * Math.sin(t * 24 + 2)) : POSES.breathe)
        : s.landed ? mix(POSES.joyA, POSES.joyB, 0.5 + 0.5 * Math.sin(t * (9 + s.tier) + 1.6 * (i + 1))) : POSES.breathe;
      shadow(x, y + 1, 11); drawFigure(g, x, y, pose, { kit, scale: 1.5, flip: side > 0 });
    });
    shadow(st.x, st.y + 1, 12 - Math.min(6, Math.max(0, st.pose.lift) / 7));
    drawFigure(g, st.x, st.y, st.pose, { kit: this.shotKit ?? this.kit, scale: 1.5, flip: st.flip });
    if (!inNet && ballFirst) this.drawBall(g);
    for (const p of this.parts) { g.fillStyle = p.c; const s = Math.max(1, Math.round(p.s * (p.spin ? 1 : 1 - p.life / p.max))); g.fillRect(Math.round(p.x), Math.round(p.y), p.spin ? Math.max(1, Math.round(s * Math.abs(Math.cos(p.life * p.spin)))) : s, s); }
    if (this.glint) { const k = 1 - this.glint.t / 0.5, r = Math.round(outBack(clamp(this.glint.t * 6)) * 13 * k); g.fillStyle = '#ffffff'; g.fillRect(this.glint.x - r, this.glint.y, r * 2 + 1, 1); g.fillRect(this.glint.x, this.glint.y - r, 1, r * 2 + 1); g.fillRect(this.glint.x - 2, this.glint.y - 2, 5, 5); }
    this.present();
  }
  private drawBall(g: CanvasRenderingContext2D) {
    const b = this.ball; if (!b.show) return;
    const r = Math.max(1.5, b.r), x = Math.round(b.x), y = Math.round(b.y - r + 3);
    for (let v = -Math.ceil(r); v <= r; v++) for (let u = -Math.ceil(r); u <= r; u++) {
      const d = Math.hypot(u, v); if (d > r + 0.3) continue;
      const a = Math.atan2(v, u) + b.spin, spot = d < r * 0.35 || (d > r * 0.62 && Math.cos(a * 5) > 0.72);
      g.fillStyle = d > r - 0.6 ? '#1b1726' : spot ? '#2b2440' : u + v > r * 0.7 ? '#cfc4ae' : '#ffffff';
      g.fillRect(x + u, y + v, 1, 1);
    }
  }
  private drawNet(g: CanvasRenderingContext2D) {
    g.fillStyle = 'rgba(27,23,38,.34)'; g.fillRect(GOAL.l, GOAL.top, GOAL.r - GOAL.l, GOAL.line - GOAL.top);
    // Seen from in front, a knot pushed back moves toward the vanishing point.
    const pt = (i: number, j: number) => { const n = this.net[j * 19 + i], x = lerp(GOAL.l + 3, GOAL.r - 3, i / 18), y = lerp(GOAL.top + 2, GOAL.line, j / 8); return [x + (CX - x) * n.z * 0.006 + n.z * 0.12 * Math.sign(x - CX), y - n.z * 0.42] as const; };
    g.strokeStyle = 'rgba(255,243,214,.5)'; g.lineWidth = 1; g.beginPath();
    for (let j = 0; j < 9; j++) for (let i = 0; i < 19; i++) { const [x, y] = pt(i, j); if (i < 18) { const [a, b] = pt(i + 1, j); g.moveTo(x, y); g.lineTo(a, b); } if (j < 8) { const [a, b] = pt(i, j + 1); g.moveTo(x, y); g.lineTo(a, b); } }
    g.stroke();
  }
  private drawFrame(g: CanvasRenderingContext2D) {
    const bar = (x: number, y: number, w: number, h: number) => { g.fillStyle = '#1b1726'; g.fillRect(x - 1, y - 1, w + 2, h + 2); g.fillStyle = '#ffffff'; g.fillRect(x, y, w, h); g.fillStyle = '#cfc4ae'; if (w > h) g.fillRect(x, y + h - 1, w, 1); else g.fillRect(x + w - 1, y, 1, h); };
    bar(GOAL.l - 3, GOAL.top - 2, 3, GOAL.line - GOAL.top + 3); bar(GOAL.r, GOAL.top - 2, 3, GOAL.line - GOAL.top + 3); bar(GOAL.l - 3, GOAL.top - 3, GOAL.r - GOAL.l + 6, 3);
  }

  private present() {
    const el = this.canvas, dpr = Math.min(2, devicePixelRatio || 1), cw = el.clientWidth, ch = el.clientHeight;
    if (!cw || !ch) return;
    const pw = Math.round(cw * dpr), ph = Math.round(ch * dpr);
    if (el.width !== pw || el.height !== ph) { el.width = pw; el.height = ph; }
    const v = this.view, c = this.cam, aspect = cw / ch;
    // Always show the whole goal; on wide screens show the whole move.
    const free = Math.max(120, ch - this.panel);
    let vw = clamp(182 * (cw / free), 186, W - 12);
    let vh = vw / aspect;
    if (vh > H - 30) { vh = H - 30; vw = vh * aspect; }
    vw /= c.z; vh /= c.z;
    const scale = cw / vw;
    const sx = this.calm ? 0 : rnd(-1, 1) * c.shake * 0.4, sy = this.calm ? 0 : rnd(-1, 1) * c.shake * 0.4;
    const cy = c.y + this.panel / 2 / scale;
    const x = clamp(c.x + sx - vw / 2, 0, W - vw), y = clamp(cy + sy - vh / 2 + OY, 0, H - vh);
    v.imageSmoothingEnabled = false;
    v.drawImage(this.buf.canvas, x, y, vw, vh, 0, 0, pw, ph);
    if (this.flash > 0.01) { v.fillStyle = `rgba(255,250,235,${Math.min(0.85, this.flash)})`; v.fillRect(0, 0, pw, ph); }
    if (this.bars > 0.01) { const b = ph * 0.1 * this.bars; v.fillStyle = '#0d0a14'; v.fillRect(0, 0, pw, b); v.fillRect(0, ph - b, pw, b); }
  }

  static pose = (n: PoseName) => POSES[n];
}
