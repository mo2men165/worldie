import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { match, prompts, rate, reveal } from '../server/catalog.ts';
import { dailyPrompts, deal, SECOND_WAVE, THIRD_WAVE } from '../server/select.ts';

const P = (id: string) => prompts.get(id)!;
const hit = (id: string, text: string) => { const m = match(P(id), text); return m.kind === 'hit' ? m.name : m.kind === 'spelling' ? `?${m.name}` : `${m.kind}:${(m as any).name ?? ''}`; };
const score = (id: string, text: string) => { const m = match(P(id), text); assert.equal(m.kind, 'hit', `${text} for ${id}`); return rate(P(id), (m as any).id); };

test('people type names in many ways', () => {
  assert.equal(hit('club:ars', 'henry'), 'Thierry Henry');
  assert.equal(hit('club:ars', 'Ozil'), 'Mesut Özil');
  assert.equal(hit('club:ars', 'aubamayang'), '?Pierre-Emerick Aubameyang');
  assert.equal(hit('club:liv', 'van dijk'), 'Virgil van Dijk');
  assert.equal(hit('club:mci', 'KDB'), 'Kevin De Bruyne');
  assert.equal(hit('club:rma', 'vini jr'), 'Vinícius Júnior');
  assert.equal(hit('club:tot', 'son'), 'Son Heung-min');
  assert.equal(hit('set:clwinners', 'man utd'), 'Manchester United');
  assert.equal(hit('set:wchosts', 'usa'), 'United States');
});
test('"Ronaldo" means whichever Ronaldo fits, the likelier one first', () => {
  assert.equal(hit('club:juv', 'ronaldo'), 'Cristiano Ronaldo');
  assert.equal(hit('club:int', 'ronaldo'), 'Ronaldo Nazário');
  assert.equal(hit('club:rma', 'ronaldo'), 'Cristiano Ronaldo');
  assert.equal(hit('club:rma', 'r9'), 'Ronaldo Nazário');
});
test('a real player who does not fit is wrong, not a typo for someone else', () => {
  assert.equal(hit('club:ars', 'Wayne Rooney'), 'wrong:Wayne Rooney');
  assert.equal(hit('club:ars', 'messi'), 'wrong:Lionel Messi');
  assert.equal(hit('club:ars', 'asdfgh'), 'unknown:');
});
test('rarity belongs to the prompt, not the player', () => {
  assert.equal(score('club:rma', 'cristiano ronaldo').tier, 1);
  assert.ok(score('set:capo', 'cristiano ronaldo').tier >= 3, 'Ronaldo is a surprising Serie A top scorer');
  assert.ok(score('set:capo', 'cristiano ronaldo').points > score('set:capo', 'immobile').points);
});
test('sloppy spelling gets a "did you mean"', () => {
  for (const s of ['chech', 'check', 'peter cech', 'pete chech', 'P Cech', 'petr czech']) assert.equal(hit('club:che', s), '?Petr Čech', s);
  for (const s of ['cech', 'Cech', 'petr cech', 'Čech', 'petr čech', 'PETR ČECH']) assert.equal(hit('club:che', s), 'Petr Čech', s);
  for (const s of ['shaban', 'rami shaban', 'ramy shaaban', 'Rami Shabaan']) assert.equal(hit('gk:ars', s), '?Rami Shaaban', s);
  for (const s of ['malmoe', 'mallmo']) assert.equal(hit('career:Q46896', s), '?Malmö FF', s);
  for (const s of ['malmö', 'malmo', 'Malmo FF']) assert.equal(hit('career:Q46896', s), 'Malmö FF', s);
  for (const [s, n] of [['cesc fabregas', 'Cesc Fàbregas'], ['szczesny', 'Wojciech Szczęsny'], ['ozil', 'Mesut Özil']]) assert.equal(hit('club:ars', s), n, 'accents are never asked about');
  for (const [s, n] of [['fabrigas', 'Cesc Fàbregas'], ['alex sanchez', 'Alexis Sánchez'], ['sanches', 'Alexis Sánchez'], ['bergkampf', 'Dennis Bergkamp'], ['oezil', 'Mesut Özil'], ['pier emerick aubameyang', 'Pierre-Emerick Aubameyang'], ['lungberg', 'Freddie Ljungberg'], ['t henry', 'Thierry Henry'], ['viera', 'Patrick Vieira']]) assert.equal(hit('club:ars', s), `?${n}`, s);
});
test('every prompt is playable', () => {
  for (const p of prompts.values()) {
    assert.ok(p.answers.size >= 5, p.id);
    const tiers = [...p.answers.keys()].map((i) => rate(p, i));
    assert.ok(tiers.some((t) => t.tier === 1), `${p.id} has no tap-in`);
    assert.ok(tiers.every((t) => t.points >= 10 && t.points <= 100), p.id);
    assert.ok(reveal(p).common.length === 3, p.id);
  }
});
test('the daily is the same for everyone and changes each day', () => {
  const ids = (d: number) => dailyPrompts(d, 'classic').map((p) => p.id).join();
  assert.equal(ids(20815), ids(20815));
  assert.notEqual(ids(20815), ids(20816));
  dailyPrompts(20815, 'classic').shift();
  assert.equal(dailyPrompts(20815, 'classic').length, 7, 'playing the daily must not use it up');
  assert.equal(new Set(dailyPrompts(20815, 'deep').map((p) => p.id)).size, 7);
  for (const d of ['classic', 'deep'] as const) {
    assert.ok(dailyPrompts(SECOND_WAVE - 1, d).every((p) => p.wave !== 2), 'new prompts must not change a Daily that has been played');
    assert.ok(Array.from({ length: THIRD_WAVE - 20815 }, (_, i) => dailyPrompts(20815 + i, d)).flat().every((p) => p.wave !== 3));
    assert.ok(Array.from({ length: 10 }, (_, i) => dailyPrompts(SECOND_WAVE + i, d)).flat().some((p) => p.wave === 2));
  }
});
test('no question is asked twice, and the kinds are mixed', () => {
  const all = [...prompts.values()];
  assert.equal(new Set(all.map((p) => p.q)).size, all.length);
  assert.ok(all.length >= 3694, `${all.length} prompts`);
  for (const deck of ['classic', 'deep'] as const) assert.ok(new Set(deal(deck, 40).map((p) => p.group)).size >= 12);
});
test('dealing avoids repeats and back-to-back kinds', () => {
  const seen = new Set<string>();
  const got = deal('classic', 60, { seen });
  assert.equal(new Set(got).size, 60);
  got.slice(1).forEach((p, i) => assert.notEqual(p.group, got[i].group));
});

test('an answer is worth the same for ever', () => {
  // One line per answer of every prompt, wave by wave. If this fails, a data or scoring change has moved values players have
  // already seen: undo it. New prompts belong in a new wave, with a new line here.
  const locked: Record<number, string> = { 1: 'fb279275fcee903b', 2: 'a24a126e60c6c2e4', 3: 'acb27d425bc26daa' };
  for (const [wave, want] of Object.entries(locked)) {
    const h = createHash('sha256');
    for (const p of prompts.values()) if ((p.wave ?? 1) === Number(wave)) for (const id of p.answers.keys()) { const r = rate(p, id); h.update(`${p.id}|${id}|${r.points}|${r.tier}\n`); }
    assert.equal(h.digest('hex').slice(0, 16), want, `wave ${wave}`);
  }
});
