import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Deck, Reveal, Tier } from '../shared/types.ts';
import { distance, norm, surnames, tolerance } from '../shared/names.ts';
import { pickRate, pointsOf, rarity, tierOf } from '../shared/scoring.ts';

/** [name, aliases, fame] */
type RawEntity = [string, string[], number];
interface RawPrompt { id: string; q: string; deck: Deck; pool: 'p' | 'c' | 'n'; a: [number, number][]; hot?: 1; blitz?: 1; group: string }
interface Entity { name: string; fame: number; full: string[]; short: string[] }
export interface GamePrompt extends Omit<RawPrompt, 'a'> { answers: Map<number, number>; spread: number }

export interface Picks { plays: number; by: Map<number, number> }
export const noPicks = (): Picks => ({ plays: 0, by: new Map() });

export type Match = { kind: 'hit'; id: number; name: string } | { kind: 'wrong'; name: string } | { kind: 'unknown' };

const file = JSON.parse(readFileSync(resolve(process.env.DATA_DIR ?? 'data', 'game.json'), 'utf8')) as { pools: Record<'p' | 'c' | 'n', RawEntity[]>; prompts: RawPrompt[] };

const pools = Object.fromEntries(Object.entries(file.pools).map(([k, list]) => [k, list.map(([name, aliases, fame]): Entity => {
  const full = [...new Set([name, ...aliases].map(norm))].filter(Boolean);
  const short = new Set(k === 'p' ? surnames(name) : []);
  if (k === 'p' && fame >= 90 && name.includes(' ')) short.add(norm(name).split(' ')[0]);
  return { name, fame, full, short: [...short].filter((s) => !full.includes(s)) };
})])) as Record<'p' | 'c' | 'n', Entity[]>;

/** Everyone by exact name, used to say "Kane never played there" instead of guessing at a typo. */
const everyone = Object.fromEntries(Object.entries(pools).map(([k, list]) => {
  const m = new Map<string, number>();
  const put = (key: string, i: number) => { const cur = m.get(key); if (cur === undefined || list[cur].fame < list[i].fame) m.set(key, i); };
  list.forEach((e, i) => { e.full.forEach((f) => put(f, i)); if (e.fame >= 25) e.short.forEach((s) => put(s, i)); });
  return [k, m];
})) as Record<'p' | 'c' | 'n', Map<string, number>>;

export const prompts = new Map<string, GamePrompt>(file.prompts.map((p) => {
  const est = p.a.map((x) => x[1]).sort((x, y) => y - x);
  return [p.id, { ...p, answers: new Map(p.a), spread: est[0] / est[Math.floor(est.length * 0.85)] }];
}));
export const byDeck = (deck: Deck, filter: (p: GamePrompt) => unknown = () => true) => [...prompts.values()].filter((p) => p.deck === deck && filter(p));

export function match(prompt: GamePrompt, input: string): Match {
  const text = norm(input).slice(0, 60);
  if (text.length < 2) return { kind: 'unknown' };
  const pool = pools[prompt.pool];
  const best = (test: (e: Entity) => boolean) => {
    let hit = -1, top = -1;
    for (const [i, est] of prompt.answers) if (est > top && test(pool[i])) { hit = i; top = est; }
    return hit;
  };
  let id = best((e) => e.full.includes(text));
  if (id < 0) id = best((e) => e.short.includes(text));
  if (id < 0) {
    const known = everyone[prompt.pool].get(text);
    if (known !== undefined) return { kind: 'wrong', name: pool[known].name };
    let low = Infinity, est = -1;
    for (const [i, w] of prompt.answers) for (const key of [...pool[i].full, ...pool[i].short]) {
      const max = tolerance(Math.min(key.length, text.length));
      if (!max || (key[0] !== text[0] && key.length < 7)) continue;
      const d = distance(text, key, max);
      if (d <= max && (d < low || (d === low && w > est))) { low = d; est = w; id = i; }
    }
  }
  if (id >= 0) return { kind: 'hit', id, name: pool[id].name };
  // A misspelt name of someone who isn't an answer still deserves "that's wrong", not "never heard of them".
  if (text.length >= 5) for (const [key, i] of everyone[prompt.pool]) if (pool[i].fame >= 40 && key[0] === text[0] && distance(text, key, 1) <= 1) return { kind: 'wrong', name: pool[i].name };
  return { kind: 'unknown' };
}

export function rate(prompt: GamePrompt, id: number, picks: Picks): { tier: Tier; points: number; pct: number } {
  const of = (i: number, e: number) => pickRate(e, picks.by.get(i) ?? 0, picks.plays);
  let top = 0;
  for (const [i, e] of prompt.answers) top = Math.max(top, of(i, e));
  const mine = of(id, prompt.answers.get(id)!);
  const r = rarity(mine, top, prompt.spread);
  return { tier: tierOf(r), points: pointsOf(r), pct: mine * 100 };
}

export function reveal(prompt: GamePrompt, picks: Picks): Reveal {
  const pool = pools[prompt.pool];
  const rows = [...prompt.answers].map(([i, e]) => ({ i, name: pool[i].name, fame: pool[i].fame, pct: pickRate(e, picks.by.get(i) ?? 0, picks.plays) * 100 })).sort((a, b) => b.pct - a.pct);
  const common = rows.slice(0, 3);
  const worldies = rows.slice(3).filter((r) => rate(prompt, r.i, picks).tier >= 4).sort((a, b) => b.fame - a.fame).slice(0, 3);
  const strip = ({ name, pct }: { name: string; pct: number }) => ({ name, pct });
  return { common: common.map(strip), worldies: worldies.map(strip), total: rows.length };
}

/** Stable key for storage: indexes move whenever the data is rebuilt, names don't. */
export const answerKey = (prompt: GamePrompt, id: number) => norm(pools[prompt.pool][id].name);
export const answersByKey = (prompt: GamePrompt) => new Map([...prompt.answers.keys()].reverse().map((i) => [answerKey(prompt, i), i]));
