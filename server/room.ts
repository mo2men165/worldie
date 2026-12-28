import type { Goal, Profile, RoomEvent, RoomPlayer, RoomSettings, RoomView, Verdict } from '../shared/types.ts';
import { MARKED, REBOUND } from '../shared/scoring.ts';
import { match, rate, reveal, type GamePrompt } from './catalog.ts';
import { deal } from './select.ts';
import type { Store } from './store.ts';

export const MAX_PLAYERS = 12;
/** How long a dropped player has to come back before the room moves on. */
export const RETURN_MS = 8_000;
interface Seat extends RoomPlayer { profile: Profile; picked?: number }
export interface Out { state(v: RoomView): void; event(e: RoomEvent): void }

const clampInt = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : d);

export class Room {
  seats: Seat[] = [];
  host = '';
  phase: RoomView['phase'] = 'lobby';
  settings: RoomSettings = { mode: 'shootout', deck: 'classic', rounds: 7, seconds: 25, lives: 3 };
  round = 0;
  idleSince = Date.now();
  private prompt: GamePrompt | null = null;
  private queue: GamePrompt[] = [];
  private seen = new Set<string>();
  private endsAt = 0;
  private timer?: NodeJS.Timeout;
  private heatTimers: NodeJS.Timeout[] = [];
  private holder = '';
  private heat: 0 | 1 | 2 = 0;
  private used = new Map<number, string>();
  private blasted = '';
  private winner = '';

  constructor(readonly code: string, private store: Store, private out: Out) {}

  view(): RoomView {
    const showResults = this.phase === 'reveal' || this.phase === 'over';
    const pr = this.prompt;
    return {
      code: this.code, host: this.host, phase: this.phase, settings: this.settings, round: this.round,
      // While others are still thinking, only say that someone has locked in, never what they said.
      players: this.seats.map(({ profile, picked, result, ...s }) => ({ ...s, nick: profile.nick, kit: profile.kit, result: showResults ? result : undefined })),
      prompt: pr && { id: pr.id, q: pr.q }, msLeft: this.phase === 'passing' ? 0 : Math.max(0, this.endsAt - Date.now()),
      reveal: this.phase === 'reveal' && pr ? reveal(pr, this.store.picksFor(pr.id)) : undefined,
      holder: this.holder || undefined, heat: this.heat, used: [...this.used.values()].slice(-12), blasted: this.blasted || undefined, winner: this.winner || undefined,
    };
  }
  private push() { this.out.state(this.view()); }
  private seat(id: string) { return this.seats.find((s) => s.id === id); }
  get online() { return this.seats.filter((s) => s.online).length; }

  join(p: Profile): string | null {
    const back = this.seat(p.id);
    if (back) { back.online = true; back.profile = p; }
    else {
      if (this.seats.length >= MAX_PLAYERS) return 'That room is full';
      const late = this.phase !== 'lobby' && this.phase !== 'over' && this.settings.mode === 'hotball';
      this.seats.push({ id: p.id, nick: p.nick, kit: p.kit, profile: p, online: true, score: 0, lives: late ? 0 : this.settings.lives, locked: false, tries: 0, tiers: [] });
    }
    if (!this.host || !this.seat(this.host)) this.host = p.id;
    this.idleSince = Date.now();
    this.push();
    return null;
  }

  leave(id: string, forGood: boolean) {
    const s = this.seat(id);
    if (!s) return;
    s.online = false;
    this.idleSince = Date.now();
    if (forGood) this.vacate(s);
    // A refresh or a tunnel shouldn't cost anyone their seat or the captaincy.
    else setTimeout(() => { if (!s.online && this.seats.includes(s)) { this.vacate(s); if (this.online) this.push(); } }, RETURN_MS).unref();
    if (!this.online) return;
    if (this.phase === 'answer') this.maybeEnd();
    else if (this.phase === 'passing') {
      if (this.alive().length < 2) return this.finish();
      if (this.holder === id) this.holder = this.after(id);
    }
    this.push();
  }
  private vacate(s: Seat) {
    if (this.phase === 'lobby') this.seats = this.seats.filter((x) => x !== s);
    if (this.host === s.id) this.host = this.seats.find((x) => x.online)?.id ?? '';
    if (!this.online) { this.stop(); if (this.phase !== 'over') this.phase = 'lobby'; }
  }

