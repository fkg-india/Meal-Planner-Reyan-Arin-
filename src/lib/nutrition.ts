// src/lib/nutrition.ts

import { palFromSteps, dailyKcalFromSport } from "./activity";

/** ---------- Types ---------- **/

export type Wellness = {
  hunger: number;     // 1-5 (5 = very hungry)
  energy: number;     // 1-5 (5 = very energetic)
  stress: number;     // 1-5 (5 = very stressed)
  sleepHours: number; // 0-14
};

export type Profile = {
  // Basics
  age: number;
  sex: "male" | "female";
  heightCm: number;
  weightKg: number;

  // NEW: measured/estimated body-fat %
  bodyFatPct?: number; // e.g., 10–50

  // Legacy lifestyle (kept as fallback)
  activity: "sedentary" | "light" | "moderate" | "very" | "extra";

  // NEW lifestyle via steps (preferred)
  avgStepsPerDay?: number;

  // Training — lifting (kept)
  weightsSessionsPerWeek: number;
  weightsMinsPerSession: number;

  // Legacy cardio fields (ignored now; steps cover lifestyle/cardio)
  cardioSessionsPerWeek?: number;
  cardioMinsPerSession?: number;

  // NEW: Sport swap instead of gym (optional)
  sport?: "soccer" | "table_tennis" | "swimming" | "paddle" | "squash" | "tennis";
  sportHoursPerWeek?: number;

  // Goal (richer options)
  goal: "lose_fast" | "lose_keep_muscle" | "maintain" | "recomp" | "lean_gain" | "gain";

  // Optional explicit rate (kg in weeks)
  goalChangeKg?: number; // e.g., 5 (kg)
  goalWeeks?: number;    // e.g., 8 (weeks)

  mealsPerDay: number;

  // Wellness (optional but recommended)
  wellness?: Wellness;
};

export type Targets = {
  bmr: number;
  pal: number;
  tdeeBase: number;          // BMR * PAL
  exerciseKcalDaily: number; // from lifting and/or sport
  metabAdjPct: number;       // ±% TDEE based on wellness
  tdee: number;              // (tdeeBase + exercise) * (1 + metabAdjPct)
  goalRateNote?: string;     // explanation from kg/weeks
  goalKcal: number;

  proteinG: number;
  fatG: number;
  carbG: number;

  notes: string[];
};

/** ---------- Body-fat helpers ---------- **/

// Classify BF% into broad bands; also mark if within ACSM-style "healthy" ranges.
// Men: ~10–22%   Women: ~20–32%  (± ~2% individual comfort range)
export function classifyBodyFat(
  sex: Profile["sex"],
  bf: number | undefined
): { band: "unknown" | "low" | "fitness" | "average" | "high"; healthyBand: boolean } {
  if (bf == null || !isFinite(bf)) return { band: "unknown", healthyBand: true };
  const v = bf;

  if (sex === "male") {
    if (v < 8)   return { band: "low",     healthyBand: false };
    if (v <= 17) return { band: "fitness", healthyBand: v >= 10 && v <= 22 };
    if (v <= 24) return { band: "average", healthyBand: v >= 10 && v <= 22 };
    return        { band: "high",    healthyBand: false };
  } else {
    if (v < 16)  return { band: "low",     healthyBand: false };
    if (v <= 27) return { band: "fitness", healthyBand: v >= 20 && v <= 32 };
    if (v <= 34) return { band: "average", healthyBand: v >= 20 && v <= 32 };
    return        { band: "high",    healthyBand: false };
  }
}

/** Suggest a goal from BF% (user can still override in UI). */
export function recommendGoalByBodyFat(
  sex: Profile["sex"],
  bf?: number
): Profile["goal"] | null {
  if (bf == null || !isFinite(bf)) return null;
  const { band } = classifyBodyFat(sex, bf);
  if (band === "low")     return "maintain";
  if (band === "fitness") return "recomp";
  if (band === "average") return "recomp";
  if (band === "high")    return "lose_keep_muscle"; // safer than “lose_fast”
  return null;
}

/** ---------- Helpers ---------- **/

const round = (n: number) => Math.round(n);

// Mifflin–St Jeor
export function mifflinStJeorBmr(p: Profile): number {
  const base = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age;
  return p.sex === "male" ? base + 5 : base - 161;
}

// Katch–McArdle — uses Lean Body Mass (better when BF% known)
export function katchMcArdleBmr(leanMassKg: number): number {
  return 370 + 21.6 * leanMassKg;
}

// Legacy PAL mapping (fallback if steps not provided)
export function palFromActivity(a: Profile["activity"]): number {
  switch (a) {
    case "sedentary": return 1.20;
    case "light":     return 1.375;
    case "moderate":  return 1.55;
    case "very":      return 1.725;
    case "extra":     return 1.90;
  }
}

// Minutes/week → kcal/day using METs
function weeklyMinsToDailyKcal(mets: number, kg: number, minsPerWeek: number) {
  const hours = Math.max(0, minsPerWeek) / 60;
  return (mets * kg * hours) / 7;
}

