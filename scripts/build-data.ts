/** Turns data/raw.json plus the hand-ranked estimates into the prompts the game serves (data/game.json). */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { norm } from '../shared/names.ts';
import { CLUBS, NATIONS, TOURNAMENTS } from './sources.ts';
import { MORE_CLUB_ALIASES } from './more-estimates.ts';
import { morePrompts } from './more-prompts.ts';
import { thirdPrompts } from './third-prompts.ts';
import { CLUB_ALIASES, CLUB_RANKS, CLUB_SETS, NATION_ALIASES, NATION_RANKS, NATION_SETS, NICKNAMES, PLAYER_SETS } from './estimates.ts';

type Spell = { p: string; from?: number; to?: number; apps?: number };
type Meta = { n: string; a: string[]; l: number; b?: number; gk?: 1 };
const raw = JSON.parse(readFileSync('data/raw.json', 'utf8')) as {
  meta: Record<string, Meta>; clubs: Record<string, Spell[]>; nations: Record<string, Spell[]>; tournaments: Record<string, string[]>;
  careers: Record<string, { q: string; clubs: { q: string; name: string; links: number; from?: number; to?: number; apps?: number; type: string }[] }>;
};
const { meta } = raw;
const NOW = 2026;
const problems: string[] = [];

// ---------------------------------------------------------------- players
const RENAME: Record<string, string> = { 'Raúl González': 'Raúl', 'Ronaldo Luís Nazário de Lima': 'Ronaldo', 'Pelé': 'Pelé' };
for (const m of Object.values(meta)) if (RENAME[m.n]) { m.a.push(m.n); m.n = RENAME[m.n]; }
const byName = new Map<string, string[]>();
for (const [q, m] of Object.entries(meta)) for (const k of new Set([m.n, ...m.a].map(norm))) (byName.get(k) ?? byName.set(k, []).get(k)!).push(q);
const find = (name: string, inside?: Set<string>) => {
  const hits = byName.get(norm(name)) ?? [];
  const pick = (inside ? hits.filter((q) => inside.has(q)) : hits).sort((a, b) => meta[b].l - meta[a].l);
  // Exact display names beat aliases, so "Ronaldo" is the Brazilian and not Cristiano.
  return pick.find((q) => norm(meta[q].n) === norm(name)) ?? pick[0];
};
for (const [name, list] of Object.entries(NICKNAMES)) { const q = find(name); if (q) meta[q].a.push(...list.split(',')); }
const make = (name: string) => { const q = `x:${norm(name)}`; meta[q] ??= { n: name, a: NICKNAMES[name]?.split(',') ?? [], l: 40 }; return q; };
const fame = (q: string) => (meta[q].l / 100) ** 2.2;

// ---------------------------------------------------------------- weights
type Weights = Map<string, number>;
const rankWeight = (i: number) => 1 / (i + 1) ** 0.85;

/** Puts the hand-ranked names on top and squeezes everyone else in below them. */
function blend(auto: Weights, ranks: string | undefined, label: string, addMissing = false): Weights {
  const inside = new Set(auto.keys());
  const out: Weights = new Map();
  const names = ranks?.split(', ') ?? [];
  names.forEach((n, i) => {
    let q = find(n, inside);
    if (!q && addMissing) q = find(n) ?? make(n);
    if (q) { if (!out.has(q)) out.set(q, rankWeight(i)); } else problems.push(`${label}: ${n}`);
  });
  const rest = [...auto].filter(([q]) => !out.has(q));
  const top = Math.max(...rest.map((r) => r[1]), 1e-9);
  const ceiling = names.length ? rankWeight(names.length) : 1;
  for (const [q, w] of rest) out.set(q, (w / top) * ceiling);
  return out;
}

const real = (s: Spell) => {
  const m = meta[s.p];
  if (!m) return false;
  if (s.apps !== undefined) return s.apps > 0;
  // No appearance count: vandalised entries rarely bother with dates, real ones have them.
  return (m.b ?? 1980) < 1955 || (s.from !== undefined && (s.to === undefined || s.to > s.from));
};
const recency = (to: number) => Math.max(0.25, Math.min(1, 1 - (NOW - to) / 55));

