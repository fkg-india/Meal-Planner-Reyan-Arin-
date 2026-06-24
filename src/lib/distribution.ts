// src/lib/distribution.ts

export type Dist = number[]; // e.g., [25, 25, 25, 25] for 4 meals

export function equalSplit(meals: number): Dist {
  const base = Math.floor(100 / meals);
  const arr = Array(meals).fill(base);
  // fix rounding to ensure sum = 100
  let sum = arr.reduce((a, b) => a + b, 0);
  arr[0] += 100 - sum;
  return arr;
}

export function clampPercent(n: number) {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function total(dist: Dist) {
  return dist.reduce((a, b) => a + b, 0);
}
