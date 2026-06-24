// src/lib/activity.ts
// Lightweight activity helpers for onboarding v2 (steps-based + sport swap)

// Steps/day -> PAL mapping (approximate, conservative)
export function palFromSteps(stepsPerDay: number): number {
    if (!Number.isFinite(stepsPerDay) || stepsPerDay <= 0) return 1.2;
    if (stepsPerDay < 5000) return 1.2;          // sedentary
    if (stepsPerDay < 7500) return 1.3;          // low active
    if (stepsPerDay < 10000) return 1.4;         // somewhat active
    if (stepsPerDay < 12500) return 1.5;         // active
    if (stepsPerDay < 15000) return 1.6;         // very active
    return 1.75;                                 // highly active
  }
  
  // MET values (~Compendium-of-Physical-Activities style), adjusted with rest factors.
  // We bake in a "realistic play" factor for each sport to account for breaks/pauses.
  type SportKey = "soccer" | "table_tennis" | "swimming" | "paddle" | "squash" | "tennis";
  
  export const SPORT_LABELS: Record<SportKey, string> = {
    soccer: "Soccer (casual 5v5 / small-sided)",
    table_tennis: "Table Tennis (club/recreational)",
    swimming: "Swimming (moderate laps)",
    paddle: "Paddle (padel) (recreational)",
    squash: "Squash (club match)",
    tennis: "Tennis (singles recreational)",
  };
  
  // Base MET and an empirical “play/rest” factor (0–1) folded together.
  // The effective MET = baseMET * playFactor.
  // These are conservative “typical session” values, not elite training.
  export const SPORT_EFFECTIVE_MET: Record<SportKey, number> = {
    soccer: 5.5 * 0.85,        // base ~5.5–7; lots of stop/start → ~4.7
    table_tennis: 4.0 * 0.9,   // base ~3–4; rallies + short rests → ~3.6
    swimming: 6.0 * 0.9,       // base ~6–8 (moderate); short wall rests → ~5.4
    paddle: 6.0 * 0.8,         // similar to doubles tennis; frequent pauses → ~4.8
    squash: 7.5 * 0.8,         // intense but games/intervals → ~6.0
    tennis: 7.0 * 0.75,        // rec singles, changeovers → ~5.25
  };
  
  // kcal estimate for sport hours per week, averaged per day.
  // weightKg * MET * hours = kcal (per hour). We divide weekly by 7 for daily add-on.
  export function dailyKcalFromSport(weightKg: number, sport: SportKey, hoursPerWeek: number): number {
    const met = SPORT_EFFECTIVE_MET[sport] || 4.0;
    const weekly = weightKg * met * (hoursPerWeek || 0) * 1.0; // kcal/week
    return weekly / 7; // averaged per day
  }
  
  // One-liner note for the UI
  export const SPORTS_NOTE = `
  Calories for sports use effective MET values adjusted for typical rest periods
  (e.g., changeovers, between-rally pauses). Estimates are conservative and meant
  for weekly averaging rather than single-session precision.
  `;
  