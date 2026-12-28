/**
 * Pulls the raw football facts from Wikidata into data/raw.json.
 * Run with: npm run data:fetch   (then npm run data:build)
 * Add -- --patch to only fetch clubs and nations that are missing or empty.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { CLUBS, NATIONS, TOURNAMENTS, AWARDS, JOURNEYMEN } from './sources.ts';

type Row = Record<string, string>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sparql(query: string, tries = 5): Promise<Row[]> {
  for (let i = 0; ; i++) {
    const res = await fetch('https://query.wikidata.org/sparql', {
      method: 'POST',
      headers: { 'User-Agent': 'football-trivia-data-builder/1.0', Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query }),
    });
    if (res.ok) {
      const j = (await res.json()) as any;
      return j.results.bindings.map((b: any) => Object.fromEntries(Object.entries(b).map(([k, v]: any) => [k, v.value.replace('http://www.wikidata.org/entity/', '')])));
    }
    if (i >= tries) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
    await sleep(Number(res.headers.get('retry-after') ?? 0) * 1000 || 2000 * (i + 1));
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const year = (s?: string) => (s && /^-?\d{4}/.test(s) ? Number(s.slice(0, 4)) : undefined);
const ALL = 'wdt:P31 wd:Q5; wdt:P21 wd:Q6581097; wikibase:sitelinks ?links';

async function resolveTitles(titles: string[]) {
  const rows = await sparql(`SELECT ?item ?t WHERE { VALUES ?t { ${titles.map((t) => `${JSON.stringify(t)}@en`).join(' ')} } ?a schema:name ?t; schema:isPartOf <https://en.wikipedia.org/>; schema:about ?item. }`);
  const m = new Map(rows.map((r) => [r.t, r.item]));
  const missing = titles.filter((t) => !m.has(t));
  if (missing.length) console.warn('UNRESOLVED:', missing);
  return m;
}

const old = process.argv.includes('--patch') && existsSync('data/raw.json') ? JSON.parse(readFileSync('data/raw.json', 'utf8')) : null;
const todo = (kind: 'clubs' | 'nations', id: string) => !old || !old[kind][id]?.length;

const players = new Map<string, { links: number }>();
const see = (r: Row) => { if (!players.has(r.p)) players.set(r.p, { links: Number(r.links) }); };

type Spell = { p: string; from?: number; to?: number; apps?: number };
const membership = async (qid: string, minLinks: number): Promise<Spell[]> => {
  const rows = await sparql(`SELECT ?p ?links ?s ?e ?m WHERE { ?p p:P54 ?st. ?st ps:P54 wd:${qid}. ?p ${ALL}. FILTER(?links >= ${minLinks}) MINUS { ?st wikibase:rank wikibase:DeprecatedRank } OPTIONAL{?st pq:P580 ?s} OPTIONAL{?st pq:P582 ?e} OPTIONAL{?st pq:P1350 ?m} }`);
  rows.forEach(see);
  return rows.map((r) => ({ p: r.p, from: year(r.s), to: year(r.e), apps: r.m ? Number(r.m) : undefined }));
};

const clubQ = await resolveTitles(CLUBS.map((c) => c.wiki));
const natQ = await resolveTitles(NATIONS.map((n) => n.wiki));
const awQ = await resolveTitles(AWARDS.map((a) => a.wiki));
const toQ = await resolveTitles(TOURNAMENTS.map((a) => a.wiki));

const clubs = Object.fromEntries(await pool(CLUBS.filter((c) => todo('clubs', c.id) && (c.qid ?? clubQ.get(c.wiki))), 3, async (c) => [c.id, await membership(c.qid ?? clubQ.get(c.wiki)!, 3)] as const));
const nations = Object.fromEntries(await pool((NATIONS as { id: string; wiki: string; qid?: string }[]).filter((c) => todo('nations', c.id) && (c.qid ?? natQ.get(c.wiki))), 3, async (c) => [c.id, await membership(c.qid ?? natQ.get(c.wiki)!, 4)] as const));
const awards = Object.fromEntries(await pool(AWARDS.filter((a) => !old && awQ.has(a.wiki)), 3, async (a) => {
  const rows = await sparql(`SELECT DISTINCT ?p ?links WHERE { ?p wdt:P166 wd:${awQ.get(a.wiki)}; ${ALL}. }`);
  rows.forEach(see);
  return [a.id, rows.map((r) => r.p)] as const;
}));
const tournaments = Object.fromEntries(await pool(TOURNAMENTS.filter((a) => !old && toQ.has(a.wiki)), 3, async (a) => {
  const rows = await sparql(`SELECT DISTINCT ?p ?links WHERE { ?p wdt:P1344 wd:${toQ.get(a.wiki)}; wdt:P106 wd:Q937857; ${ALL}. }`);
  rows.forEach(see);
  return [a.id, rows.map((r) => r.p)] as const;
}));

// Whole careers for the "name a club X played for" prompts.
const jq = old ? new Map<string, string>() : await resolveTitles(JOURNEYMEN);
const careers: Record<string, { q: string; clubs: { q: string; name: string; links: number; from?: number; to?: number; apps?: number; type: string }[] }> = {};
for (const part of chunk([...jq], 12)) {
  const rows = await sparql(`SELECT ?p ?c ?cLabel ?cl ?s ?e ?m (SAMPLE(?ty) AS ?type) WHERE { VALUES ?p { ${part.map(([, q]) => 'wd:' + q).join(' ')} } ?p p:P54 ?st. ?st ps:P54 ?c. ?c wikibase:sitelinks ?cl. OPTIONAL{?c wdt:P31 ?t. ?t rdfs:label ?ty. FILTER(LANG(?ty)="en")} OPTIONAL{?st pq:P580 ?s} OPTIONAL{?st pq:P582 ?e} OPTIONAL{?st pq:P1350 ?m} SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". } } GROUP BY ?p ?c ?cLabel ?cl ?s ?e ?m`);
  for (const [title, q] of part) careers[title] = { q, clubs: rows.filter((r) => r.p === q).map((r) => ({ q: r.c, name: r.cLabel, links: Number(r.cl), from: year(r.s), to: year(r.e), apps: r.m ? Number(r.m) : undefined, type: r.type ?? '' })) };
}

const ids = [...players.keys()].filter((q) => !old?.meta[q]);
console.log('players', ids.length);
const meta: Record<string, { n: string; a: string[]; l: number; b?: number; gk?: 1 }> = {};
await pool(chunk(ids, 400), 3, async (part) => {
  const v = part.map((q) => 'wd:' + q).join(' ');
  const base = await sparql(`SELECT ?p (SAMPLE(?l0) AS ?l) (SAMPLE(?t0) AS ?t) (SAMPLE(?b0) AS ?b) (MAX(?g0) AS ?g) WHERE { VALUES ?p { ${v} } OPTIONAL{?p rdfs:label ?l0. FILTER(LANG(?l0) IN ("en","mul"))} OPTIONAL{?a schema:about ?p; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?t0} OPTIONAL{?p wdt:P569 ?b0} BIND(EXISTS{?p wdt:P413 wd:Q201330} AS ?g0) } GROUP BY ?p`);
  const alt = await sparql(`SELECT ?p ?x WHERE { VALUES ?p { ${v} } ?p skos:altLabel ?x. FILTER(LANG(?x) IN ("en","mul")) }`);
  for (const r of base) {
    const n = (r.t ?? r.l)?.replace(/ \(.*\)$/, '');
    if (n) meta[r.p] = { n, a: r.l && r.l !== n ? [r.l] : [], l: players.get(r.p)!.links, b: year(r.b), ...(r.g === 'true' ? { gk: 1 as const } : {}) };
  }
  for (const r of alt) if (meta[r.p] && r.x.length < 40 && !meta[r.p].a.includes(r.x)) meta[r.p].a.push(r.x);
});

const merge = (k: string, v: object) => ({ ...old?.[k], ...v });
writeFileSync('data/raw.json', JSON.stringify({ fetchedAt: new Date().toISOString().slice(0, 10), meta: merge('meta', meta), clubs: merge('clubs', clubs), nations: merge('nations', nations), awards: merge('awards', awards), tournaments: merge('tournaments', tournaments), careers: merge('careers', careers) }));
for (const [k, v] of Object.entries({ ...clubs, ...nations, ...awards, ...tournaments })) process.stdout.write(`${k}:${v.length} `);
console.log();
