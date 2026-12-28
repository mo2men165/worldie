import type { Tier } from './types.ts';

/**
 * Rarity is relative to the prompt: how many times less likely is this answer
 * than the most obvious one? A log scale, because "3x less likely" feels the
 * same whether the favourite is on 40% or 8%.
 */
export function rarity(rate: number, topRate: number, spread: number) {
  const range = Math.log(Math.min(120, Math.max(10, spread)));
  return Math.max(0, Math.min(1, Math.log(topRate / Math.max(rate, 1e-7)) / range));
}
export const tierOf = (r: number): Tier => (r < 0.18 ? 1 : r < 0.42 ? 2 : r < 0.66 ? 3 : r < 0.88 ? 4 : 5);
export const pointsOf = (r: number) => Math.round(10 + 90 * r);