  configure(id: string, s: Partial<RoomSettings>) {
    if (id !== this.host || (this.phase !== 'lobby' && this.phase !== 'over')) return;
    const c = this.settings;
    this.settings = {
      mode: s.mode === 'hotball' || s.mode === 'shootout' ? s.mode : c.mode, deck: s.deck === 'classic' || s.deck === 'deep' ? s.deck : c.deck,
      rounds: clampInt(s.rounds ?? c.rounds, 3, 20, 7), seconds: clampInt(s.seconds ?? c.seconds, 10, 60, 25), lives: clampInt(s.lives ?? c.lives, 1, 5, 3),
    };
    this.push();
  }

  start(id: string): string | null {
    if (id !== this.host || (this.phase !== 'lobby' && this.phase !== 'over')) return null;
    if (this.settings.mode === 'hotball' && this.online < 2) return 'Hot Ball needs at least 2 players';
    this.seats = this.seats.filter((s) => s.online);
    for (const s of this.seats) Object.assign(s, { score: 0, lives: this.settings.lives, tiers: [], result: undefined, locked: false, tries: 0 });
    this.round = 0; this.winner = ''; this.blasted = ''; this.holder = '';
    if (this.settings.mode === 'shootout') {
      this.queue = deal(this.settings.deck, this.settings.rounds, { seen: this.seen });
      this.ask();
    } else {
      this.holder = this.seats[Math.floor(Math.random() * this.seats.length)].id;
      this.light();
    }
    return null;
  }
  toLobby(id: string) { if (id === this.host && this.phase === 'over') { this.phase = 'lobby'; this.prompt = null; this.push(); } }

  answer(id: string, text: string) {
    const s = this.seat(id);
    if (!s || !this.prompt || !text.trim()) return;
    if (this.phase === 'answer') this.shoot(s, text);
    else if (this.phase === 'passing') this.pass(s, text);
  }
  typing(id: string, text: string) { if (this.phase === 'passing' && id === this.holder) this.out.event({ type: 'typing', id, text }); }

  // ------------------------------------------------------------ Shootout
  private ask() {
    this.prompt = this.queue.shift()!;
    this.seen.add(this.prompt.id);
    this.round++; this.phase = 'answer';
    for (const s of this.seats) Object.assign(s, { result: undefined, picked: undefined, locked: false, tries: 0 });
    this.endsAt = Date.now() + this.settings.seconds * 1000;
    this.after_(this.settings.seconds * 1000 + 800, () => this.endRound());
    this.push();
  }
  private shoot(s: Seat, text: string) {
    if (s.locked) return;
    const m = match(this.prompt!, text);
    let v: Verdict;
    if (m.kind === 'hit') {
      const r = rate(this.prompt!, m.id, this.store.picksFor(this.prompt!.id));
      v = { ok: true, answer: m.name, tier: r.tier, pct: r.pct, points: s.tries ? Math.round(r.points * REBOUND) : r.points, rebound: s.tries > 0 };
      s.picked = m.id; s.locked = true;
    } else {
      s.tries++;
      v = { ok: false, reason: m.kind, heard: m.kind === 'wrong' ? m.name : undefined, final: s.tries >= 2 };
      s.locked = s.tries >= 2;
    }
    s.result = v;
    this.verdictTo?.(s.id, v);
    this.push();
    this.maybeEnd();
  }
  /** Shootout answers are secret until the reveal, so verdicts go to one player only. */
  verdictTo?: (id: string, v: Verdict) => void;
  private maybeEnd() {
    if (this.phase !== 'answer') return;
    const waiting = this.seats.filter((s) => !s.locked);
    if (waiting.some((s) => s.online)) return;
    const left = this.endsAt - Date.now() + 800;
    this.after_(Math.min(left, waiting.length ? RETURN_MS : 700), () => {
      // Someone may have made it back in the meantime: give them the rest of the clock.
      if (this.seats.some((s) => !s.locked && s.online) && Date.now() < this.endsAt) this.after_(this.endsAt - Date.now() + 800, () => this.endRound());
      else this.endRound();
    });
  }
  private endRound() {
    if (this.phase !== 'answer') return;
    const count = new Map<number, number>();
    for (const s of this.seats) if (s.picked !== undefined) count.set(s.picked, (count.get(s.picked) ?? 0) + 1);
    for (const s of this.seats) {
      if (!s.result || !s.locked) s.result = { ok: false, reason: 'timeout', final: true };
      if (s.result.ok) {
        if (count.get(s.picked!)! > 1) s.result = { ...s.result, marked: true, points: Math.round(s.result.points * MARKED) } satisfies Goal;
        s.score += s.result.points;
        void this.store.pick(s.id, this.prompt!.id, s.picked!);
        this.store.bump(s.profile, (st) => { st.goals++; if ((s.result as Goal).tier === 5) st.worldies++; });
      }
      s.tiers.push(s.result.ok ? s.result.tier : 0);
    }
    this.phase = 'reveal';
    // Each shot is replayed in turn, so bigger rooms get a longer reveal.
    const ms = 3500 + this.seats.length * 2600;
    this.endsAt = Date.now() + ms;
    this.after_(ms, () => (this.queue.length ? this.ask() : this.finish()));
    this.push();
  }

