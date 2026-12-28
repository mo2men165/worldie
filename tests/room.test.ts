import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prompts } from '../server/catalog.ts';
import { Room } from '../server/room.ts';
import { Solo } from '../server/solo.ts';
import { Store } from '../server/store.ts';
import { match } from '../server/catalog.ts';
import { DEFAULT_KIT, EMPTY_STATS, type Profile, type RoomEvent, type RoomView } from '../shared/types.ts';
import { readFileSync } from 'node:fs';

const game = JSON.parse(readFileSync('data/game.json', 'utf8'));
const answer = (id: string, i: number) => { const p = game.prompts.find((x: any) => x.id === id); return game.pools[p.pool][p.a[i][0]][0] as string; };
const who = (id: string): Profile => ({ id, nick: id, kit: DEFAULT_KIT, stats: { ...EMPTY_STATS } });
function setup() {
  const states: RoomView[] = [], events: RoomEvent[] = [];
  const r = new Room('TEST', new Store(), { state: (v) => states.push(v), event: (e) => events.push(e) });
  r.join(who('a')); r.join(who('b'));
  return { r, states, events };
}

test('answers stay secret until the reveal, and matching answers are marked', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { r } = setup();
  r.start('a');
  const id = r.view().prompt!.id;
  r.answer('a', answer(id, 0));
  assert.equal(r.view().players[0].locked, true);
  assert.equal(r.view().players[0].result, undefined);
  r.answer('b', answer(id, 0));
  t.mock.timers.tick(701);
  const v = r.view();
  assert.equal(v.phase, 'reveal');
  assert.ok(v.players.every((p) => p.result?.ok && p.result.marked && p.result.points === 5));
  r.stop();
});
test('a dropped player keeps their seat, captaincy and clock if they come back', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { r } = setup();
  r.start('a');
  r.answer('b', answer(r.view().prompt!.id, 1));
  r.leave('a', false);
  t.mock.timers.tick(3000);
  r.join(who('a'));
  t.mock.timers.tick(7000);
  assert.equal(r.view().phase, 'answer');
  assert.equal(r.view().host, 'a');
  t.mock.timers.tick(17_000);
  assert.equal(r.view().phase, 'reveal');
  r.stop();
});
test('hot ball: a used name is refused, the ball moves on, and the fuse costs a life', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { r, events } = setup();
  r.configure('a', { mode: 'hotball', lives: 1 });
  r.start('a');
  const first = r.view().holder!, id = r.view().prompt!.id, other = first === 'a' ? 'b' : 'a';
  r.answer(other, answer(id, 0));
  assert.equal(events.length, 0, 'only the holder can answer');
  r.answer(first, answer(id, 0));
  assert.equal(r.view().holder, other);
  r.answer(other, answer(id, 0));
  assert.equal((events.at(-1) as any).verdict.reason, 'used');
  t.mock.timers.tick(31_000);
  t.mock.timers.tick(5000);
  assert.equal(r.view().phase, 'over');
  assert.equal(r.view().winner, first);
});
test('solo: a rebound is worth 60%, and two misses end the prompt', () => {
  const s = new Solo('endless', 'classic', who('z'), new Store(), new Set());
  const id = s.next().prompt!.id;
  assert.equal((s.answer('qqqqzzz') as any).verdict.final, false);
  const g = (s.answer(answer(id, 0)) as any).verdict;
  assert.ok(g.ok && g.rebound && g.points === 6, JSON.stringify(g));
  s.next();
  s.answer('qqqqzzz');
  assert.equal((s.answer('qqqqzzz') as any).view.lives, 2);
});
// Namesakes may resolve to the likelier one, but it must always score.
test('every answer scores when typed exactly as shown', () => {
  const bad: string[] = [];
  for (const p of game.prompts) for (const [i] of p.a.slice(0, 60)) { const n = game.pools[p.pool][i][0], m = match(prompts.get(p.id)!, n); if (m.kind !== 'hit') bad.push(`${p.id}: ${n} -> ${JSON.stringify(m)}`); }
  assert.deepEqual(bad.slice(0, 5), []);
});
