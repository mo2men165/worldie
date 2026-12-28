import assert from 'node:assert/strict';
import { test } from 'node:test';
import { match, noPicks, prompts, rate, reveal } from '../server/catalog.ts';
import { dailyPrompts, deal } from '../server/select.ts';

const P = (id: string) => prompts.get(id)!;
const hit = (id: string, text: string) => { const m = match(P(id), text); return m.kind === 'hit' ? m.name : `${m.kind}:${(m as any).name ?? ''}`; };
const score = (id: string, text: string) => { const m = match(P(id), text); assert.equal(m.kind, 'hit', `${text} for ${id}`); return rate(P(id), (m as any).id, noPicks()); };

test('people type names in many ways', () => {
  assert.equal(hit('club:ars', 'henry'), 'Thierry Henry');
  assert.equal(hit('club:ars', 'Ozil'), 'Mesut Özil');
  assert.equal(hit('club:ars', 'aubamayang'), 'Pierre-Emerick Aubameyang');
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
test('real picks make an answer less rare over time', () => {
  const p = P('set:capo'), m = match(p, 'hubner') as any;
  const before = rate(p, m.id, noPicks());
  const after = rate(p, m.id, { plays: 40, by: new Map([[m.id, 40]]) });
  assert.ok(after.points < before.points && after.tier < before.tier);
});
test('every prompt is playable', () => {
  for (const p of prompts.values()) {
    assert.ok(p.answers.size >= 5, p.id);
    const tiers = [...p.answers.keys()].map((i) => rate(p, i, noPicks()));
    assert.ok(tiers.some((t) => t.tier === 1), `${p.id} has no tap-in`);
    assert.ok(tiers.every((t) => t.points >= 10 && t.points <= 100), p.id);
    assert.ok(reveal(p, noPicks()).common.length === 3, p.id);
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
