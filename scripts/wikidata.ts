/** Small Wikidata client shared by the fetch scripts. */
export type Row = Record<string, string>;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sparql(query: string, tries = 5): Promise<Row[]> {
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

export async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
export const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
export const year = (s?: string) => (s && /^-?\d{4}/.test(s) ? Number(s.slice(0, 4)) : undefined);
export const ALL = 'wdt:P31 wd:Q5; wdt:P21 wd:Q6581097; wikibase:sitelinks ?links';

export async function resolveTitles(titles: string[]) {
  const rows = await sparql(`SELECT ?item ?t WHERE { VALUES ?t { ${titles.map((t) => `${JSON.stringify(t)}@en`).join(' ')} } ?a schema:name ?t; schema:isPartOf <https://en.wikipedia.org/>; schema:about ?item. }`);
  const m = new Map(rows.map((r) => [r.t, r.item]));
  const missing = titles.filter((t) => !m.has(t));
  if (missing.length) console.warn('UNRESOLVED:', missing);
  return m;
}

