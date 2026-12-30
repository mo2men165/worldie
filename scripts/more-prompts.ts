/**
 * The second wave of prompts. Everything here is appended after the first wave, which stays exactly as it was:
 * its answers keep their values, and past Dailies still come out the same.
 */
import { norm, surnames } from '../shared/names.ts';
import { CLUBS, MORE_CLUBS, MORE_NATIONS, MORE_TOURNAMENTS, NATIONS, TOURNAMENTS, type Club } from './sources.ts';
import { MANAGED, NOT_FIRST_TEAM, REIGNS, TEAM_FIX, TEAM_LISTS } from './more-estimates.ts';

export type Spell = { p: string; from?: number; to?: number; apps?: number; goals?: number };
export type Weights = Map<string, number>;
type Squad = Map<string, { apps: number; spells: Spell[]; to: number }>;
type Deck = 'classic' | 'deep';
type Meta = { n: string; a: string[]; l: number; b?: number; gk?: 1 };
interface More {
  clubs: Record<string, Spell[]>; nations: Record<string, Spell[]>; others: Record<string, Spell[]>; tournaments: Record<string, string[]>; cities: Record<string, string[]>;
  seasons: Record<string, { name: string; links: number }[]>;
  careers: Record<string, { q: string; name: string; links: number; from?: number; to?: number; apps?: number; type: string }[]>;
  people: Record<string, { pos?: string; born?: string }>;
}
export interface Kit {
  raw: { tournaments: Record<string, string[]> }; more: More; meta: Record<string, Meta>; NOW: number;
  clubW: Record<string, Weights>; nationW: Record<string, Weights>;
  squad: (s: Spell[]) => Squad; autoClub: (s: Squad) => Weights; autoNation: (s: Squad) => Weights; top: (w: Weights) => number; cross: (a: Weights, b: Weights) => Weights; fame: (q: string) => number;
  player: (q: string) => number; club: (name: string, links?: number) => number; nation: (name: string, links?: number) => number; clubName: (raw: string) => string;
  add: (p: { id: string; q: string; deck: Deck; pool: 'p' | 'c' | 'n'; group: string; a: [number, number][]; hot?: 1; blitz?: 1 }) => void; has: (id: string) => boolean; oldQuestions: Set<string>;
}

interface Draft { id: string; q: string; group: string; w: Weights; big: boolean; stars: number; known: number }

