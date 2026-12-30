import type { Profile, RoomEvent, RoomPlayer, RoomSettings, RoomView, Verdict } from '../shared/types.ts';
import { match, prompts, rate, reveal, type GamePrompt } from './catalog.ts';
import { deal } from './select.ts';
import type { Store } from './store.ts';

export const MAX_PLAYERS = 12;
/** How long a dropped player has to come back before the room moves on. */
export const RETURN_MS = 8_000;
/** A player whose client has gone quiet for this long has dropped, even if no server saw it happen. */
const SILENT_MS = 45_000;
type Who = Pick<Profile, 'id' | 'nick' | 'kit'>;
interface Seat extends RoomPlayer { conn: string; seenAt: number; leftAt: number; gone: boolean; /** Has watched the whole replay of this round. */ watched?: boolean }
/** An event for the whole room, or for one player when `to` is set. */
export interface Note { to?: string; e: RoomEvent }
type Step = 'end' | 'next' | 'blast' | 'relight';
export interface RoomState {
  seats: Seat[]; host: string; phase: RoomView['phase']; settings: RoomSettings; round: number;
  prompt: string | null; queue: string[]; seen: string[]; endsAt: number; timer: { at: number; step: Step } | null; heatAt: number[];
  holder: string; heat: 0 | 1 | 2; used: [number, string][]; blasted: string; winner: string;
  /** How often each pair gave the same answer, keyed "id|id". */
  twins?: Record<string, number>;
}
const fresh = (): RoomState => ({
  seats: [], host: '', phase: 'lobby', settings: { mode: 'shootout', deck: 'classic', rounds: 7, seconds: 25, lives: 3 }, round: 0,
  prompt: null, queue: [], seen: [], endsAt: 0, timer: null, heatAt: [], holder: '', heat: 0, used: [], blasted: '', winner: '',
});

const clampInt = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : d);

/**
 * The rules of a room, as plain data plus steps that change it. Deadlines are stored rather
 * than held in timers, so any server can load a room, `tick` it up to now and carry on.
 */
export class Room {
  dirty = false;
  notes: Note[] = [];
  /** Profile and pick updates, run only once this change has been saved. */
  effects: (() => void)[] = [];

  constructor(readonly code: string, private store: Store, readonly s: RoomState = fresh()) {}

  private get prompt(): GamePrompt | null { return this.s.prompt ? (prompts.get(this.s.prompt) ?? null) : null; }
  private get seats() { return this.s.seats; }
  get phase() { return this.s.phase; }
  get online() { return this.seats.filter((s) => !s.gone).length; }
  private push() { this.dirty = true; }
  private note(e: RoomEvent, to?: string) { this.notes.push({ to, e }); this.dirty = true; }
  private seat(id: string) { return this.seats.find((s) => s.id === id); }

  view(): RoomView {
    const s = this.s, pr = this.prompt;
    const showResults = s.phase === 'reveal' || s.phase === 'over';
    return {
      code: this.code, host: s.host, phase: s.phase, settings: s.settings, round: s.round,
      // While others are still thinking, only say that someone has locked in, never what they said.
      players: s.seats.map(({ conn, seenAt, leftAt, gone, watched, result, ...x }) => ({ ...x, result: showResults ? result : undefined })),
      prompt: pr && { id: pr.id, q: pr.q }, msLeft: s.phase === 'passing' ? 0 : Math.max(0, s.endsAt - Date.now()),
      reveal: s.phase === 'reveal' && pr ? reveal(pr) : undefined,
      holder: s.holder || undefined, heat: s.heat, used: s.used.map(([, n]) => n).slice(-12), blasted: s.blasted || undefined, winner: s.winner || undefined,
      twins: s.phase === 'over' ? Object.entries(s.twins ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 1).map(([k, n]) => ({ ids: k.split('|'), n }))[0] : undefined,
    };
  }