  // ------------------------------------------------------------ Hot Ball
  private alive() { return this.seats.filter((s) => s.lives > 0 && s.online); }
  private after(id: string) {
    const n = this.seats.length, i = this.seats.findIndex((s) => s.id === id);
    for (let k = 1; k <= n; k++) { const s = this.seats[(i + k + n) % n]; if (s.lives > 0 && s.online) return s.id; }
    return id;
  }
  private light() {
    [this.prompt] = deal(this.settings.deck, 1, { seen: this.seen, filter: (p) => p.hot });
    this.seen.add(this.prompt.id);
    this.round++; this.phase = 'passing'; this.used.clear(); this.blasted = ''; this.heat = 0;
    const fuse = 14_000 + Math.random() * 16_000;
    this.after_(fuse, () => this.blast());
    this.heatTimers = [0.45, 0.78].map((f, i) => setTimeout(() => { this.heat = (i + 1) as 1 | 2; this.push(); }, fuse * f));
    this.push();
  }
  private pass(s: Seat, text: string) {
    if (s.id !== this.holder) return;
    const m = match(this.prompt!, text);
    if (m.kind !== 'hit') return this.out.event({ type: 'verdict', id: s.id, verdict: { ok: false, reason: m.kind, heard: m.kind === 'wrong' ? m.name : undefined, final: false } });
    if (this.used.has(m.id)) return this.out.event({ type: 'verdict', id: s.id, verdict: { ok: false, reason: 'used', heard: m.name, final: false } });
    const r = rate(this.prompt!, m.id, this.store.picksFor(this.prompt!.id));
    this.used.set(m.id, m.name);
    s.score += r.points; s.tiers.push(r.tier);
    void this.store.pick(s.id, this.prompt!.id, m.id);
    this.out.event({ type: 'verdict', id: s.id, verdict: { ok: true, answer: m.name, tier: r.tier, points: r.points, pct: r.pct, rebound: false } });
    this.holder = this.after(s.id);
    this.push();
  }
  private blast() {
    this.clearHeat();
    const s = this.seat(this.holder);
    if (s) { s.lives--; this.blasted = s.id; }
    this.phase = 'blast';
    this.endsAt = Date.now() + 4200;
    this.after_(4200, () => {
      if (this.alive().length < 2) return this.finish();
      if (!s || s.lives <= 0 || !s.online) this.holder = this.after(this.holder);
      this.light();
    });
    this.push();
  }

  // ------------------------------------------------------------ shared
  private finish() {
    this.stop();
    this.phase = 'over';
    const ranked = [...this.seats].sort((a, b) => (this.settings.mode === 'hotball' ? b.lives - a.lives : 0) || b.score - a.score);
    this.winner = ranked[0]?.id ?? '';
    for (const s of this.seats) this.store.bump(s.profile, (st) => { st.games++; if (s.id === this.winner && this.seats.length > 1) st.roomWins++; });
    this.push();
  }
  private after_(ms: number, fn: () => void) { clearTimeout(this.timer); this.timer = setTimeout(fn, ms); }
  private clearHeat() { this.heatTimers.forEach(clearTimeout); this.heatTimers = []; }
  stop() { clearTimeout(this.timer); this.clearHeat(); }
}