function squad(spells: Spell[]) {
  const by = new Map<string, { apps: number; spells: Spell[]; to: number }>();
  for (const s of spells.filter(real)) {
    const cur = by.get(s.p) ?? by.set(s.p, { apps: 0, spells: [], to: 0 }).get(s.p)!;
    cur.apps += s.apps ?? 20; cur.spells.push(s); cur.to = Math.max(cur.to, s.to ?? (s.from && s.from > 2010 ? NOW : (s.from ?? 1950)));
  }
  return by;
}
const autoClub = (by: ReturnType<typeof squad>): Weights => new Map([...by].map(([q, s]) => [q, fame(q) * (0.04 + Math.min(1, s.apps / 160)) ** 0.75 * recency(s.to)]));
const autoNation = (by: ReturnType<typeof squad>): Weights => new Map([...by].map(([q, s]) => [q, fame(q) * (0.1 + Math.min(1, s.apps / 60)) * recency(s.to)]));

const clubSquad = Object.fromEntries(CLUBS.map((c) => [c.id, squad(raw.clubs[c.id] ?? [])]));
const nationSquad = Object.fromEntries(NATIONS.map((n) => [n.id, squad(raw.nations[n.id] ?? [])]));
const clubW = Object.fromEntries(CLUBS.map((c) => [c.id, blend(autoClub(clubSquad[c.id]), CLUB_RANKS[c.id], c.name)]));
const nationW = Object.fromEntries(NATIONS.map((n) => [n.id, blend(autoNation(nationSquad[n.id]), NATION_RANKS[n.id], n.name)]));

// ---------------------------------------------------------------- pools and prompts
type Row = [string, string[], number];
const pools = { p: [] as Row[], c: [] as Row[], n: [] as Row[] };
const idx = new Map<string, number>();
/** Shown name, where the usual one would be mistaken for someone else. */
const SHOWN: Record<string, string> = { [find('R9')!]: 'Ronaldo Nazário' };
const player = (q: string) => {
  if (!idx.has(q)) { const n = SHOWN[q] ?? meta[q].n; idx.set(q, pools.p.push([n, [...new Set([meta[q].n, ...meta[q].a])].filter((a) => a !== n), meta[q].l]) - 1); }
  return idx.get(q)!;
};
const things = (pool: 'c' | 'n', aliases: Record<string, string>) => {
  const seen = new Map<string, number>();
  return (name: string, links = 60) => {
    // A team's own name comes first: Russia is not the Soviet Union, though it may be typed for it.
    const known = name in aliases ? name : Object.keys(aliases).find((k) => [k, ...aliases[k].split(',')].some((x) => norm(x) === norm(name))) ?? name;
    if (!seen.has(known)) seen.set(known, pools[pool].push([known, aliases[known]?.split(',').filter(Boolean) ?? [], links]) - 1);
    return seen.get(known)!;
  };
};
const club = things('c', { ...CLUB_ALIASES, ...MORE_CLUB_ALIASES }), nation = things('n', NATION_ALIASES);

interface Out { id: string; q: string; deck: 'classic' | 'deep'; pool: 'p' | 'c' | 'n'; a: [number, number][]; group: string; hot?: 1; blitz?: 1; wave?: 2 | 3 }
const out: Out[] = [];
function emit(id: string, q: string, deck: 'classic' | 'deep' | 'auto', group: string, w: Weights, min = 6) {
  const known = [...w.keys()].filter((p) => meta[p].l >= 45).length;
  if (w.size < min || known < 4) return;
  const total = [...w.values()].reduce((a, b) => a + b, 0);
  const a = [...w].sort((x, y) => y[1] - x[1]).map(([p, v]): [number, number] => [player(p), Number((v / total).toPrecision(3))]);
  const stars = [...w.keys()].filter((p) => meta[p].l >= 70).length;
  out.push({ id, q, deck: deck === 'auto' ? (stars >= 4 ? 'classic' : 'deep') : deck, pool: 'p', a, group, ...(known >= 25 ? { hot: 1 as const } : {}), ...(known >= 15 ? { blitz: 1 as const } : {}) });
}
const top = (w: Weights) => Math.max(...w.values(), 1e-9);
/** Someone answers "played for both" only if they link him to both, so the weaker link counts. */
const cross = (a: Weights, b: Weights): Weights => new Map([...a].filter(([q]) => b.has(q)).map(([q, w]) => [q, Math.sqrt((w / top(a)) * (b.get(q)! / top(b)))]));

