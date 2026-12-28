import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { match, prompts } from '../server/catalog.ts';

const game = JSON.parse(readFileSync('data/game.json', 'utf8'));
test('being lenient never turns a famous name into somebody else', () => {
  const stars = game.pools.p.filter((e: any) => e[2] >= 70 && e[0].includes(' '));
  const bad: string[] = [];
  for (const p of [...prompts.values()].filter((x) => x.pool === 'p').filter((_, i) => i % 61 === 0)) for (const e of stars) { const m = match(p, e[0]); if ((m.kind === 'hit' || m.kind === 'spelling') && m.name !== e[0]) bad.push(`${p.id}: ${e[0]} -> ${m.name}`); }
  assert.deepEqual(bad.slice(0, 8), []);
});