  // ------------------------------------------------------------ time
  get nextAt(): number | null {
    const at = [this.s.timer?.at, this.s.heatAt[0], ...this.seats.filter((s) => !s.online && !s.gone).map((s) => s.leftAt + RETURN_MS)].filter((x): x is number => x !== undefined);
    return at.length ? Math.min(...at) : null;
  }
  /** Does whatever has fallen due. */
  tick(now = Date.now()) {
    for (const s of this.seats) if (s.online && now - s.seenAt > SILENT_MS) { s.online = false; s.leftAt = now; this.push(); }
    for (let i = 0; i < 20 && this.nextAt !== null && this.nextAt <= now; i++) {
      const away = this.seats.find((s) => !s.online && !s.gone && s.leftAt + RETURN_MS <= now);
      const t = this.s.timer;
      if (t && t.at <= now) { this.s.timer = null; this.s.heatAt = []; this.step(t.step); }
      else if (this.s.heatAt[0] <= now) { this.s.heatAt.shift(); this.s.heat = Math.min(2, this.s.heat + 1) as 1 | 2; }
      else if (away) this.vacate(away);
      this.push();
    }
  }
  private in(ms: number, step: Step) { this.s.timer = { at: Date.now() + ms, step }; }
  private step(step: Step) {
    if (step === 'end') this.endRound();
    else if (step === 'next') { if (this.s.queue.length) this.ask(); else this.finish(); }
    else if (step === 'blast') this.blast();
    else {
      if (this.alive().length < 2) return this.finish();
      const s = this.seat(this.s.holder);
      if (!s || s.lives <= 0 || s.gone) this.s.holder = this.after(this.s.holder);
      this.light();
    }
  }

  // ------------------------------------------------------------ coming and going
  /** `conn` is the player's current connection, so a stale one closing late can't throw them out. */
  join(p: Who, conn: string): string | null {
    const now = Date.now(), here = { conn, online: true, gone: false, seenAt: now, nick: p.nick, kit: p.kit };
    const back = this.seat(p.id);
    if (back) Object.assign(back, here);
    else {
      if (this.seats.length >= MAX_PLAYERS) return 'That room is full';
      const late = this.phase !== 'lobby' && this.phase !== 'over' && this.s.settings.mode === 'hotball';
      this.seats.push({ id: p.id, ...here, leftAt: 0, score: 0, lives: late ? 0 : this.s.settings.lives, locked: false, tiers: [] });
    }
    if (!this.s.host || !this.seat(this.s.host)) this.s.host = p.id;
    this.push();
    return null;
  }
  /** Regular sign of life. It also hands the seat to a second tab when the first one closes. */
  ping(p: Who, conn: string) {
    const s = this.seat(p.id);
    if (!s) return;
    if (!s.online) this.join(p, conn);
    s.seenAt = Date.now();
    this.push();
  }
  leave(id: string, conn: string, forGood: boolean) {
    const s = this.seat(id);
    if (!s || s.conn !== conn) return;
    s.online = false; s.leftAt = Date.now();
    // A refresh or a tunnel shouldn't cost anyone their seat or the captaincy, so a drop gets RETURN_MS first.
    if (forGood) this.vacate(s);
    this.maybeNext();
    this.push();
  }
  private vacate(s: Seat) {
    s.gone = true;
    if (this.phase === 'lobby') this.s.seats = this.seats.filter((x) => x !== s);
    if (this.s.host === s.id) this.s.host = this.seats.find((x) => !x.gone)?.id ?? '';
    if (!this.online) { this.s.timer = null; this.s.heatAt = []; if (this.phase !== 'over') this.s.phase = 'lobby'; }
    else if (this.phase === 'answer') this.maybeEnd();
    else if (this.phase === 'passing') {
      if (this.alive().length < 2) this.finish();
      else if (this.s.holder === s.id) this.s.holder = this.after(s.id);
    }
  }

  configure(id: string, n: Partial<RoomSettings>) {
    if (id !== this.s.host || (this.phase !== 'lobby' && this.phase !== 'over')) return;
    const c = this.s.settings;
    this.s.settings = {
      mode: n.mode === 'hotball' || n.mode === 'shootout' ? n.mode : c.mode, deck: n.deck === 'classic' || n.deck === 'deep' ? n.deck : c.deck,
      rounds: clampInt(n.rounds ?? c.rounds, 3, 20, 7), seconds: clampInt(n.seconds ?? c.seconds, 10, 60, 25), lives: clampInt(n.lives ?? c.lives, 1, 5, 3),
    };
    this.push();
  }