for (const c of CLUBS) {
  emit(`club:${c.id}`, `Name a player who has played for ${c.name}`, c.big ? 'classic' : 'deep', 'club', clubW[c.id]);
  emit(`gk:${c.id}`, `Name a goalkeeper who has played for ${c.name}`, c.big ? 'classic' : 'deep', 'gk', new Map([...clubW[c.id]].filter(([q]) => meta[q].gk)));
  for (const d of [1990, 2000, 2010, 2020]) {
    const w: Weights = new Map();
    for (const [q, s] of clubSquad[c.id]) {
      const years = Math.max(0, ...s.spells.filter((x) => x.from).map((x) => Math.min(d + 9, x.to ?? (x.from! >= 2014 ? NOW : x.from!)) - Math.max(d, x.from!) + 1));
      if (years > 0) w.set(q, clubW[c.id].get(q)! * Math.min(1, years / 4));
    }
    emit(`dec:${c.id}:${d}`, `Name a player who was at ${c.name} in the ${d === 2000 ? '2000s' : `${d}s`}`, c.big && d >= 2000 ? 'classic' : 'deep', 'decade', w, 12);
  }
}
for (let i = 0; i < CLUBS.length; i++) for (let j = i + 1; j < CLUBS.length; j++) {
  const [a, b] = [CLUBS[i], CLUBS[j]];
  emit(`both:${a.id}:${b.id}`, `Name a player who has played for both ${a.name} and ${b.name}`, a.big && b.big ? 'auto' : 'deep', 'both', cross(clubW[a.id], clubW[b.id]));
}
for (const n of NATIONS) {
  emit(`nat:${n.id}`, `Name a player who has played for ${n.name}`, NATION_RANKS[n.id] || ['ned', 'ita', 'bel', 'cro'].includes(n.id) ? 'classic' : 'deep', 'nation', nationW[n.id]);
  for (const c of CLUBS) {
    if (c.name.startsWith(n.name)) continue;
    emit(`nc:${n.id}:${c.id}`, `Name ${/^[AEIOU]/.test(n.adj) && n.adj !== 'Uruguayan' ? 'an' : 'a'} ${n.adj} international who has played for ${c.name}`, c.big ? 'auto' : 'deep', 'nation-club', cross(nationW[n.id], clubW[c.id]));
  }
  for (const t of TOURNAMENTS) {
    const inSquad = new Set(raw.tournaments[t.id]);
    const w: Weights = new Map([...nationW[n.id]].filter(([q]) => inSquad.has(q)));
    if (w.size >= 18 && w.size <= 26) emit(`wc:${n.id}:${t.year}`, `Name a player from ${n.name}’s ${t.year} World Cup squad`, t.year >= 2010 ? 'auto' : 'deep', 'squad', w);
  }
}
const champions: [string, number][] = [['fra', 1998], ['bra', 2002], ['ita', 2006], ['esp', 2010], ['ger', 2014], ['fra', 2018]];
const winners: Weights = new Map();
for (const [n, y] of champions) for (const q of raw.tournaments[`wc${y}`]) if (nationW[n].has(q)) winners.set(q, Math.max(winners.get(q) ?? 0, nationW[n].get(q)!));
for (const n of PLAYER_SETS.find((s) => s.id === 'arg22')!.a.split(', ')) { const q = find(n, new Set(nationW.arg.keys())); if (q) winners.set(q, n === 'Lionel Messi' ? 2 : nationW.arg.get(q)!); }
emit('set:wcwinner', 'Name a player from a World Cup-winning squad between 1998 and 2022', 'classic', 'honour', winners);
for (const c of CLUBS.filter((x) => x.big)) emit(`wcw:${c.id}`, `Name a World Cup winner (1998–2022) who has played for ${c.name}`, 'auto', 'honour', cross(winners, clubW[c.id]));

