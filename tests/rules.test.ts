import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { match, prompts, rate, reveal } from '../server/catalog.ts';
import { dailyPrompts, deal } from '../server/select.ts';

const game = JSON.parse(readFileSync('data/game.json', 'utf8'));
const nameOf = (p: any, id: number): string => game.pools[p.pool][id][0];
const P = (id: string) => prompts.get(id)!;
const hit = (id: string, text: string) => { const m = match(P(id), text); return m.kind === 'hit' ? m.name : m.kind === 'spelling' ? `?${m.name}` : `${m.kind}:${(m as any).name ?? ''}`; };
const score = (id: string, text: string) => { const m = match(P(id), text); assert.equal(m.kind, 'hit', `${text} for ${id}`); return rate(P(id), (m as any).id); };

test('people type names in many ways', () => {
  assert.equal(hit('club:ars', 'henry'), 'Thierry Henry');
  assert.equal(hit('club:ars', 'Ozil'), '?Mesut Özil');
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
  for (const s of ['cech', 'chech', 'check', 'peter cech', 'pete chech', 'P Cech', 'petr czech']) assert.equal(hit('club:che', s), '?Petr Čech', s);
  for (const s of ['Čech', 'petr čech', 'PETR ČECH']) assert.equal(hit('club:che', s), 'Petr Čech', s);
  for (const s of ['shaban', 'rami shaban', 'ramy shaaban', 'Rami Shabaan']) assert.equal(hit('gk:ars', s), '?Rami Shaaban', s);
  for (const s of ['malmo', 'Malmo FF', 'malmoe', 'mallmo']) assert.equal(hit('career:Q46896', s), '?Malmö FF', s);
  assert.equal(hit('career:Q46896', 'malmö'), 'Malmö FF');
  for (const [s, n] of [['cesc fabregas', 'Cesc Fàbregas'], ['fabrigas', 'Cesc Fàbregas'], ['alex sanchez', 'Alexis Sánchez'], ['sanches', 'Alexis Sánchez'], ['bergkampf', 'Dennis Bergkamp'], ['oezil', 'Mesut Özil'], ['pier emerick aubameyang', 'Pierre-Emerick Aubameyang'], ['lungberg', 'Freddie Ljungberg'], ['t henry', 'Thierry Henry'], ['viera', 'Patrick Vieira'], ['szczesny', 'Wojciech Szczęsny']]) assert.equal(hit('club:ars', s), `?${n}`, s);
  // What we suggest has to count once they say yes.
  for (const p of prompts.values()) for (const [id] of p.answers) { const m = match(p, nameOf(p, id)); assert.equal(m.kind, 'hit', `${p.id} ${nameOf(p, id)}`); }
});
test('being lenient never turns a famous name into somebody else', () => {
  const stars = game.pools.p.filter((e: any) => e[2] >= 70 && e[0].includes(' '));
  const bad: string[] = [];
  for (const p of [...prompts.values()].filter((x) => x.pool === 'p').filter((_, i) => i % 23 === 0)) for (const e of stars) { const m = match(p, e[0]); if ((m.kind === 'hit' || m.kind === 'spelling') && m.name !== e[0]) bad.push(`${p.id}: ${e[0]} -> ${m.name}`); }
  assert.deepEqual(bad.slice(0, 8), []);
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
});
test('dealing avoids repeats and back-to-back kinds', () => {
  const seen = new Set<string>();
  const got = deal('classic', 60, { seen });
  assert.equal(new Set(got).size, 60);
  got.slice(1).forEach((p, i) => assert.notEqual(p.group, got[i].group));
});
