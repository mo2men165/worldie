import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { prompts } from '../server/catalog.ts';
import { Hub } from '../server/hub.ts';
import { Room } from '../server/room.ts';
import { Solo } from '../server/solo.ts';
import { Store } from '../server/store.ts';
import { match } from '../server/catalog.ts';
import { DEFAULT_KIT, EMPTY_STATS, type Profile } from '../shared/types.ts';
import { readFileSync } from 'node:fs';

const game = JSON.parse(readFileSync('data/game.json', 'utf8'));
const answer = (id: string, i: number) => { const p = game.prompts.find((x: any) => x.id === id); return game.pools[p.pool][p.a[i][0]][0] as string; };
const who = (id: string): Profile => ({ id, nick: id, kit: DEFAULT_KIT, stats: { ...EMPTY_STATS } });
const store = new Store();
function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  let r = new Room('TEST', store);
  r.join(who('a'), 'a1'); r.join(who('b'), 'b1');
  return {
    get r() { return r; },
    /** Moves time on, through every deadline, reloading the room from plain data as another server would. */
    wait(ms: number) {
      const end = Date.now() + ms;
      while (r.nextAt !== null && r.nextAt <= end) { t.mock.timers.setTime(Math.max(Date.now(), r.nextAt)); r = new Room('TEST', store, JSON.parse(JSON.stringify(r.s))); r.tick(); }
      t.mock.timers.setTime(end);
    },
  };
}

test('answers stay secret until the reveal, and matching answers score in full', (t) => {
  const g = setup(t);
  g.r.start('a');
  const id = g.r.view().prompt!.id;
  g.r.answer('a', answer(id, 0));
  assert.equal(g.r.view().players[0].locked, true);
  assert.equal(g.r.view().players[0].result, undefined);
  assert.equal(g.r.notes.at(-1)!.to, 'a', 'only the player hears their verdict');
  g.r.answer('b', answer(id, 0));
  g.wait(701);
  const v = g.r.view();
  assert.equal(v.phase, 'reveal');
  assert.ok(v.players.every((p) => p.result?.ok && p.result.points === 10));
});
test('a dropped player keeps their seat, captaincy and clock if they come back', (t) => {
  const g = setup(t);
  g.r.start('a');
  g.r.answer('b', answer(g.r.view().prompt!.id, 1));
  g.r.leave('a', 'a1', false);
  g.wait(3000);
  g.r.join(who('a'), 'a2');
  g.r.leave('a', 'a1', false);
  assert.equal(g.r.view().players[0].online, true, 'the old connection closing late changes nothing');
  g.wait(7000);
  assert.equal(g.r.view().phase, 'answer');
  assert.equal(g.r.view().host, 'a');
  g.wait(17_000);
  assert.equal(g.r.view().phase, 'reveal');
});
test('a player who never comes back does not hold the room up', (t) => {
  const g = setup(t);
  g.r.start('a');
  g.r.answer('b', answer(g.r.view().prompt!.id, 1));
  g.r.leave('a', 'a1', false);
  g.wait(9000);
  assert.equal(g.r.view().phase, 'reveal');
  assert.equal(g.r.view().host, 'b');
});
test('a player whose server died without a word is noticed', (t) => {
  const g = setup(t);
  g.wait(40_000); g.r.ping(who('b'), 'b1'); g.wait(10_000);
  g.r.tick();
  assert.deepEqual(g.r.view().players.map((p) => p.online), [false, true]);
});
test('hot ball: a used name is refused, the ball moves on, and the fuse costs a life', (t) => {
  const g = setup(t);
  g.r.configure('a', { mode: 'hotball', lives: 1 });
  g.r.start('a');
  const first = g.r.view().holder!, id = g.r.view().prompt!.id, other = first === 'a' ? 'b' : 'a';
  g.r.answer(other, answer(id, 0));
  assert.equal(g.r.notes.length, 0, 'only the holder can answer');
  g.r.answer(first, answer(id, 0));
  assert.equal(g.r.view().holder, other);
  g.r.answer(other, answer(id, 0));
  assert.equal((g.r.notes.at(-1)!.e as any).verdict.reason, 'used');
  g.wait(36_000);
  assert.equal(g.r.view().phase, 'over');
  assert.equal(g.r.view().winner, first);
});
test('two servers changing one room at once both get through', async () => {
  const seen: number[] = [];
  const [h1, h2] = [1, 2].map(() => new Hub(store, { state: (_c, v) => seen.push(v.players.length), event: () => {} }));
  (h2 as any).memory = (h1 as any).memory;
  await h1.create('DUOS');
  await Promise.all('abcdefgh'.split('').map((p, i) => (i % 2 ? h1 : h2).act('DUOS', (r) => r.join(who(p), p))));
  assert.equal(await h1.act('DUOS', (r) => r.view().players.length), 8);
  assert.equal(await h1.act('NOPE', () => 1), undefined);
});
test('a solo run survives moving to another server', () => {
  const s = new Solo('endless', 'classic', who('y'), store, new Set());
  const q = s.next().prompt!.id;
  s.answer('qqqqzzz');
  const moved = Solo.load(JSON.parse(JSON.stringify(s.dump())), who('y'), store);
  assert.equal(moved.view().prompt!.id, q);
  assert.equal((moved.answer(answer(q, 0)) as any).verdict.points, 10);
});
test('wrong answers cost only time', (t) => {
  const s = new Solo('endless', 'classic', who('z'), store, new Set());
  const id = s.next().prompt!.id;
  for (let i = 0; i < 9; i++) assert.equal((s.answer('qqqqzzz') as any).verdict.final, false);
  const g = s.answer(answer(id, 0)) as any;
  assert.ok(g.verdict.points === 10 && g.view.lives === 3);
  assert.deepEqual(s.answer(null, 0), g, 'a reply lost on the way is given again, not lost');
  assert.equal(s.next().index, 1);
  assert.equal((s.answer(null, 0) as any).verdict, undefined, 'a late message about an old prompt does nothing');
  assert.equal((s.answer(null, 1) as any).view.lives, 2);
  const r = setup(t).r;
  r.start('a');
  for (let i = 0; i < 5; i++) r.answer('a', 'qqqqzzz');
  assert.equal(r.view().players[0].locked, false);
  r.answer('a', null);
  assert.equal(r.view().players[0].locked, true);
});
// Namesakes may resolve to the likelier one, but it must always score.
test('every answer scores when typed exactly as shown', () => {
  const bad: string[] = [];
  for (const p of game.prompts) for (const [i] of p.a.slice(0, 60)) { const n = game.pools[p.pool][i][0], m = match(prompts.get(p.id)!, n); if (m.kind !== 'hit') bad.push(`${p.id}: ${n} -> ${JSON.stringify(m)}`); }
  assert.deepEqual(bad.slice(0, 5), []);
});
