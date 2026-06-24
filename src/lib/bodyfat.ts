// src/lib/bodyfat.ts
export const BF_OPTIONS = [50, 40, 30, 20, 15, 12, 10] as const;
export type BfPct = (typeof BF_OPTIONS)[number];
export type SexKey = "male" | "female";

// Return a public path for a thumbnail image if it exists
export function bfImgPath(sex: SexKey, pct: BfPct) {
  // We’ll point to /public/bodyfat/<sex>-<pct>.png
  // If the file isn’t there, the UI will gracefully hide the <img>.
  return `/bodyfat/${sex}-${pct}.png`;
}
