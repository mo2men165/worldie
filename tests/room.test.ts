import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Hub } from '../server/hub.ts';
import { Room } from '../server/room.ts';
import { Solo } from '../server/solo.ts';
import { Store } from '../server/store.ts';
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
test('the next prompt waits until everyone has watched the replays', (t) => {
  const g = setup(t);
  g.r.start('a');
  const p = game.prompts.find((x: any) => x.id === g.r.view().prompt!.id);
  g.r.answer('a', answer(p.id, p.a.length - 1)); g.r.answer('b', answer(p.id, p.a.length - 2));
  g.wait(701);
  g.wait(20_000);
  assert.equal(g.r.view().phase, 'reveal', 'two slow goals are not cut off');
  g.r.watched('a', 1);
  g.wait(100);
  assert.equal(g.r.view().phase, 'reveal');
  g.r.watched('b', 1);
  g.wait(1);
  assert.equal(g.r.view().round, 2);
  g.r.watched('a', 1);
  assert.equal(g.r.view().phase, 'answer', 'a late message changes nothing');
});
test('a player who drops out or never reports does not hold up the next prompt', (t) => {
  const g = setup(t);
  g.r.start('a'); g.r.answer('a', null); g.r.answer('b', null); g.wait(701);
  g.r.watched('a', 1); g.r.leave('b', 'b1', false); g.wait(1);
  assert.equal(g.r.view().round, 2);
  g.r.join(who('b'), 'b2'); g.r.answer('a', null); g.r.answer('b', null); g.wait(701);
  g.r.watched('a', 2); g.wait(25_000);
  assert.equal(g.r.view().round, 3);
});
test('players who keep giving the same answer are called out at full time', (t) => {
  const g = setup(t);
  g.r.configure('a', { rounds: 3 });
  g.r.start('a');
  for (let i = 1; i <= 3; i++) {
    const id = g.r.view().prompt!.id;
    g.r.answer('a', answer(id, 0)); g.r.answer('b', answer(id, i === 3 ? 1 : 0));
    g.wait(701); g.r.watched('a', i); g.r.watched('b', i); g.wait(1);
  }
  assert.equal(g.r.view().phase, 'over');
  assert.deepEqual(g.r.view().twins, { ids: ['a', 'b'], n: 2 });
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
test('a streak in Blitz does not change what an answer is worth', () => {
  const s = new Solo('blitz', 'classic', who('q'), store, new Set());
  const id = s.next().prompt!.id, fifth = answer(id, 5);
  const fresh = Object.assign(Solo.load(s.dump(), who('q2'), store));
  const first = (fresh.answer(fifth) as any).verdict.points;
  for (let i = 0; i < 5; i++) s.answer(answer(id, i));
  assert.equal((s.answer(fifth) as any).verdict.points, first);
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
