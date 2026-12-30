import type { Deck } from '../shared/types.ts';
import { byDeck, type GamePrompt } from './catalog.ts';

export const today = () => Math.floor(Date.now() / 86_400_000);
/** Day 1 is launch day. */
export const FIRST_DAY = 20815;
/** The day the second wave of prompts joined the Daily. Earlier days must keep drawing from the first wave, or their tables would stop matching. */
export const SECOND_WAVE = 20816;
export const THIRD_WAVE = 20818;

export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function shuffle<T>(list: T[], rnd = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Deals prompts so no two in a row are the same kind, however lopsided the deck is. */
export function deal(deck: Deck, count: number, opts: { seen?: Set<string>; rnd?: () => number; filter?: (p: GamePrompt) => unknown } = {}): GamePrompt[] {
  const rnd = opts.rnd ?? Math.random;
  const all = byDeck(deck, opts.filter);
  let fresh = all.filter((p) => !opts.seen?.has(p.id));
  if (fresh.length < count) { all.forEach((p) => opts.seen?.delete(p.id)); fresh = all; }
  const groups = new Map<string, GamePrompt[]>();
  for (const p of shuffle(fresh, rnd)) (groups.get(p.group) ?? groups.set(p.group, []).get(p.group)!).push(p);
  const out: GamePrompt[] = [];
  let last = '';
  while (out.length < count && groups.size) {
    let options = [...groups.keys()].filter((g) => g !== last);
    if (!options.length) options = [...groups.keys()];
    // Square root keeps big groups common without letting them drown the rest.
    const weights = options.map((g) => Math.sqrt(groups.get(g)!.length));
    let r = rnd() * weights.reduce((a, b) => a + b, 0);
    const g = options.find((_, i) => (r -= weights[i]) < 0) ?? options[0];
    out.push(groups.get(g)!.pop()!);
    if (!groups.get(g)!.length) groups.delete(g);
    last = g;
  }
  return out;
}
const dailies = new Map<string, GamePrompt[]>();
/** Walks forward from launch day so a daily never reuses a prompt from the two weeks before it. */
export function dailyPrompts(day: number, deck: Deck): GamePrompt[] {
  for (let d = FIRST_DAY; d <= day; d++) {
    if (dailies.has(`${deck}:${d}`)) continue;
    const recent = new Set<string>();
    for (let b = Math.max(FIRST_DAY, d - 14); b < d; b++) dailies.get(`${deck}:${b}`)!.forEach((p) => recent.add(p.id));
    dailies.set(`${deck}:${d}`, deal(deck, 7, { seen: recent, filter: (p) => !p.wave || d >= (p.wave === 2 ? SECOND_WAVE : THIRD_WAVE), rnd: seeded(d * 7919 + (deck === 'deep' ? 104729 : 0)) }));
  }
  return [...dailies.get(`${deck}:${day}`)!];
}
