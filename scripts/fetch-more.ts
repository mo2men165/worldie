/**
 * Second helping of facts, for the wider question types: data/raw-more.json.
 * Run after data:fetch. Finished steps are kept, so it can be stopped and started again.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { CLUBS, MORE_CLUBS, MORE_NATIONS, MORE_TOURNAMENTS, NATIONS, OTHER_NATIONS, type Club } from './sources.ts';
import { ALL, chunk, pool, resolveTitles, sparql, year, type Row } from './wikidata.ts';

const FILE = 'data/raw-more.json';
const raw = JSON.parse(readFileSync('data/raw.json', 'utf8'));
const more: Record<string, any> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
const step = async (name: string, fn: () => Promise<unknown>) => {
  if (more[name]) return;
  const t = Date.now();
  more[name] = await fn();
  writeFileSync(FILE, JSON.stringify(more));
  console.log(name, Object.keys(more[name]).length, `${Math.round((Date.now() - t) / 1000)}s`);
};
/** Like `step`, but only for the players still missing from it. */
const topUp = async (name: string, ids: string[], size: number, fn: (part: string[], out: Record<string, any>) => Promise<void>) => {
  const out = (more[name] ??= {}), missing = ids.filter((q) => !out[q]);
  if (!missing.length) return;
  await pool(chunk(missing, size), 3, (part) => fn(part, out));
  for (const q of missing) out[q] ??= {};
  writeFileSync(FILE, JSON.stringify(more));
  console.log(name, missing.length);
};
const links: Record<string, number> = (more.links ??= {});
const see = (r: Row) => { links[r.p] = Number(r.links); };
type Team = { id: string; wiki: string; qid?: string };
const teams = (list: Team[], min: number) => async () => {
  const q = await resolveTitles(list.map((t) => t.wiki));
  return Object.fromEntries(await pool(list.filter((t) => t.qid ?? q.get(t.wiki)), 3, async (t) => {
    const rows = await sparql(`SELECT ?p ?links ?s ?e ?m ?g WHERE { ?p p:P54 ?st. ?st ps:P54 wd:${t.qid ?? q.get(t.wiki)}. ?p ${ALL}. FILTER(?links >= ${min}) MINUS { ?st wikibase:rank wikibase:DeprecatedRank } OPTIONAL{?st pq:P580 ?s} OPTIONAL{?st pq:P582 ?e} OPTIONAL{?st pq:P1350 ?m} OPTIONAL{?st pq:P1351 ?g} }`);
    rows.forEach(see);
    return [t.id, rows.map((r) => ({ p: r.p, from: year(r.s), to: year(r.e), apps: r.m ? Number(r.m) : undefined, goals: r.g ? Number(r.g) : undefined }))];
  }));
};
await step('clubs', teams([...CLUBS, ...MORE_CLUBS] as Club[], 3));
await step('nations', teams([...NATIONS, ...MORE_NATIONS], 4));
await step('tournaments', async () => {
  const q = await resolveTitles(MORE_TOURNAMENTS);
  return Object.fromEntries(await pool([...q], 3, async ([t, id]) => {
    const rows = await sparql(`SELECT DISTINCT ?p ?links WHERE { ?p wdt:P1344 wd:${id}; wdt:P106 wd:Q937857; ${ALL}. }`);
    rows.forEach(see);
    return [t, rows.map((r) => r.p)];
  }));
});
const LABEL = (v: string) => `OPTIONAL{?${v} rdfs:label ?${v}l. FILTER(LANG(?${v}l)="en")}`;
await step('seasons', async () => {
  const span = (y: number) => `${y}–${y === 1999 ? '2000' : String(y + 1).slice(2)}`;
  const titles = ['Premier League', 'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1', 'Eredivisie', 'Primeira Liga'].flatMap((l) => Array.from({ length: 27 }, (_, i) => `${span(1999 + i)} ${l}`));
  const cups = [...['1998', '2002', '2006', '2010', '2014', '2018', '2022', '2026'].map((y) => `${y} FIFA World Cup`), ...['1996', '2000', '2004', '2008', '2012', '2016', '2020', '2024'].map((y) => `UEFA Euro ${y}`), ...[2010, 2012, 2013, 2015, 2017, 2019, 2021, 2023, 2025].map((y) => `${y} Africa Cup of Nations`), ...[2004, 2007, 2011, 2015, 2019, 2021, 2024].map((y) => `${y} Copa América`)];
  const out: Record<string, { name: string; links: number }[]> = {};
  for (const part of chunk([...titles, ...cups], 40)) {
    const q = await resolveTitles(part), by = new Map([...q].map(([t, id]) => [id, t]));
    const rows = await sparql(`SELECT ?i ?t ?tl ?links WHERE { VALUES ?i { ${[...q.values()].map((x) => 'wd:' + x).join(' ')} } ?i wdt:P1923 ?t. ?t wikibase:sitelinks ?links. ${LABEL('t')} }`);
    for (const r of rows) (out[by.get(r.i)!] ??= []).push({ name: r.tl, links: Number(r.links) });
  }
  return out;
});
await step('careers', async () => {
  const done = new Set(Object.values(raw.careers).map((c: any) => c.q));
  const stints = new Map<string, number>();
  for (const l of Object.values(more.clubs) as any[]) for (const s of l) if (s.apps) stints.set(s.p, (stints.get(s.p) ?? 0) + 1);
  const pick = Object.entries(links).filter(([q, l]) => l >= 45 && !done.has(q) && (stints.get(q) ?? 0) >= 2 && (raw.meta[q]?.b ?? 0) >= 1960).sort((a, b) => b[1] - a[1]).slice(0, 750).map(([q]) => q);
  const out: Record<string, unknown[]> = {};
  await pool(chunk(pick, 12), 3, async (part) => {
    const rows = await sparql(`SELECT ?p ?c ?cl ?k ?s ?e ?m (SAMPLE(?ty) AS ?type) WHERE { VALUES ?p { ${part.map((q) => 'wd:' + q).join(' ')} } ?p p:P54 ?st. ?st ps:P54 ?c. ?c wikibase:sitelinks ?k. ${LABEL('c')} OPTIONAL{?c wdt:P31 ?t. ?t rdfs:label ?ty. FILTER(LANG(?ty)="en")} OPTIONAL{?st pq:P580 ?s} OPTIONAL{?st pq:P582 ?e} OPTIONAL{?st pq:P1350 ?m} } GROUP BY ?p ?c ?cl ?k ?s ?e ?m`);
    for (const r of rows) if (r.cl) (out[r.p] ??= []).push({ q: r.c, name: r.cl, links: Number(r.k), from: year(r.s), to: year(r.e), apps: r.m ? Number(r.m) : undefined, type: r.type ?? '' });
  });
  return out;
});
await step('cities', async () => {
  const cities = { London: 'Q84', Paris: 'Q90', 'Buenos Aires': 'Q1486', 'São Paulo': 'Q174', 'Rio de Janeiro': 'Q8678', Madrid: 'Q2807', Barcelona: 'Q1492', Lisbon: 'Q597', Amsterdam: 'Q727', Rotterdam: 'Q34370', Berlin: 'Q64', Milan: 'Q490', Rome: 'Q220', Naples: 'Q2634', Manchester: 'Q18125', Liverpool: 'Q24826', Glasgow: 'Q4093', Dublin: 'Q1761', Birmingham: 'Q2256', Cairo: 'Q85', Abidjan: 'Q1515', Dakar: 'Q3718', Lagos: 'Q8673', Brussels: 'Q240', Antwerp: 'Q12892', Zagreb: 'Q1435', Belgrade: 'Q3711', Istanbul: 'Q406', Montevideo: 'Q1335', Marseille: 'Q23482', Lyon: 'Q456', Munich: 'Q1726', Rosario: 'Q52535', Bilbao: 'Q8692', Seville: 'Q8717', Turin: 'Q495', Copenhagen: 'Q1748', Stockholm: 'Q1754', Sarajevo: 'Q11194', Accra: 'Q3761' };
  return Object.fromEntries(await pool(Object.entries(cities), 3, async ([name, q]) => {
    const rows = await sparql(`SELECT DISTINCT ?p ?links WHERE { ?pl wdt:P131* wd:${q}. ?p wdt:P19 ?pl; wdt:P106 wd:Q937857; ${ALL}. FILTER(?links >= 15) }`);
    rows.forEach(see);
    return [name, rows.map((r) => r.p)];
  }));
});
{
  const list = Object.entries(OTHER_NATIONS).filter(([id]) => !more.others?.[id]).map(([id, wiki]) => ({ id, wiki }));
  if (list.length) { more.others = { ...more.others, ...(await teams(list, 4)()) }; console.log('others', list.length); }
}
{ const late = MORE_CLUBS.filter((c) => c.qid && !more.clubs[c.id]); if (late.length) { delete more.late; await step('late', teams(late, 3)); Object.assign(more.clubs, more.late); } }
// Position, birthplace and names for anyone who might be an answer.
const ids = [...new Set([...Object.keys(raw.meta), ...Object.keys(links)])];
await topUp('people', ids, 500, async (part, out) => {
  const v = `VALUES ?p { ${part.map((q) => 'wd:' + q).join(' ')} }`;
  for (const r of await sparql(`SELECT ?p ?x WHERE { ${v} ?p wdt:P413 ?y. ?y rdfs:label ?x. FILTER(LANG(?x)="en") }`)) (out[r.p] ??= {}).pos = [out[r.p]?.pos, r.x].filter(Boolean).join('|');
  for (const r of await sparql(`SELECT ?p (SAMPLE(?n) AS ?c) WHERE { ${v} ?p wdt:P19/wdt:P17 ?k. ?k rdfs:label ?n. FILTER(LANG(?n)="en") } GROUP BY ?p`)) (out[r.p] ??= {}).born = r.c;
});
await topUp('meta', ids.filter((q) => !raw.meta[q]), 400, async (part, out) => {
  const v = `VALUES ?p { ${part.map((q) => 'wd:' + q).join(' ')} }`;
  const base = await sparql(`SELECT ?p (SAMPLE(?l0) AS ?l) (SAMPLE(?t0) AS ?t) (SAMPLE(?b0) AS ?b) (MAX(?g0) AS ?g) WHERE { ${v} OPTIONAL{?p rdfs:label ?l0. FILTER(LANG(?l0) IN ("en","mul"))} OPTIONAL{?a schema:about ?p; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?t0} OPTIONAL{?p wdt:P569 ?b0} BIND(EXISTS{?p wdt:P413 wd:Q201330} AS ?g0) } GROUP BY ?p`);
  const alt = await sparql(`SELECT ?p ?x WHERE { ${v} ?p skos:altLabel ?x. FILTER(LANG(?x) IN ("en","mul")) }`);
  for (const r of base) { const n = (r.t ?? r.l)?.replace(/ \(.*\)$/, ''); if (n) out[r.p] = { n, a: r.l && r.l !== n ? [r.l] : [], l: links[r.p], b: year(r.b), ...(r.g === 'true' ? { gk: 1 as const } : {}) }; }
  for (const r of alt) if (out[r.p]?.a && r.x.length < 40 && !out[r.p].a.includes(r.x)) out[r.p].a.push(r.x);
});
