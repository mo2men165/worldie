const SPECIAL: Record<string, string> = { ø: 'o', ß: 'ss', ł: 'l', đ: 'd', ð: 'd', þ: 'th', æ: 'ae', œ: 'oe', ı: 'i', ə: 'e' };

export const norm = (s: string) =>
  s.toLowerCase().replace(/[øßłđðþæœıə]/g, (c) => SPECIAL[c]).normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/['’`´ʻ.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const PARTICLES = new Set(['van', 'von', 'de', 'di', 'da', 'dos', 'del', 'der', 'den', 'el', 'al', 'la', 'le', 'ter', 'ten', 'mc', 'st', 'ben', 'bin', 'do', 'du', 'san']);
const SUFFIX = new Set(['jr', 'junior', 'sr', 'filho', 'neto', 'ii', 'iii']);

/** Surname forms people actually type: "dijk", "van dijk", "vinicius" for "Vinícius Júnior". */
export function surnames(full: string): string[] {
  const t = norm(full).split(' ');
  if (t.length < 2) return [];
  const out = new Set<string>();
  let end = t.length;
  if (SUFFIX.has(t[end - 1])) { out.add(t.slice(0, end - 1).join(' ')); end--; }
  if (end < 2) return [...out];
  if (t[end - 1].length > 1) out.add(t[end - 1]);
  let i = end - 1;
  while (i > 1 && PARTICLES.has(t[i - 1])) i--;
  if (i < end - 1) { out.add(t.slice(i, end).join(' ')); out.add(t.slice(i, end).join('')); }
  else if (end > 2) out.add(t.slice(end - 2, end).join(' '));
  return [...out];
}

/** Damerau–Levenshtein with an early exit once `max` is exceeded. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2: number[] = [];
  let p1 = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(p1[j] + 1, cur[j - 1] + 1, p1[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], p2[j - 2] + 1);
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    p2 = p1; p1 = cur;
  }
  return p1[b.length];
}
export const tolerance = (len: number) => (len < 5 ? 0 : len < 9 ? 1 : len < 14 ? 2 : 3);