/** Lifting and/or sport → kcal/day (no separate cardio now). */
function exerciseKcalPerDay(p: Profile, notes: string[]): number {
  let kcal = 0;

  // Lifting block (if provided)
  const wSess = Math.max(0, p.weightsSessionsPerWeek || 0);
  const wMins = Math.max(0, p.weightsMinsPerSession || 0);
  if (wSess > 0 && wMins > 0) {
    const weeklyMins = wSess * wMins;
    const liftMET = 5.5; // “weights, moderate effort” (conservative)
    kcal += weeklyMinsToDailyKcal(liftMET, p.weightKg, weeklyMins);
  }

  // Sport block (if provided)
  if (p.sport && p.sportHoursPerWeek && p.sportHoursPerWeek > 0) {
    const add = dailyKcalFromSport(p.weightKg, p.sport, p.sportHoursPerWeek);
    kcal += add;
    notes.push(
      `Included sport energy for ${p.sport} (~${p.sportHoursPerWeek} h/wk) using effective METs with rest adjustments.`
    );
  }

  return kcal;
}

// Wellness → small metabolism adjustment (±0–8%)
function metabolismAdjPct(w?: Wellness): { pct: number; reason: string } {
  if (!w) return { pct: 0, reason: "No wellness data → no metabolism adjustment." };

  let score = 0;
  score += (w.energy - 3) * 1.5;
  score += (3 - Math.min(5, Math.max(1, w.hunger))) * 0.5;
  score += (3 - w.sleepHours / 2) * -1.0;
  score += (3 - w.stress) * 1.0;

  score = Math.max(-6, Math.min(6, score));
  const pct = Math.round(score);
  const reason =
    pct > 0
      ? `Wellness suggests slightly higher daily expenditure (+${pct}%).`
      : pct < 0
      ? `Wellness suggests slightly lower daily expenditure (${pct}%).`
      : "Wellness neutral → no metabolism adjustment.";
  return { pct, reason };
}

// Goal mapping for protein ranges
type ProteinMap = { range: [number, number]; note: string };
function proteinMapForGoal(goal: Profile["goal"]): ProteinMap {
  switch (goal) {
    case "lose_fast":        return { range: [2.2, 2.6], note: "Aggressive cut → higher protein." };
    case "lose_keep_muscle": return { range: [2.0, 2.4], note: "Cut with lean-mass focus." };
    case "recomp":           return { range: [1.8, 2.2], note: "Recomposition at maintenance → high protein." };
    case "lean_gain":        return { range: [1.6, 2.0], note: "Lean gaining → moderately high protein." };
    case "gain":             return { range: [1.6, 2.2], note: "General gaining → higher bodyweight supports protein." };
    case "maintain":         return { range: [1.4, 1.8], note: "Maintenance → moderate-high protein." };
  }
}

// Turn kg in weeks → daily kcal change
function kcalDeltaFromKgWeeks(kg: number, weeks: number): number {
  // widely used approx: 1 kg ≈ 7700 kcal
  const total = kg * 7700;
  const days = Math.max(1, weeks * 7);
  return total / days; // kcal/day
}

