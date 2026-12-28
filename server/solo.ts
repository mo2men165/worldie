import type { Deck, Goal, HistoryItem, Miss, Profile, SoloMode, SoloReply, SoloView, Verdict } from '../shared/types.ts';
import { REBOUND } from '../shared/scoring.ts';
import { match, prompts, rate, reveal, type GamePrompt } from './catalog.ts';
import { dailyPrompts, deal, today } from './select.ts';
import type { Store } from './store.ts';

/** Network slack: an answer sent on the buzzer still counts. */
const GRACE = 1200;
export const PROMPT_MS = 25_000;
export const BLITZ_MS = 60_000;

export interface SoloState {
  mode: SoloMode; deck: Deck; day: number; score: number; index: number; combo: number; over: boolean; practice: boolean; lives: number | null; history: HistoryItem[];
  prompt: string | null; endsAt: number; misses: number; settled: boolean; used: number[]; queue: string[]; seen: string[];
}

/** One solo run. The server owns the clock, the answers and the score. */
export class Solo {
  score = 0; index = -1; combo = 0; over = false; practice = false;
  lives: number | null = null;
  history: HistoryItem[] = [];
  private prompt: GamePrompt | null = null;
  private endsAt = 0;
  private misses = 0;
  private settled = true;
  private used = new Set<number>();
  private queue: GamePrompt[] = [];
  day = today();

  constructor(readonly mode: SoloMode, readonly deck: Deck, private p: Profile, private store: Store, private seen: Set<string>) {
    if (mode === 'daily') this.queue = dailyPrompts(this.day, deck);
    if (mode === 'endless') this.lives = 3;
    if (mode === 'blitz') this.queue = deal(deck, 1, { seen, filter: (x) => x.blitz });
  }

  /** Runs are saved between messages, so a player can carry on after reconnecting to another server. */
  dump(): SoloState {
    const { mode, deck, day, score, index, combo, over, practice, lives, history, endsAt, misses, settled } = this;
    return { mode, deck, day, score, index, combo, over, practice, lives, history, endsAt, misses, settled, prompt: this.prompt?.id ?? null, used: [...this.used], queue: this.queue.map((p) => p.id), seen: [...this.seen].slice(-300) };
  }
  static load({ prompt, used, queue, seen, mode, deck, ...rest }: SoloState, p: Profile, store: Store): Solo {
    const s: Solo = Object.create(Solo.prototype);
    return Object.assign(s, rest, { mode, deck, p, store, prompt: prompts.get(prompt ?? '') ?? null, used: new Set(used), queue: queue.flatMap((id) => prompts.get(id) ?? []), seen: new Set(seen) });
  }

  view(): SoloView {
    const pr = this.prompt;
    return {
      mode: this.mode, deck: this.deck, index: this.index, total: this.mode === 'daily' ? 7 : null, score: this.score, lives: this.lives, combo: this.combo,
      prompt: pr && { id: pr.id, q: pr.q, left: this.mode === 'blitz' ? pr.answers.size - this.used.size : undefined },
      msLeft: this.settled ? 0 : Math.max(0, this.endsAt - Date.now()), history: this.history, over: this.over, practice: this.practice, day: this.mode === 'daily' ? this.day : undefined,
    };
  }

  next(): SoloView {
    if (this.over || !this.settled) return this.view();
    if (this.mode === 'endless' && !this.queue.length) this.queue = deal(this.deck, 10, { seen: this.seen });
    this.prompt = this.queue.shift()!;
    this.seen.add(this.prompt.id);
    this.index++; this.misses = 0; this.settled = false;
    this.endsAt = Date.now() + (this.mode === 'blitz' ? BLITZ_MS : PROMPT_MS);
    return this.view();
  }

  answer(text: string | null): SoloReply | { view: SoloView } {
    const pr = this.prompt;
    if (!pr || this.settled || this.over) return { view: this.view() };
    if (Date.now() > this.endsAt + GRACE) return this.miss({ ok: false, reason: 'timeout', final: true });
    if (text === null) return this.miss({ ok: false, reason: Date.now() >= this.endsAt - GRACE ? 'timeout' : 'skip', final: true });
    if (!text.trim()) return { view: this.view() };

    const m = match(pr, text);
    const blitz = this.mode === 'blitz';
    if (m.kind !== 'hit') {
      this.misses++;
      return this.miss({ ok: false, reason: m.kind, heard: m.kind === 'wrong' ? m.name : undefined, final: !blitz && this.misses >= 2 });
    }
    if (this.used.has(m.id) && blitz) return this.miss({ ok: false, reason: 'used', heard: m.name, final: false });

    const r = rate(pr, m.id, this.store.picksFor(pr.id));
    const rebound = !blitz && this.misses > 0;
    let points = rebound ? Math.round(r.points * REBOUND) : r.points;
    if (blitz) { this.used.add(m.id); this.combo++; points = Math.round(points * (1 + Math.min(this.combo - 1, 8) * 0.25)); }
    else this.combo = r.tier >= 3 ? this.combo + 1 : 0;
    const goal: Goal = { ok: true, answer: m.name, tier: r.tier, points, pct: r.pct, rebound };
    this.score += points;
    this.history.push({ q: pr.q, answer: m.name, tier: r.tier, points });
    void this.store.pick(this.p.id, pr.id, m.id);
    this.store.bump(this.p, (s) => { s.goals++; if (r.tier === 5) s.worldies++; });
    if (blitz) return { verdict: goal, view: this.view() };
    return this.settle(goal);
  }

  private miss(v: Miss): SoloReply {
    if (this.mode === 'blitz') {
      this.combo = 0;
      return v.final ? this.settle(v) : { verdict: v, view: this.view() };
    }
    if (!v.final) return { verdict: v, view: this.view() };
    this.combo = 0;
    this.history.push({ q: this.prompt!.q, answer: null, tier: 0, points: 0 });
    if (this.lives !== null) this.lives--;
    return this.settle(v);
  }

  private settle(verdict: Verdict): SoloReply {
    this.settled = true;
    this.over = this.mode === 'blitz' || this.lives === 0 || (this.mode === 'daily' && this.index >= 6);
    let best = false;
    if (this.over) this.store.bump(this.p, (s) => {
      s.games++;
      const key = this.mode === 'daily' ? 'bestDaily' : this.mode === 'endless' ? 'bestEndless' : 'bestBlitz';
      if (!this.practice && this.score > s[key]) { s[key] = this.score; best = true; }
      if (this.mode === 'daily' && !this.practice && s.lastDay !== this.day) { s.streak = s.lastDay === this.day - 1 ? s.streak + 1 : 1; s.lastDay = this.day; }
    });
    if (this.over && this.mode === 'daily' && !this.practice) void this.store.saveDaily(this.day, this.deck, this.p, this.score, this.history.map((h) => h.tier)).catch((e) => console.error('daily', e.message));
    return { verdict, view: this.view(), reveal: reveal(this.prompt!, this.store.picksFor(this.prompt!.id)), best };
  }
}