  start(id: string): string | null {
    const s = this.s;
    if (id !== s.host || (s.phase !== 'lobby' && s.phase !== 'over')) return null;
    if (s.settings.mode === 'hotball' && this.online < 2) return 'Hot Ball needs at least 2 players';
    s.seats = s.seats.filter((x) => !x.gone);
    for (const x of s.seats) Object.assign(x, { score: 0, lives: s.settings.lives, tiers: [], result: undefined, locked: false });
    s.round = 0; s.twins = {}; s.winner = ''; s.blasted = ''; s.holder = '';
    if (s.settings.mode === 'shootout') {
      s.queue = this.deal(s.settings.rounds);
      this.ask();
    } else {
      s.holder = s.seats[Math.floor(Math.random() * s.seats.length)].id;
      this.light();
    }
    return null;
  }
  toLobby(id: string) { if (id === this.s.host && this.phase === 'over') { this.s.phase = 'lobby'; this.s.prompt = null; this.push(); } }

  /** Wrong answers cost nothing but time. `null` gives up on the prompt. */
  answer(id: string, text: string | null) {
    const s = this.seat(id);
    if (!s || !this.prompt || (text !== null && !text.trim())) return;
    s.seenAt = Date.now();
    if (this.phase === 'answer') this.shoot(s, text);
    else if (this.phase === 'passing' && text) this.pass(s, text);
  }
  private deal(n: number, filter?: (p: GamePrompt) => boolean) { return deal(this.s.settings.deck, n, { seen: new Set(this.s.seen), filter }).map((p) => p.id); }
  private show(id: string) { this.s.prompt = id; this.s.seen = [...this.s.seen.filter((x) => x !== id), id].slice(-1200); this.s.round++; }

  // ------------------------------------------------------------ Shootout
  private ask() {
    this.show(this.s.queue.shift()!);
    this.s.phase = 'answer';
    for (const s of this.seats) Object.assign(s, { result: undefined, locked: false, watched: false });
    this.s.endsAt = Date.now() + this.s.settings.seconds * 1000;
    this.in(this.s.settings.seconds * 1000 + 800, 'end');
    this.push();
  }
  private shoot(s: Seat, text: string | null) {
    if (s.locked) return;
    let v: Verdict;
    if (text === null) v = { ok: false, reason: 'skip', final: true };
    else {
      const m = match(this.prompt!, text);
      if (m.kind === 'hit') v = { ok: true, answer: m.name, ...rate(this.prompt!, m.id) };
      else v = { ok: false, reason: m.kind, heard: m.kind === 'unknown' ? undefined : m.name, final: false };
    }
    if (v.ok || v.final) { s.locked = true; s.result = v; }
    // Shootout answers are secret until the reveal, so the verdict goes to one player only.
    this.note({ type: 'verdict', id: s.id, verdict: v }, s.id);
    this.maybeEnd();
  }
  private maybeEnd() {
    if (this.phase === 'answer' && this.seats.every((s) => s.locked || s.gone)) this.in(Math.min(700, Math.max(0, this.s.endsAt - Date.now()) + 800), 'end');
  }
  private endRound() {
    if (this.phase !== 'answer') return;
    for (const s of this.seats) {
      if (!s.result || !s.locked) s.result = { ok: false, reason: 'timeout', final: true };
      if (s.result.ok) {
        s.score += s.result.points;
        const { id } = s, worldies = s.result.tier === 5 ? 1 : 0;
        this.effects.push(() => this.store.add(id, { goals: 1, worldies }));
      }
      s.tiers.push(s.result.ok ? s.result.tier : 0);
    }
    this.s.phase = 'reveal';
    // Players who said the same thing share one replay, and it goes down in the room's history.
    const shots = new Map<string, Seat[]>();
    for (const s of this.seats) { const k = s.result!.ok ? s.result!.answer : `-${s.id}`; shots.set(k, [...(shots.get(k) ?? []), s]); }
    const twins = (this.s.twins ??= {});
    for (const g of shots.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) { const k = [g[i].id, g[j].id].sort().join('|'); twins[k] = (twins[k] ?? 0) + 1; }
    // The next prompt waits until everyone has watched the replays (`watched`). This limit is only for a player whose screen never says so.
    const ms = 10_000 + [...shots.values()].reduce((t, g) => t + (g.length > 1 ? 2500 : 0) + (g[0].result!.ok && g[0].result!.tier === 5 ? 12_000 : 5000), 0);
    this.s.endsAt = Date.now() + ms;
    this.in(ms, 'next');
    this.push();
  }