for (const s of PLAYER_SETS) {
  const w = blend(new Map(), s.a, s.id, true);
  const total = [...w.values()].reduce((a, b) => a + b, 0);
  out.push({ id: `set:${s.id}`, q: s.q, deck: s.deck, pool: 'p', group: 'honour', a: [...w].map(([q, v]) => [player(q), Number((v / total).toPrecision(3))]), ...(w.size >= 25 ? { blitz: 1 as const } : {}) });
}
for (const [sets, add, pool] of [[CLUB_SETS, club, 'c'], [NATION_SETS, nation, 'n']] as const) for (const s of sets) {
  const names = s.a.split(', ');
  const total = names.reduce((a, _, i) => a + rankWeight(i), 0);
  out.push({ id: `set:${s.id}`, q: s.q, deck: s.deck, pool, group: 'team', a: names.map((n, i) => [add(n), Number((rankWeight(i) / total).toPrecision(3))]), ...(names.length >= 15 ? { blitz: 1 as const } : {}), ...(names.length >= 40 ? { hot: 1 as const } : {}) });
}

// "Who was there with him"
const STARS = 'Lionel Messi@bar|Cristiano Ronaldo@rma|Cristiano Ronaldo@mun|Wayne Rooney@mun|Thierry Henry@ars|Didier Drogba@che|Steven Gerrard@liv|Mohamed Salah@liv|Zinedine Zidane@rma|Kaká@mil|Paolo Maldini@mil|Francesco Totti@rom|Neymar@psg|Zlatan Ibrahimović@psg|Robert Lewandowski@bay|Marco Reus@bvb|Kevin De Bruyne@mci|Harry Kane@tot|Ronaldinho@bar|Javier Zanetti@int|Gianluigi Buffon@juv|Luis Suárez@liv|Eden Hazard@che|Mesut Özil@ars|Diego Forlán@atm|Karim Benzema@rma|Fernando Torres@liv|Alan Shearer@new|Kylian Mbappé@psg|Xavi@bar'.split('|');
for (const s of STARS) {
  const [name, cid] = s.split('@');
  const c = CLUBS.find((x) => x.id === cid)!;
  const q = find(name, new Set(clubSquad[cid].keys()));
  if (!q) { problems.push(`star ${s}`); continue; }
  const w: Weights = new Map();
  for (const mine of clubSquad[cid].get(q)!.spells.filter((x) => x.from && (x.apps ?? 0) > 10)) for (const [p, o] of clubSquad[cid]) if (p !== q) for (const x of o.spells) {
    if (x.from && Math.min(x.to ?? NOW, mine.to ?? NOW) - Math.max(x.from, mine.from!) >= 1) w.set(p, clubW[cid].get(p)!);
  }
  emit(`with:${norm(name)}:${cid}`, `Name a player who was at ${c.name} at the same time as ${name}`, 'classic', 'teammate', w);
}