export function morePrompts(k: Kit) {
  const { more, meta, NOW, top, cross, fame } = k;
  // Listed as footballers, but nobody would call them that: Bohr, Milei, Sherrington, Sanz, Langenus, Rosell.
  const NOT_PLAYERS = new Set(['Q7085', 'Q52395487', 'Q213504', 'Q1067412', 'Q461172', 'Q311954']);
  const a = (s: string) => `${/^([AEIOU]|RB |LA )/.test(s) && !/^(Euro|Uru|Ukr)/.test(s) ? 'an' : 'a'} ${s}`;
  const the = (n: string) => (/^(Netherlands|United|Czech Rep|Republic)/.test(n) ? `the ${n}` : n);
  const clubs: Club[] = [...CLUBS, ...MORE_CLUBS].filter((c) => more.clubs[c.id]?.length);
  const nations = [...NATIONS, ...MORE_NATIONS].map((n) => ({ ...n, main: NATIONS.some((x) => x.id === n.id) }));
  more.nations.rsa ??= more.others['South Africa'];
  const squads: Record<string, Squad> = {}, W: Record<string, Weights> = {}, nSquads: Record<string, Squad> = {}, NW: Record<string, Weights> = {};
  /** First-wave weights where we have them, so a player is as likely an answer here as there. */
  const weigh = (fresh: Weights, old?: Weights) => {
    if (!old) return fresh;
    const ratio = top(old) / top(fresh);
    return new Map([...fresh].map(([q, w]) => [q, old.get(q) ?? Math.min(w * ratio, top(old) * 0.05)]));
  };
  for (const c of clubs) { squads[c.id] = k.squad(more.clubs[c.id]); W[c.id] = weigh(k.autoClub(squads[c.id]), k.clubW[c.id]); }
  for (const n of nations) { nSquads[n.id] = k.squad(more.nations[n.id] ?? []); NW[n.id] = weigh(k.autoNation(nSquads[n.id]), k.nationW[n.id]); }
  const pick = (w: Weights, keep: (q: string) => unknown, scale: (q: string) => number = () => 1): Weights => new Map([...w].filter(([q]) => meta[q] && keep(q)).map(([q, v]) => [q, v * scale(q)]));

  const drafts: Draft[] = [];
  /** Queues a prompt if enough answers exist and enough of them are people fans have heard of. */
  const player = (id: string, q: string, group: string, w: Weights, big = false, min = 7) => {
    w = new Map([...w].filter(([p, v]) => meta[p] && v > 0));
    const known = [...w.keys()].filter((p) => meta[p].l >= 45).length;
    if (w.size < min || known < 5) return;
    drafts.push({ id, q, group, w, big, known, stars: [...w.keys()].filter((p) => meta[p].l >= 70).length });
  };
  const teams = (id: string, q: string, group: string, pool: 'c' | 'n', deck: Deck, list: [number, number][]) => {
    const by = new Map<number, number>();
    for (const [i, w] of list) by.set(i, Math.max(by.get(i) ?? 0, w));
    if (by.size < 5) return;
    const total = [...by.values()].reduce((x, y) => x + y, 0);
    k.add({ id, q, deck, pool, group, a: [...by].sort((x, y) => y[1] - x[1]).map(([i, w]) => [i, Number((w / total).toPrecision(3))]), ...(by.size >= 15 ? { blitz: 1 } : {}), ...(by.size >= 24 ? { hot: 1 } : {}) });
  };
  /** Keeps the prompts with the most familiar answers when a kind would otherwise take over. */
  const cap = (group: string, n: number, per?: (d: Draft) => string, each = Infinity) => {
    const mine = drafts.filter((d) => d.group === group).sort((x, y) => Number(y.big) - Number(x.big) || y.stars - x.stars || y.known - x.known);
    const seen = new Map<string, number>(), keep = new Set<Draft>();
    for (const d of mine) { const key = per?.(d) ?? ''; if (keep.size < n && (seen.get(key) ?? 0) < each) { keep.add(d); seen.set(key, (seen.get(key) ?? 0) + 1); } }
    for (let i = drafts.length - 1; i >= 0; i--) if (drafts[i].group === group && !keep.has(drafts[i])) drafts.splice(i, 1);
  };

  // ---- positions
  const plays = (q: string, re: RegExp) => re.test(more.people[q]?.pos ?? '');
  const ROLES: [string, string, RegExp][] = [['def', 'defender', /back|defender|sweeper|libero/i], ['midf', 'midfielder', /midfield|wing half|playmaker/i], ['fwd', 'forward or winger', /forward|striker|winger|attacker/i]];
  for (const c of clubs) for (const [id, role, re] of ROLES) player(`${id}:${c.id}`, `Name a ${role} who has played for ${c.name}`, 'position', pick(W[c.id], (q) => plays(q, re) && !meta[q].gk), !!c.big, 12);
  for (const n of nations) {
    for (const [id, role, re] of ROLES) player(`${id}:n:${n.id}`, `Name a ${role} who has played for ${the(n.name)}`, 'national position', pick(NW[n.id], (q) => plays(q, re) && !meta[q].gk), n.main, 12);
    player(`gk:n:${n.id}`, `Name a goalkeeper who has played for ${the(n.name)}`, 'national position', pick(NW[n.id], (q) => meta[q].gk), n.main);
  }
  cap('national position', 150);

  // ---- goals and games
  const sum = (s: Squad, q: string, f: 'goals' | 'apps') => {
    const sp = s.get(q)?.spells ?? [], seen = new Set<string>();
    let t = 0;
    // The same spell is sometimes recorded twice, and a few goal counts are plainly wrong.
    for (const x of sp) { const key = `${x.from}`; if (seen.has(key)) continue; seen.add(key); t += f === 'goals' && (x.goals ?? 0) > (x.apps ?? 0) * 1.3 ? 0 : (x[f] ?? 0); }
    return t;
  };
  const threshold = (s: Squad, f: 'goals' | 'apps', steps: number[], min: number) => steps.find((t) => [...s.keys()].filter((q) => sum(s, q, f) >= t).length >= min);
  for (const c of clubs) {
    const s = squads[c.id], g = threshold(s, 'goals', [100, 75, 50, 40, 30], 10), g2 = threshold(s, 'goals', [50, 25, 20], 25), m = threshold(s, 'apps', [300, 250, 200, 150, 100], 16);
    // Scorers come to mind for their goals, stalwarts for their years.
    if (g) player(`goals:${c.id}:${g}`, `Name a player with ${g} or more league goals for ${c.name}`, 'goals', pick(W[c.id], (q) => sum(s, q, 'goals') >= g, (q) => sum(s, q, 'goals') / g), !!c.big);
    if (g2 && g2 < (g ?? 999)) player(`goals:${c.id}:${g2}`, `Name a player with ${g2} or more league goals for ${c.name}`, 'goals', pick(W[c.id], (q) => sum(s, q, 'goals') >= g2, (q) => (sum(s, q, 'goals') / g2) ** 0.7), !!c.big);
    if (m) player(`apps:${c.id}:${m}`, `Name a player with ${m} or more league games for ${c.name}`, 'games', pick(W[c.id], (q) => sum(s, q, 'apps') >= m, (q) => sum(s, q, 'apps') / m), !!c.big);
    player(`few:${c.id}`, `Name a player who left ${c.name} having played fewer than 10 league games for them`, 'games', pick(W[c.id], (q) => { const x = s.get(q)!; return x.spells.every((y) => y.apps !== undefined && y.from && y.to) && x.apps > 0 && x.apps < 10; }), !!c.big, 12);
  }
  for (const n of nations) {
    const s = nSquads[n.id], g = threshold(s, 'goals', [50, 40, 30, 25, 20, 15, 10], 9), m = threshold(s, 'apps', [100, 80, 70, 50], 12);
    if (g) player(`goals:n:${n.id}`, `Name a player with ${g} or more goals for ${the(n.name)}`, 'caps', pick(NW[n.id], (q) => sum(s, q, 'goals') >= g, (q) => sum(s, q, 'goals') / g), n.main);
    if (m) player(`caps:${n.id}`, `Name a player with ${m} or more caps for ${the(n.name)}`, 'caps', pick(NW[n.id], (q) => sum(s, q, 'apps') >= m, (q) => sum(s, q, 'apps') / m), n.main);
  }
  const everyNation: Weights = new Map();
  for (const n of nations) for (const [q, w] of NW[n.id]) everyNation.set(q, Math.max(everyNation.get(q) ?? 0, w * (0.5 + fame(q))));
  const best = (q: string, f: 'goals' | 'apps') => Math.max(...nations.map((n) => (nSquads[n.id].has(q) ? sum(nSquads[n.id], q, f) : 0)));
  for (const t of [50, 40]) player(`goals:n:all:${t}`, `Name a player with ${t} or more international goals`, 'caps', pick(everyNation, (q) => best(q, 'goals') >= t, (q) => best(q, 'goals') / t), true);
  for (const t of [100, 125, 150]) player(`caps:all:${t}`, `Name a player with ${t} or more international caps`, 'caps', pick(everyNation, (q) => best(q, 'apps') >= t), true);

  // ---- where and when they were born
  const UK = new Set(['eng', 'sco', 'wal', 'nir', 'irl']);
  const BORN: Record<string, RegExp> = { usa: /United States/, ned: /Netherlands/, ptg: /Portugal/, civ: /Ivory|Ivoire/, kor: /Korea/, tur: /T[uü]rk/, cod: /Congo/, den: /Denmark/, cze: /Czech/, geo: /Georgia/ };
  for (const n of nations) {
    if (!UK.has(n.id)) player(`abroad:${n.id}`, `Name ${a(n.adj)} international born outside today’s ${n.name}`, 'birthplace', pick(NW[n.id], (q) => { const b = more.people[q]?.born; return b && !(BORN[n.id] ?? new RegExp(n.name)).test(b); }), n.main);
    for (const d of [1960, 1970, 1980, 1990, 2000]) player(`born:${n.id}:${d}`, `Name ${a(n.adj)} international born in the ${d === 2000 ? '2000s' : `${d}s`}`, 'birth decade', pick(NW[n.id], (q) => meta[q].b && meta[q].b! >= d && meta[q].b! < d + 10), n.main && d >= 1980, 12);
  }
  cap('birth decade', 130);
  for (const c of clubs) for (const d of [1970, 1980, 1990, 2000]) player(`gen:${c.id}:${d}`, `Name a player born in the ${d}s who has played for ${c.name}`, 'club generation', pick(W[c.id], (q) => meta[q].b && meta[q].b! >= d && meta[q].b! < d + 10), !!c.big, 15);
  cap('club generation', 120, (d) => d.id.split(':')[1], 2);
  for (const [city, list] of Object.entries(more.cities)) player(`city:${norm(city)}`, `Name a footballer born in ${city}`, 'birthplace', new Map(list.filter((q) => meta[q] && !NOT_PLAYERS.has(q)).map((q) => [q, fame(q) * Math.max(0.2, Math.min(1, ((meta[q].b ?? 1950) - 1930) / 60))])), ['London', 'Paris', 'Buenos Aires', 'Rio de Janeiro', 'Liverpool', 'Manchester', 'Amsterdam', 'São Paulo'].includes(city), 12);

  // ---- nationality at clubs
  const AFRICA = 'egy sen nga civ gha cmr mar alg mli cod tun rsa gui'.split(' '), SOUTH = 'bra arg uru col chi par per ecu'.split(' '), ASIA = 'jpn kor ksa'.split(' '), NORDIC = 'swe den nor fin isl'.split(' ');
  const AFR2 = 'Gabon,Togo,Burkina Faso,Cape Verde,Guinea-Bissau,Zimbabwe,Zambia,Kenya,Uganda,Angola,Benin,Congo,Liberia,Sierra Leone,Gambia,Mozambique,Equatorial Guinea,Madagascar,Mauritania,Libya,Sudan,Burundi,Rwanda,Tanzania,Namibia,Comoros,Central African Republic,Chad,Niger,Ethiopia,Malawi'.split(','), ASIA2 = 'Iran,Iraq,China,Uzbekistan,Qatar,United Arab Emirates,Indonesia,Thailand,India,Vietnam,Syria,Jordan,Lebanon,Palestine,Oman,Bahrain,Kuwait,Philippines'.split(',');
  const capped = (s: Spell) => s.apps === undefined || s.apps > 0;
  const people = (ids: string[], names: string[]) => new Set([...ids.flatMap((i) => [...nSquads[i].keys()]), ...names.flatMap((x) => (more.others[x] ?? []).filter(capped).map((s) => s.p))]);
  const REGIONS: [string, string, Set<string>][] = [['africa', 'an African', people(AFRICA, AFR2)], ['south', 'a South American', people(SOUTH, ['Bolivia', 'Venezuela'])], ['asia', 'an Asian', people(ASIA, ASIA2)], ['nordic', 'a Nordic', people(NORDIC, ['Faroe Islands'])]];
  for (const c of clubs) for (const [id, label, set] of REGIONS) {
    if (id === 'south' && /^(boc|riv|san|fla|spa|pal|cor)$/.test(c.id)) continue;
    if (id === 'africa' && /^(ahl|zam)$/.test(c.id)) continue;
    if (id === 'asia' && /^(nas|hil)$/.test(c.id)) continue;
    player(`${id}:${c.id}`, `Name ${label} international who has played for ${c.name}`, 'continent', pick(W[c.id], (q) => set.has(q)), !!c.big);
  }
  cap('continent', 160);
  for (const n of nations) for (const c of clubs) {
    if (k.has(`nc:${n.id}:${c.id}`) || c.name.startsWith(n.name)) continue;
    player(`nc:${n.id}:${c.id}`, `Name ${a(n.adj)} international who has played for ${c.name}`, 'nation-club', cross(NW[n.id], W[c.id]), false, 8);
  }
  cap('nation-club', 230, (d) => d.id.split(':')[1], 14);
  const home: Record<string, string[]> = {};
  for (const n of nations) home[n.name] = [...nSquads[n.id].keys()];
  for (const [name, list] of Object.entries(more.others)) if (!home[name]) home[name] = list.filter(capped).map((s) => s.p);
  for (const c of clubs) {
    const list: [number, number][] = [];
    for (const [name, ps] of Object.entries(home)) { const w = ps.reduce((t, q) => t + (W[c.id].get(q) ?? 0), 0); if (w > 0) list.push([k.nation(name), w ** 0.7]); }
    teams(`countries:${c.id}`, `Name a country with an international who has played for ${c.name}`, 'countries', 'n', c.big ? 'classic' : 'deep', list);
  }

  // ---- two clubs, and two clubs plus a passport
  for (let i = 0; i < clubs.length; i++) for (let j = i + 1; j < clubs.length; j++) {
    const [x, y] = [clubs[i], clubs[j]], both = cross(W[x.id], W[y.id]);
    if (!k.has(`both:${x.id}:${y.id}`)) player(`both:${x.id}:${y.id}`, `Name a player who has played for both ${x.name} and ${y.name}`, 'both', both, false, 8);
    if (x.big || y.big) for (const n of nations) if (!x.name.startsWith(n.name) && both.size >= 14) player(`trio:${n.id}:${x.id}:${y.id}`, `Name ${a(n.adj)} international who has played for ${x.name} and ${y.name}`, 'trio', pick(both, (q) => nSquads[n.id].has(q)), !!x.big && !!y.big, 6);
  }
  cap('both', 200, (d) => d.id.split(':')[2], 20);
  cap('trio', 110, (d) => d.id.split(':').slice(1, 3).join(), 4);

  // ---- who was there together
  const overlap = (s: Squad, from: number, to: number, not?: string) => (q: string) => q !== not && s.get(q)?.spells.some((x) => x.from && Math.min(x.to ?? (x.from >= 2016 ? NOW : x.from + 1), to) - Math.max(x.from, from) >= 1);
  for (const r of REIGNS) {
    const c = clubs.find((x) => x.id === r.club)!;
    player(`under:${norm(r.name)}:${r.club}:${r.from}`, `Name a player who was at ${c.name} under ${r.name}${REIGNS.filter((x) => x.name === r.name && x.club === r.club).length > 1 ? ` (${r.from}–${r.to})` : ''}`, 'manager', pick(W[r.club], overlap(squads[r.club], r.from, r.to)), !!c.big, 12);
  }
  for (const c of clubs) {
    const s = squads[c.id];
    const stars = [...W[c.id]].filter(([q]) => meta[q].l >= 60 && (meta[q].b ?? 0) >= 1960 && s.get(q)!.spells.some((x) => x.from && (x.apps ?? 0) >= 80)).sort((x, y) => y[1] - x[1]).map((x) => x[0]);
    for (const q of stars.filter((x) => !k.has(`with:${norm(meta[x].n)}:${c.id}`)).slice(0, c.big ? 5 : 2)) {
      const mine = s.get(q)!.spells.filter((x) => x.from && (x.apps ?? 0) > 10);
      player(`with:${norm(meta[q].n)}:${c.id}`, `Name a player who was at ${c.name} at the same time as ${meta[q].n}`, 'teammate', pick(W[c.id], (p) => mine.some((m) => overlap(s, m.from!, m.to ?? NOW, q)(p))), !!c.big, 12);
    }
  }
  for (const n of nations.filter((x) => x.main)) {
    const s = nSquads[n.id];
    const stars = [...NW[n.id]].filter(([q]) => meta[q].l >= 75 && (meta[q].b ?? 0) >= 1960 && s.get(q)!.apps >= 50 && s.get(q)!.spells.some((x) => x.from)).sort((x, y) => y[1] - x[1]).slice(0, 3);
    for (const [q] of stars) { const m = s.get(q)!.spells.find((x) => x.from)!; player(`with:n:${norm(meta[q].n)}`, `Name a player who was in the ${n.name} team in the same era as ${meta[q].n}`, 'teammate', pick(NW[n.id], (p) => { const o = s.get(p)!; return p !== q && o.spells.some((x) => x.from && Math.min(x.to ?? (x.from >= 2016 ? NOW : x.from + 1), m.to ?? NOW) - Math.max(x.from, m.from!) >= 1); }), true, 12); }
  }
  cap('teammate', 190);

  // ---- tournaments
  const cups: [string, string, string[], boolean][] = [
    ...TOURNAMENTS.map((t): [string, string, string[], boolean] => [t.id, `the ${t.year} World Cup`, k.raw.tournaments[t.id], t.year >= 2006]),
    ...MORE_TOURNAMENTS.map((t): [string, string, string[], boolean] => [norm(t).replace(/ /g, ''), `${/^\d/.test(t) ? 'the ' : ''}${t.replace('FIFA ', '').replace('UEFA ', '')}`, more.tournaments[t], /2026|2016|2012/.test(t)]),
  ];
  for (const [id, label, list, fresh] of cups) {
    // The lists sometimes include the coaching staff, who are a good deal older than anyone on the pitch.
    const year = +/\d{4}/.exec(label)![0], went = new Set(list.filter((q) => meta[q] && (!meta[q].b || year - meta[q].b! <= (meta[q].gk ? 46 : 40))));
    for (const n of nations) {
      const w = pick(NW[n.id], (q) => went.has(q));
      if (!/^wc/.test(id) && w.size >= 18 && w.size <= 27) player(`sq:${id}:${n.id}`, `Name a player from ${the(n.name)}${n.name.endsWith('s') ? '’' : '’s'} ${label.replace(/^the /, '')} squad`, 'squad', w, n.main && fresh, 12);
    }
    for (const c of clubs) player(`at:${id}:${c.id}`, `Name a player who went to ${label} and has played for ${c.name}`, 'tournament', pick(W[c.id], (q) => went.has(q)), !!c.big && fresh, 10);
  }
  cap('squad', 190);
  cap('tournament', 170, (d) => d.id.split(':')[2], 5);

  // ---- letters
  const initials = (q: string) => { const n = meta[q].n; return new Set([norm(n).split(' ').at(-1)![0], ...surnames(n).filter((s) => !/ (jr|junior)$/.test(s)).map((s) => s[0])]); };
  for (const c of clubs) for (const L of 'ABCDFGHKLMPRSTV') player(`letter:${c.id}:${L}`, `Name ${a(c.name)} player, past or present, whose surname starts with ${L}`, 'letter', pick(W[c.id], (q) => initials(q).has(L.toLowerCase())), !!c.big, 12);
  cap('letter', 130, (d) => d.id.split(':')[1], 5);
  for (const n of nations) for (const L of 'ABCDFGHKLMPRSTV') player(`letter:n:${n.id}:${L}`, `Name ${a(n.adj)} international whose surname starts with ${L}`, 'national letter', pick(NW[n.id], (q) => initials(q).has(L.toLowerCase())), n.main, 12);
  cap('national letter', 130, (d) => d.id.split(':')[2], 8);
  const firsts = new Map<string, { shown: Map<string, number>; w: Weights }>();
  for (const [q, m] of Object.entries(meta)) {
    const [first, ...rest] = m.n.split(' ');
    // Korean and Chinese names put the surname first.
    if (NOT_PLAYERS.has(q) || !rest.length || first.length < 4 || /-/.test(first) || /^(Park|Yang|Zhang|Wang|Zhao|Chen|Jung|Jeong|Choi|Hong|Hwang|Yoon)$/.test(first)) continue;
    const f = firsts.get(norm(first)) ?? { shown: new Map(), w: new Map() };
    f.shown.set(first, (f.shown.get(first) ?? 0) + 1); f.w.set(q, fame(q)); firsts.set(norm(first), f);
  }
  for (const [key, f] of firsts) player(`first:${key}`, `Name a footballer whose first name is ${[...f.shown].sort((x, y) => y[1] - x[1])[0][0]}`, 'first name', f.w, false, 18);
  cap('first name', 90);

  const team = (s: string) => { const n = TEAM_FIX[s] ?? k.clubName(s); return TEAM_FIX[n] ?? n; };

  // ---- answers that are clubs or countries
  const rank = (i: number) => 1 / (i + 1) ** 0.85;
  const byLinks = (list: { name: string; links: number }[], add: (n: string, l?: number) => number, name: (s: string) => string) => [...list].sort((x, y) => y.links - x.links).map((t, i): [number, number] => [add(name(t.name), t.links), rank(i)]);
  const SIZE: Record<string, number[]> = { 'Premier League': [20], 'La Liga': [20], 'Serie A': [18, 20], Bundesliga: [18], 'Ligue 1': [18, 20], Eredivisie: [18], 'Primeira Liga': [18] };
  for (const [title, list] of Object.entries(more.seasons)) {
    const m = /^((\d{4})–\d{2,4}) (.+)$/.exec(title);
    if (m) {
      const [, span, y, league] = m, names = new Set(list.map((t) => t.name));
      if (!SIZE[league]?.includes(names.size)) continue;
      // Every Premier League season, every other one elsewhere: neighbours are nearly the same question.
      if (league !== 'Premier League' && +y % 2 === (league === 'Serie A' || league === 'Ligue 1' ? 0 : 1)) continue;
      teams(`season:${norm(league)}:${y}`, `Name a club that played in the ${span} ${league}`, 'season', 'c', league === 'Premier League' || +y >= 2016 && /La Liga|Serie A/.test(league) ? 'classic' : 'deep', byLinks(list, k.club, team));
    } else {
      const full = /World Cup/.test(title) ? [32, 48] : /Euro/.test(title) ? [16, 24] : /Africa/.test(title) ? [24] : [12, 16];
      if (!full.includes(list.length)) continue;
      const label = /World Cup/.test(title) ? `the ${title.replace('FIFA ', '')}` : /^\d/.test(title) ? `the ${title}` : title.replace('UEFA ', '');
      teams(`field:${norm(title)}`, `Name a country that played at ${label}`, 'field', 'n', /World Cup|Euro/.test(title) ? 'classic' : 'deep', byLinks(list, k.nation, (s) => s.replace(/ (men's )?national.*$/, '').replace(/ at the .*$/, '').replace(/^People's Republic of China$/, 'China').replace(/^Türkiye$/, 'Turkey').replace(/^Czechia$/, 'Czech Republic').replace(/^FR Yugoslavia$/, 'Yugoslavia')));
    }
  }
  for (const [id, q, pool, deck, list] of TEAM_LISTS) teams(`set:${id}`, q, 'team', pool, deck, list.split(', ').map((t, i) => [(pool === 'c' ? k.club : k.nation)(t), rank(i)]));
  for (const [boss, list] of Object.entries(MANAGED)) teams(`managed:${norm(boss)}`, `Name a club ${boss} has managed`, 'dugout', 'c', 'classic', list.split(', ').map((c, i) => [k.club(TEAM_FIX[c] ?? c), rank(i)]));

  // ---- careers
  const spells = (list: More['careers'][string]) => {
    const by = new Map<number, number>();
    for (const x of list) {
      if (x.apps === 0 || NOT_FIRST_TEAM.test(x.name) || /national|under-|olympic|youth|women|reserve|futsal|beach|basket/i.test(`${x.type} ${x.name}`) || /\b(B|II|III|U\d\d|Atlètic|Castilla|Primavera|Jong)\b/.test(x.name)) continue;
      const i = k.club(team(x.name), x.links);
      // Clubs with no appearance count still count as an answer, just an unlikely one.
      by.set(i, (by.get(i) ?? 0) + (x.links / 100) ** 1.3 * Math.min(1, 0.05 + (x.apps ?? 5) / 130) ** 0.8);
    }
    return by;
  };
  const career = Object.entries(more.careers).map(([q, list]) => ({ q, w: spells(list) })).filter((c) => meta[c.q] && c.w.size >= 5).sort((x, y) => meta[y.q].l - meta[x.q].l);
  const names = new Map<string, number>();
  for (const c of career) names.set(norm(meta[c.q].n), (names.get(norm(meta[c.q].n)) ?? 0) + 1);
  for (const { q, w } of career.filter((c) => names.get(norm(meta[c.q].n)) === 1).slice(0, 330)) teams(`career:${q}`, `Name a club ${meta[q].n} has played for`, 'career', 'c', meta[q].l >= 65 ? 'classic' : 'deep', [...w]);

  // ---- hand over, dropping anything that is really the same question twice
  const seen: { group: string; key: string; set: Set<string> }[] = [];
  let same = 0;
  for (const d of drafts) {
    const set = new Set(d.w.keys()), key = d.group;
    if (seen.some((s) => s.key === key && Math.min(s.set.size, set.size) / Math.max(s.set.size, set.size) > 0.9 && [...set].filter((q) => s.set.has(q)).length / Math.max(set.size, s.set.size) > 0.9)) { same++; continue; }
    seen.push({ group: d.group, key, set });
    const total = [...d.w.values()].reduce((x, y) => x + y, 0);
    k.add({ id: d.id, q: d.q, deck: d.big && d.stars >= 4 || d.stars >= 9 ? 'classic' : 'deep', pool: 'p', group: d.group, a: [...d.w].sort((x, y) => y[1] - x[1]).map(([q, v]) => [k.player(q), Number((v / total).toPrecision(3))]), ...(d.known >= 25 ? { hot: 1 } : {}), ...(d.known >= 15 ? { blitz: 1 } : {}) });
  }
  console.log('dropped as near-duplicates', same);
  return { W, NW, nSquads, clubs, nations, pick, plays, sum, the, a, ROLES, people, AFRICA, AFR2, went: Object.fromEntries(cups.map(([id, label, list]) => { const y = +/\d{4}/.exec(label)![0]; return [id, { label, set: new Set(list.filter((q) => meta[q] && (!meta[q].b || y - meta[q].b! <= (meta[q].gk ? 46 : 40)))) }]; })) };
}