  /** A player's screen has finished the replays of a round. */
  watched(id: string, round: number) {
    const s = this.seat(id);
    if (!s || this.phase !== 'reveal' || round !== this.s.round || s.watched) return;
    s.watched = true; s.seenAt = Date.now();
    this.maybeNext();
    this.push();
  }
  private maybeNext() {
    const here = this.seats.filter((s) => s.online && !s.gone);
    if (this.phase === 'reveal' && here.length && here.every((s) => s.watched)) this.in(0, 'next');
  }

  // ------------------------------------------------------------ Hot Ball
  private alive() { return this.seats.filter((s) => s.lives > 0 && !s.gone); }
  private after(id: string) {
    const n = this.seats.length, i = this.seats.findIndex((s) => s.id === id);
    for (let k = 1; k <= n; k++) { const s = this.seats[(i + k + n) % n]; if (s.lives > 0 && !s.gone) return s.id; }
    return id;
  }
  private light() {
    this.show(this.deal(1, (p) => !!p.hot)[0]);
    Object.assign(this.s, { phase: 'passing', used: [], blasted: '', heat: 0 });
    const fuse = 14_000 + Math.random() * 16_000;
    this.in(fuse, 'blast');
    this.s.heatAt = [0.45, 0.78].map((f) => Date.now() + fuse * f);
    this.push();
  }
  private pass(s: Seat, text: string) {
    if (s.id !== this.s.holder) return;
    const m = match(this.prompt!, text), pr = this.prompt!;
    if (m.kind === 'wrong' || m.kind === 'unknown') return this.note({ type: 'verdict', id: s.id, verdict: { ok: false, reason: m.kind, heard: m.kind === 'wrong' ? m.name : undefined, final: false } });
    if (this.s.used.some(([id]) => id === m.id)) return this.note({ type: 'verdict', id: s.id, verdict: { ok: false, reason: 'used', heard: m.name, final: false } });
    if (m.kind === 'spelling') return this.note({ type: 'verdict', id: s.id, verdict: { ok: false, reason: 'spelling', heard: m.name, final: false } }, s.id);
    const r = rate(pr, m.id);
    this.s.used.push([m.id, m.name]);
    s.score += r.points; s.tiers.push(r.tier);
    this.note({ type: 'verdict', id: s.id, verdict: { ok: true, answer: m.name, tier: r.tier, points: r.points, pct: r.pct } });
    this.s.holder = this.after(s.id);
  }
  private blast() {
    const s = this.seat(this.s.holder);
    if (s) { s.lives--; this.s.blasted = s.id; }
    this.s.phase = 'blast';
    this.s.endsAt = Date.now() + 4200;
    this.in(4200, 'relight');
    this.push();
  }

  private finish() {
    this.s.timer = null; this.s.heatAt = [];
    this.s.phase = 'over';
    const ranked = [...this.seats].sort((a, b) => (this.s.settings.mode === 'hotball' ? b.lives - a.lives : 0) || b.score - a.score);
    const winner = (this.s.winner = ranked[0]?.id ?? ''), many = this.seats.length > 1;
    for (const { id } of this.seats) this.effects.push(() => this.store.add(id, { games: 1, roomWins: many && id === winner ? 1 : 0 }));
    this.push();
  }
}