// "Name a club he played for"
const clean = (s: string) => s.replace(/ Club de Fútbol$/, '').replace(/^(A\.?F\.?C\.?|F\.?C\.?|A\.?C\.?|S\.?S\.?C?|A\.?S\.?|R\.?C\.?D?|S\.?C\.?|C\.?F\.?|C\.?D\.?|U\.?D\.?|U\.?S\.?|S\.?V\.?|S\.?L\.?|F\.?K\.?|C\.?R\.?|U\.?C\.?|ACF|VfL|VfB|TSG|O?GC|OGC|LOSC|Club Atlético) (?=\p{L})/u, '')
  .replace(/ (A\.?F\.?C\.?|F\.?C\.?|C\.?F\.?|S\.?C\.?|S\.?K\.?|F\.?K\.?|A\.?C\.?|C\.?P\.?|F\.?R\.?|J\.?K\.?|E\.?C\.?|G\.?C\.?|SFC|CFC|FCO|FBPA|\d{4}|Calcio|Club)$/u, '').replace(/ (F\.?C\.?|Calcio|\d{4})$/u, '').trim();
const FIX: Record<string, string> = { Milan: 'AC Milan', 'Paris Saint-Germain': 'PSG', 'Manchester United': 'Manchester United', 'Olympique de Marseille': 'Marseille', 'Olympique Lyonnais': 'Lyon', Santos: 'Santos', 'São Paulo': 'São Paulo', 'S.C. Corinthians Paulista': 'Corinthians', 'Corinthians Paulista': 'Corinthians', Internacional: 'Internacional', 'Sporting': 'Sporting CP', 'Al-Nassr': 'Al Nassr', 'Al-Hilal': 'Al Hilal', Flamengo: 'Flamengo',
  'Lille OSC': 'Lille', 'Fenerbahçe Istanbul': 'Fenerbahçe', 'Deportivo de A Coruña': 'Deportivo La Coruña', 'Feyenoord Rotterdam': 'Feyenoord', 'Clube de Regatas do Flamengo': 'Flamengo', 'Club Athletico Paranaense': 'Athletico Paranaense', 'Esporte Clube Bahia': 'Bahia',
  'Montpellier Hérault Sport': 'Montpellier', 'Stade Rennais': 'Rennes', 'Espanyol de Barcelona': 'Espanyol', 'Clube Atlético Mineiro': 'Atlético Mineiro', 'Sociedade Esportiva Palmeiras': 'Palmeiras', 'Club Social y Deportivo Colo-Colo': 'Colo-Colo', 'Stade Malherbe Caen': 'Caen',
  'Stade Brestois 29': 'Brest', 'En Avant de Guingamp': 'Guingamp', Montréal: 'Montreal', Qatar: 'Qatar SC', 'Los Angeles': 'LAFC', 'Atalanta BC': 'Atalanta', 'Envigado Fútbol': 'Envigado', 'Levante UD': 'Levante', 'SD Eibar': 'Eibar', 'Al Sadd Sports': 'Al Sadd', 'KAA Gent': 'Gent', 'R.S.C. Anderlecht': 'Anderlecht',
  'Sochaux-Montbéliard': 'Sochaux', 'Grenoble Foot 38': 'Grenoble', 'Santa Cruz Futebol Clube': 'Santa Cruz', 'Paulista Futebol Clube': 'Paulista', 'Mogi Mirim Esporte Clube': 'Mogi Mirim', 'K.S.K. Beveren': 'Beveren', 'HFC Haarlem': 'Haarlem', 'Ravenna Sport': 'Ravenna', 'Adelaide United Football': 'Adelaide United',
  'Shabab AlAhli Dubai': 'Shabab Al Ahli', 'Associação Desportiva São Caetano': 'São Caetano', 'Red Bull Salzburg': 'RB Salzburg', 'Djurgårdens IF Fotboll': 'Djurgården', 'Hertha BSC': 'Hertha Berlin', 'Gimnasia de la plata': 'Gimnasia La Plata' };
