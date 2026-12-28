const SPECIAL: Record<string, string> = { ø: 'o', ß: 'ss', ł: 'l', đ: 'd', ð: 'd', þ: 'th', æ: 'ae', œ: 'oe', ı: 'i', ə: 'e' };

export const norm = (s: string) =>
  s.toLowerCase().replace(/[øßłđðþæœıə]/g, (c) => SPECIAL[c]).normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/['’`´ʻ.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Like `norm`, but accents stay, to tell "Čech" from "cech". */
const accented = (s: string) => s.toLowerCase().normalize('NFC').replace(/['’`´ʻ.]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim().split(' ');
export const missesAccent = (typed: string, name: string) => {
  const real = accented(name);
  return accented(typed).some((w) => { const same = real.filter((r) => norm(r) === norm(w)); return same.length > 0 && !same.includes(w); });
};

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
export const tolerance = (len: number) => (len < 4 ? 0 : len < 7 ? 1 : len < 11 ? 2 : 3);

/** Roughly how a normalised name sounds, so "chech", "check" and "cech" are the same, as are "mueller" and "muller". */
export const sound = (s: string) =>
  s.replace(/ /g, '').replace(/tsch|tch|sch|sh/g, 's').replace(/ph/g, 'f').replace(/ch|ck|kh|qu|q|c/g, 'k').replace(/gh/g, 'g').replace(/dj/g, 'j').replace(/x/g, 'ks').replace(/z/g, 's')
    .replace(/[yj]/g, 'i').replace(/w/g, 'v').replace(/ou|oo/g, 'u').replace(/ee|ie/g, 'i').replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u').replace(/(?!^)h/g, '').replace(/(.)\1+/g, '$1');

/** Words that say little about which club is meant. */
const FILLER = new Set('fc cf ff sc ac as afc ssc bk if ifk sk fk cp cd ud sd rc ca cr sv ssv tsv vfl vfb club de la the of and calcio football futebol futbol clube team'.split(' '));
const VAGUE = new Set('united city real sporting athletic atletico athletico al old rovers town new north south west east san santa red star boys park inter county wanderers albion dynamo sparta olympic racing first'.split(' '));

/** Words shared by a club name and what was typed, as long as at least one of them pins it down: "malmo" for "Malmö FF". */
export const clubWords = (s: string) => s.split(' ').filter((w) => !FILLER.has(w));
export const pinsDown = (words: string[]) => words.some((w) => w.length > 2 && !VAGUE.has(w));
