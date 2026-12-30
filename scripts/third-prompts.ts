/** The third wave: a hundred or so prompts of new kinds, appended after the first two so nothing already in play moves. */
import { norm, surnames } from '../shared/names.ts';
import type { Kit, morePrompts, Weights } from './more-prompts.ts';

export function thirdPrompts(k: Kit, f: ReturnType<typeof morePrompts>) {
  const { meta, more, fame } = k, { W, NW, nSquads, clubs, nations, pick, plays, sum, the, ROLES, people, went } = f;
  const kinds: Record<string, number> = {};
  /** Adds up to `most` prompts of a kind, those with the most familiar answers first. */
  const emit = (group: string, most: number, list: [id: string, q: string, w: Weights, big?: boolean][], min = 10, fans = 45) => {
    const known = (w: Weights, l: number) => [...w.keys()].filter((q) => meta[q].l >= l).length;
    const good = list.filter(([, , w]) => w.size >= min && known(w, fans) >= 6).sort((x, y) => known(y[2], 70) - known(x[2], 70) || known(y[2], 45) - known(x[2], 45)).slice(0, most);
    for (const [id, q, w, big] of good) {
      const total = [...w.values()].reduce((x, y) => x + y, 0), n = known(w, 45);
      k.add({ id, q, deck: (big && known(w, 70) >= 4) || known(w, 70) >= 9 ? 'classic' : 'deep', pool: 'p', group, a: [...w].sort((x, y) => y[1] - x[1]).map(([p, v]) => [k.player(p), Number((v / total).toPrecision(3))]), ...(n >= 25 ? { hot: 1 as const } : {}), ...(n >= 15 ? { blitz: 1 as const } : {}) });
    }
    kinds[group] = good.length;
  };
  // Everyone with a cap, weighted by how likely they are to come to mind for their country.
  const capped: Weights = new Map();
  for (const n of nations) for (const [q, w] of NW[n.id]) capped.set(q, Math.max(capped.get(q) ?? 0, w * (0.5 + fame(q))));
  // Smaller nations count too: Aubameyang won his caps with Gabon.
  const elsewhere = new Map<string, { nation: string; apps: number }[]>();
  for (const [nation, list] of Object.entries(more.others)) for (const s of list) {
    if (s.apps === 0 || !meta[s.p]) continue;
    elsewhere.set(s.p, [...(elsewhere.get(s.p) ?? []), { nation, apps: s.apps ?? 0 }]);
    if (!capped.has(s.p)) capped.set(s.p, fame(s.p) * 0.3);
  }
  const caps = (q: string) => Math.max(0, ...nations.map((n) => (nSquads[n.id].has(q) ? sum(nSquads[n.id], q, 'apps') : 0)), ...(elsewhere.get(q) ?? []).map((x) => x.apps));
  const anyone = (set: Set<string>): Weights => new Map([...set].map((q) => [q, capped.get(q) ?? fame(q) * 0.2]));
  // Yaya Touré did play in defence, but nobody thinks of him first.
  const natural = (q: string) => ROLES.filter(([, , re]) => plays(q, re)).length ** -3;

  // ---- famous surnames, however many families share them
  const families = new Map<string, { shown: Map<string, number>; w: Weights }>();
  for (const [q, m] of Object.entries(meta)) {
    const last = m.n.split(' ').at(-1)!;
    if (!m.n.includes(' ') || last.length < 4 || last === 'Cruz' || /^(Júnior|Junior|Filho|Neto|Jr\.?|Sr\.?)$/.test(last) || !surnames(m.n).includes(norm(last))) continue;
    const x = families.get(norm(last)) ?? { shown: new Map(), w: new Map() };
    x.shown.set(last, (x.shown.get(last) ?? 0) + 1); x.w.set(q, fame(q)); families.set(norm(last), x);
  }
  emit('surname', 28, [...families].map(([key, x]) => [`last:${key}`, `Name a footballer whose surname is ${[...x.shown].sort((p, q) => q[1] - p[1])[0][0]}`, x.w]), 15, 30);

  // ---- internationals with a proper career, by club
  emit('capped at club', 24, clubs.map((c) => [`capped:${c.id}`, `Name a player with 50 or more caps who has played for ${c.name}`, pick(W[c.id], (q) => caps(q) >= 50), !!c.big]), 14);

  // ---- positions at tournaments
  const cup = Object.entries(went);
  emit('tournament position', 36, cup.flatMap(([id, t]) => [
    ...ROLES.map(([r, role, re]): [string, string, Weights, boolean] => [`${r}:at:${id}`, `Name a ${role} who went to ${t.label}`, pick(anyone(t.set), (q) => plays(q, re) && !meta[q].gk, natural), /201|202/.test(t.label)]),
    [`gk:at:${id}`, `Name a goalkeeper who went to ${t.label}`, pick(anyone(t.set), (q) => meta[q].gk), /201|202/.test(t.label)] as [string, string, Weights, boolean],
  ]), 18);

  // ---- two tournaments running, for one country
  const order = cup.filter(([id]) => !/africa/.test(id)).map(([id, t]) => ({ id, ...t, y: +/\d{4}/.exec(t.label)![0] })).sort((x, y) => x.y - y.y);
  const twice: [string, string, Weights, boolean][] = [];
  for (const x of order) for (const y of order) if (y.y - x.y === 2 || (y.y - x.y === 4 && /World/.test(x.label) === /World/.test(y.label))) for (const n of nations.filter((z) => z.main))
    twice.push([`twice:${n.id}:${x.id}:${y.id}`, `Name a player who went to both ${x.label} and ${y.label} with ${the(n.name)}`, pick(NW[n.id], (q) => x.set.has(q) && y.set.has(q)), y.y >= 2006]);
  const per = new Map<string, number>();
  const stars = (w: Weights) => [...w.keys()].filter((q) => meta[q].l >= 60).length;
  emit('two tournaments', 18, twice.sort((x, y) => stars(y[2]) - stars(x[2])).filter(([id]) => { const n = id.split(':')[1], c = per.get(n) ?? 0; per.set(n, c + 1); return c < 3; }), 9);

  // ---- born in one country, capped by another
  const HOME: [string, RegExp, string][] = [['France', /France/, 'fra'], ['the Netherlands', /Netherlands/, 'ned'], ['Germany', /Germany/, 'ger'], ['Belgium', /Belgium/, 'bel'], ['Spain', /Spain/, 'esp'], ['Brazil', /Brazil/, 'bra'], ['Argentina', /Argentina/, 'arg']];
  const african = people(f.AFRICA, f.AFR2);
  emit('born elsewhere', 10, HOME.flatMap(([where, re, id]): [string, string, Weights, boolean][] => {
    const born = (q: string) => re.test(more.people[q]?.born ?? ''), away = (q: string) => nations.some((n) => n.id !== id && nSquads[n.id].has(q)) || (elsewhere.get(q) ?? []).some((x) => x.nation !== 'East Germany');
    return [[`capless:${id}`, `Name a player born in ${where} who has played for another country`, pick(capped, (q) => born(q) && away(q)), true], [`afr:${id}`, `Name an African international born in ${where}`, pick(capped, (q) => born(q) && african.has(q)), false]];
  }), 12);
  console.log('third wave', JSON.stringify(kinds));
}