for (const [title, c] of Object.entries(raw.careers)) {
  const w = new Map<number, number>();
  for (const x of c.clubs) {
    if (!x.apps || /national|under-|olympic|youth|women|baskonia/i.test(`${x.type} ${x.name}`) || /\b(B|II|U\d\d|Atlètic|Castilla|Primavera|Jong)\b/.test(x.name)) continue;
    const base = clean(x.name);
    const i = club(FIX[base] ?? base, x.links);
    w.set(i, (w.get(i) ?? 0) + (x.links / 100) ** 1.3 * Math.min(1, 0.05 + x.apps / 130) ** 0.8);
  }
  if (w.size < 5) continue;
  const total = [...w.values()].reduce((a, b) => a + b, 0);
  const name = title.replace(/ \(.*\)/, '');
  const shown = title.startsWith('Ronaldo (') ? 'Ronaldo Nazário' : title.startsWith('Adriano (') ? 'Adriano (the Brazilian striker)' : name;
  out.push({ id: `career:${c.q}`, q: `Name a club ${shown} has played for`, deck: (meta[c.q]?.l ?? 0) >= 80 ? 'classic' : 'deep', pool: 'c', group: 'career', a: [...w].sort((a, b) => b[1] - a[1]).map(([i, v]) => [i, Number((v / total).toPrecision(3))]) });
}

// Second wave: only ever appended, so the first wave's answers and values don't move.
const first = out.length;
if (existsSync('data/raw-more.json')) {
  const more = JSON.parse(readFileSync('data/raw-more.json', 'utf8'));
  for (const [q, m] of Object.entries(more.meta as Record<string, Meta>)) if (m.n) meta[q] ??= m;
  const ids = new Set(out.map((o) => o.id)), oldQuestions = new Set(out.map((o) => o.q));
  let wave: 2 | 3 = 2;
  const kit = {
    raw, more, meta, NOW, clubW, nationW, squad, autoClub, autoNation, top, cross, fame, player, club, nation, oldQuestions, has: (id) => ids.has(id),
    clubName: (n) => { const base = clean(n); return FIX[base] ?? base; },
    add: (p) => { if (ids.has(p.id) || oldQuestions.has(p.q)) return; ids.add(p.id); oldQuestions.add(p.q); out.push({ ...p, wave }); },
  } satisfies Parameters<typeof morePrompts>[0];
  const found = morePrompts(kit);
  wave = 3;
  thirdPrompts(kit, found);
}
console.log('waves', first, out.filter((o) => o.wave === 2).length, out.filter((o) => o.wave === 3).length);

// Everyone else famous, so a wrong name can still be recognised as a real player.
for (const q of Object.keys(meta)) if (meta[q].l >= 25) player(q);
// A full name belongs to the better-known player: "Frank Lampard" is never his father.
const owner = new Map<string, number>();
for (const [n, , l] of pools.p) owner.set(norm(n), Math.max(owner.get(norm(n)) ?? 0, l));
for (const e of pools.p) e[1] = e[1].filter((x) => !norm(x).includes(' ') || (owner.get(norm(x)) ?? 0) <= e[2]);
writeFileSync('data/game.json', JSON.stringify({ pools, prompts: out }));

const count = (f: (o: Out) => string) => JSON.stringify(out.reduce<Record<string, number>>((m, o) => ({ ...m, [f(o)]: (m[f(o)] ?? 0) + 1 }), {}));
console.log(out.length, 'prompts', count((o) => o.deck), count((o) => o.group), 'hot', out.filter((o) => o.hot).length, 'blitz', out.filter((o) => o.blitz).length);
console.log('pools', pools.p.length, pools.c.length, pools.n.length);
console.log(`${problems.length} ranked names with no matching fact:\n  ${problems.join('\n  ')}`);
if (process.argv.includes('--sample')) for (const id of ['club:ars', 'both:juv:int', 'both:mun:rma', 'nc:bra:mil', 'club:spo', 'wc:ger:2014', 'gk:mun', 'with:lionel messi:bar', 'nc:egy:eve', 'wcw:ars', 'club:gal']) {
  const o = out.find((x) => x.id === id); if (o) console.log(`\n${o.q} [${o.deck}, ${o.a.length}]\n  ${o.a.slice(0, 14).map(([i, w]) => `${pools.p[i][0]} ${(w * 100).toFixed(1)}`).join(', ')}`);
}
if (process.argv.includes('--sample')) console.log(pools.c.map((c) => c[0]).join(' | '));