/** ---------- Main Compute ---------- **/
export function computeTargets(p: Profile): Targets {
  const notes: string[] = [];

  // Prefer Katch–McArdle if body-fat is provided; else Mifflin–St Jeor
  let bmr: number;
  let leanMassKg = p.weightKg;
  if (p.bodyFatPct != null && isFinite(p.bodyFatPct) && p.bodyFatPct > 0 && p.bodyFatPct < 60) {
    const bf = p.bodyFatPct / 100;
    leanMassKg = Math.max(0, p.weightKg * (1 - bf));
    bmr = katchMcArdleBmr(leanMassKg);
    notes.push(`BMR via Katch–McArdle using lean mass ≈ ${leanMassKg.toFixed(1)} kg.`);
  } else {
    bmr = mifflinStJeorBmr(p);
    notes.push("BMR via Mifflin–St Jeor (no body-fat provided).");
  }

  // Prefer steps → PAL; fallback to legacy activity if steps are missing
  let pal: number;
  if (typeof p.avgStepsPerDay === "number" && isFinite(p.avgStepsPerDay)) {
    pal = palFromSteps(p.avgStepsPerDay);
    notes.push(`Lifestyle from steps: ~${p.avgStepsPerDay} steps/day → PAL ${pal.toFixed(2)}.`);
  } else {
    pal = palFromActivity(p.activity);
    notes.push(`Lifestyle from category "${p.activity}" → PAL ${pal.toFixed(2)} (fallback).`);
  }

  const tdeeBase = bmr * pal;

  // Exercise from lifting and/or sport (no separate cardio now)
  const exercise = exerciseKcalPerDay(p, notes);

  // Wellness-based metabolism adjustment (percentage)
  const { pct: metabAdjPct, reason: metabReason } = metabolismAdjPct(p.wellness);
  notes.push(metabReason);

  let tdee = (tdeeBase + exercise) * (1 + metabAdjPct / 100);

  // Determine target calories by goal.
  // If user provided goalChangeKg & goalWeeks for losing or gaining, honor that first.
  let goalRateNote: string | undefined;
  let intensityPct = 0; // for explanation only

  if ((p.goal === "lose_fast" || p.goal === "lose_keep_muscle") && p.goalChangeKg && p.goalWeeks) {
    const dailyDef = kcalDeltaFromKgWeeks(p.goalChangeKg, p.goalWeeks); // kcal/day deficit
    intensityPct = - (dailyDef / tdee) * 100;
    // Safety clamp: −25% to −5%
    intensityPct = Math.max(-25, Math.min(-5, intensityPct));
    goalRateNote = `Requested loss: ${p.goalChangeKg} kg in ${p.goalWeeks} weeks → approx ${Math.round(dailyDef)} kcal/day deficit (clamped to ${Math.round(intensityPct)}%).`;
  } else if ((p.goal === "gain" || p.goal === "lean_gain") && p.goalChangeKg && p.goalWeeks) {
    const dailySurp = kcalDeltaFromKgWeeks(p.goalChangeKg, p.goalWeeks); // kcal/day surplus
    intensityPct = + (dailySurp / tdee) * 100;
    // Safety clamp: +5% to +15% (lean gain +10%, gain +15% typical)
    const max = p.goal === "lean_gain" ? 12 : 15;
    const min = 5;
    intensityPct = Math.max(min, Math.min(max, intensityPct));
    goalRateNote = `Requested gain: ${p.goalChangeKg} kg in ${p.goalWeeks} weeks → approx ${Math.round(dailySurp)} kcal/day surplus (clamped to ${Math.round(intensityPct)}%).`;
  } else {
    // Default intensities when no kg/weeks provided
    intensityPct =
      p.goal === "lose_fast"        ? -20 :
      p.goal === "lose_keep_muscle" ? -12 :
      p.goal === "lean_gain"        ? +10 :
      p.goal === "gain"             ? +15 :
      0; // maintain or recomp
  }

  // Recomp stays at maintenance (0%) but high protein
  const tMult = 1 + (p.goal === "recomp" ? 0 : intensityPct / 100);
  let goalKcal = tdee * tMult;

  // Safety floor on cuts
  const minKcal = Math.max(0.8 * bmr, p.sex === "male" ? 1500 : 1200);
  if (goalKcal < minKcal) {
    notes.push(`Calories floored at ${round(minKcal)} kcal for safety.`);
    goalKcal = minKcal;
  }

  // Protein choice — if BF% known, set per kg of lean mass; else per kg of body weight.
  const { range: [pMin, pMax], note: pNote } = proteinMapForGoal(p.goal);
  const emphasize = ["lose_fast", "lose_keep_muscle", "recomp", "lean_gain"].includes(p.goal);
  const gPerKg = emphasize ? pMax : (pMin + pMax) / 2;

  const proteinRefKg =
    p.bodyFatPct != null && isFinite(p.bodyFatPct) && p.bodyFatPct > 0 && p.bodyFatPct < 60
      ? leanMassKg
      : p.weightKg;

  let proteinG = gPerKg * proteinRefKg;
  notes.push(
    proteinRefKg === leanMassKg
      ? "Protein set per kg of lean mass (body-fat provided)."
      : "Protein set per kg of body weight (no body-fat provided)."
  );
  notes.push(pNote);

  // Fat ≥ 0.6 g/kg or ~25% kcal
  const fatMinG = 0.6 * p.weightKg;
  const fatFromPctG = (0.25 * goalKcal) / 9;
  let fatG = Math.max(fatMinG, fatFromPctG);

  // Carbs are remainder, try to keep ≥130 g when possible
  const kcalFromProtein = proteinG * 4;
  const kcalFromFat = fatG * 9;
  let carbKcal = goalKcal - (kcalFromProtein + kcalFromFat);
  if (carbKcal < 130 * 4) {
    const needed = 130 * 4 - carbKcal;
    const maybeFatG = Math.max(fatMinG, fatG - needed / 9);
    if (maybeFatG < fatG) {
      fatG = maybeFatG;
      carbKcal = goalKcal - (kcalFromProtein + fatG * 9);
      notes.push("Adjusted fat toward minimum to meet 130g carb guideline.");
    }
  }
  const carbG = Math.max(0, carbKcal / 4);

  return {
    bmr: round(bmr),
    pal: Number(pal.toFixed(3)),
    tdeeBase: round(tdeeBase),
    exerciseKcalDaily: Math.round(exercise),
    metabAdjPct,
    tdee: round(tdee),
    goalRateNote,
    goalKcal: round(goalKcal),

    proteinG: round(proteinG),
    fatG: round(fatG),
    carbG: round(carbG),

    notes,
  };
}
