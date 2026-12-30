import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Deck, Reveal, Tier } from '../shared/types.ts';
import { clubWords, distance, missesAccent, norm, pinsDown, sound, surnames, tolerance } from '../shared/names.ts';
import { pointsOf, rarity, tierOf } from '../shared/scoring.ts';

/** [name, aliases, fame] */
type RawEntity = [string, string[], number];
interface RawPrompt { id: string; q: string; deck: Deck; pool: 'p' | 'c' | 'n'; a: [number, number][]; hot?: 1; blitz?: 1; wave?: 2 | 3; group: string }
interface Entity { name: string; fame: number; full: string[]; short: string[]; words: string[][]; sounds: string[] }
export interface GamePrompt extends Omit<RawPrompt, 'a'> { answers: Map<number, number>; top: number; spread: number }

export type Match = { kind: 'hit' | 'spelling'; id: number; name: string } | { kind: 'wrong'; name: string } | { kind: 'unknown' };

const file = JSON.parse(readFileSync(resolve(process.env.DATA_DIR ?? 'data', 'game.json'), 'utf8')) as { pools: Record<'p' | 'c' | 'n', RawEntity[]>; prompts: RawPrompt[] };

const pools = Object.fromEntries(Object.entries(file.pools).map(([k, list]) => [k, list.map(([name, aliases, fame]): Entity => {
  const full = [...new Set([name, ...aliases].map(norm))].filter(Boolean);
  const short = new Set(k === 'p' ? surnames(name) : []);
  if (k === 'p' && fame >= 90 && name.includes(' ')) short.add(norm(name).split(' ')[0]);
  const rest = [...short].filter((s) => !full.includes(s));
  return { name, fame, full, short: rest, words: full.map((f) => (k === 'p' ? f.split(' ') : clubWords(f))), sounds: [...full, ...rest].map(sound) };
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
  return [p.id, { ...p, answers: new Map(p.a), top: est[0], spread: est[0] / est[Math.floor(est.length * 0.85)] }];
}));
export const byDeck = (deck: Deck, filter: (p: GamePrompt) => unknown = () => true) => [...prompts.values()].filter((p) => p.deck === deck && filter(p));

/** Famous names worth recognising through a typo even when they are not an answer. */
const famous = Object.fromEntries(Object.entries(pools).map(([k, list]) => [k, list.flatMap((e, i) => (e.fame >= 40 ? [i] : []))])) as Record<'p' | 'c' | 'n', number[]>;

/** Every typed word has to be some word of the name, near enough, and one of them has to be more than a first name. */
function wordCost(typed: string[], name: string[], person: boolean): number {
  const free = new Set(name.keys());
  let cost = 0, pinned = !person && pinsDown(typed);
  for (const w of typed) {
    let low = Infinity, at = -1;
    for (const i of free) {
      const n = name[i], max = tolerance(Math.min(n.length, w.length));
      let c = n === w ? 0 : sound(n) === sound(w) && w.length > 2 ? 0.4 : max ? distance(w, n, max) : Infinity;
      if (c > max && c !== 0.4 && c !== 0) c = Infinity;
      // "k mbappe", "alex sanchez"
      if (person && i === 0 && name.length > 1 && typed.length > 1 && n.startsWith(w)) c = Math.min(c, 0.3);
      if (c < low) { low = c; at = i; }
    }
    if (at < 0) return Infinity;
    free.delete(at); cost += low;
    if (person && at > 0 && name[at].length > 2) pinned = true;
  }
  return pinned ? cost : Infinity;
}
/** How far the typed text is from a name. 0 is exact, Infinity is somebody else. */
function closeness(e: Entity, text: string, heard: string, words: string[], person: boolean): number {
  if (e.full.includes(text) || e.short.includes(text)) return 0;
  let cost = heard.length > 2 && e.sounds.includes(heard) ? 0.4 : Infinity;
  for (const key of [...e.full, ...e.short]) {
    const max = tolerance(Math.min(key.length, text.length));
    if (!max || (key[0] !== text[0] && sound(key)[0] !== heard[0] && key.length < 7)) continue;
    const d = distance(text, key, max);
    if (d <= max && d < cost) cost = d;
  }
  if (words.length && (words.length > 1 || !person)) for (const w of e.words) cost = Math.min(cost, wordCost(words, w, person) + 0.1);
  return cost;
}

/** 'spelling' means a right answer that wasn't spelt quite right: the player gets asked before it counts. */
export function match(prompt: GamePrompt, input: string): Match {
  const text = norm(input).slice(0, 60);
  if (text.length < 2) return { kind: 'unknown' };
  const pool = pools[prompt.pool], person = prompt.pool === 'p';
  const best = (test: (e: Entity) => boolean) => {
    let hit = -1, top = -1;
    for (const [i, est] of prompt.answers) if (est > top && test(pool[i])) { hit = i; top = est; }
    return hit;
  };
  // Namesakes can differ by an accent alone, so the one spelt exactly like this goes first.
  let id = best((e) => e.full.includes(text) && !missesAccent(input, e.name));
  if (id < 0) id = best((e) => e.full.includes(text));
  // A better-known player's full name is theirs alone: "Frank Lampard" is not Frank Lampard Sr.
  const known = everyone[prompt.pool].get(text), exact = known !== undefined && pool[known].full.includes(text);
  if (id < 0) id = best((e) => e.short.includes(text) && !(exact && text.includes(' ') && pool[known].fame > e.fame));
  // Leaving out accents is fine: "cech" is Čech. Only a real misspelling gets asked about.
  const found = (kind: 'hit' | 'spelling'): Match => ({ kind, id, name: pool[id].name });
  if (id >= 0) return found('hit');

  const heard = sound(text), words = person ? text.split(' ') : clubWords(text);
  let low = Infinity, est = -1;
  for (const [i, w] of prompt.answers) {
    const c = closeness(pool[i], text, heard, words, person);
    if (c < low || (c === low && c < Infinity && w > est)) { low = c; est = w; id = i; }
  }
  // Unless it belongs to somebody obscure and a star who is a right answer is a letter or two away.
  if (exact && !(person && id >= 0 && low <= 1 && pool[known].fame < 15 && pool[id].fame >= 60)) return { kind: 'wrong', name: pool[known].name };
  // Right words, just without the "FC" or in another order.
  if (low <= 0.1) return found('hit');
  // Spelt exactly like someone else? Then it's them, unless it's only a surname and a right answer is a letter away.
  if (known !== undefined && (id < 0 || low > 1)) return { kind: 'wrong', name: pool[known].name };
  // Closer to a famous name that doesn't fit than to anyone who does.
  let other = -1, near = Infinity;
  for (const i of famous[prompt.pool]) {
    if (prompt.answers.has(i)) continue;
    const c = closeness(pool[i], text, heard, words, person);
    if (c < near) { near = c; other = i; }
  }
  if (id >= 0 && (low <= near || known !== undefined)) return found('spelling');
  return other >= 0 ? { kind: 'wrong', name: pool[other].name } : { kind: 'unknown' };
}

/** What an answer is worth. Fixed by the prompt and the answer alone: who plays, and how often, never changes it. */
export function rate(prompt: GamePrompt, id: number): { tier: Tier; points: number; pct: number } {
  const mine = prompt.answers.get(id)!, r = rarity(mine, prompt.top, prompt.spread);
  return { tier: tierOf(r), points: pointsOf(r), pct: mine * 100 };
}

export function reveal(prompt: GamePrompt): Reveal {
  const pool = pools[prompt.pool];
  const rows = [...prompt.answers].map(([i, e]) => ({ i, name: pool[i].name, fame: pool[i].fame, pct: e * 100 })).sort((a, b) => b.pct - a.pct);
  const common = rows.slice(0, 3);
  const worldies = rows.slice(3).filter((r) => rate(prompt, r.i).tier >= 4).sort((a, b) => b.fame - a.fame).slice(0, 3);
  const strip = ({ name, pct }: { name: string; pct: number }) => ({ name, pct });
  return { common: common.map(strip), worldies: worldies.map(strip), total: rows.length };
}
