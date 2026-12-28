import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { match, prompts } from '../server/catalog.ts';

const game = JSON.parse(readFileSync('data/game.json', 'utf8'));
const nameOf = (p: any, id: number): string => game.pools[p.pool][id][0];
test('every name we show counts when it is typed', () => {
  // What we suggest has to count once they say yes.
  for (const p of prompts.values()) for (const [id] of p.answers) { const m = match(p, nameOf(p, id)); assert.equal(m.kind, 'hit', `${p.id} ${nameOf(p, id)}`); }
});
