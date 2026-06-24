// src/lib/planner.ts
// Pure helper for building simple multi-day meal plans
// from recipes + user daily targets.

import type { Targets } from "./nutrition";
import { equalSplit } from "./distribution";

export type PlannerRecipe = {
  id: string;
  name: string;
  url?: string;
  // Macros for the whole prepared recipe (entire batch).
  perRecipe: {
    kcal: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
  };
};

export type MealOption = {
  recipeId: string;
  recipeName: string;
  url?: string;
  // How much of the recipe (as a multiple of the full prepared batch)
  // e.g. 0.5 = half, 1.0 = the whole recipe, 1.3 = 130% of the recipe.
  portion: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
};

export type MealPlan = {
  index: number;          // 0-based within the day
  label: string;          // e.g. "Meal 1"
  time?: string;          // optional "HH:MM"
  kcalTarget: number;
  options: MealOption[];  // up to 3 options per meal
};

export type DayPlan = {
  dayIndex: number;       // 0,1,2 for a 3-day plan
  meals: MealPlan[];
};

export type BuildPlanInput = {
  recipes: PlannerRecipe[];
  targets: Targets;
  mealsPerDay: number;
  mealTimes?: string[];
  // how many days and options we want; default 3 days, 3 options per meal
  days?: number;
  optionsPerMeal?: number;
};

/** Utility: is a number finite and > 0 */
function isPositive(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

/**
 * Build a simple multi-day plan.
 * NOTE: this does NOT know about diet/allergies.
 * Caller should pre-filter recipes if needed.
 */
export function buildMultiDayPlan(input: BuildPlanInput): DayPlan[] {
  const {
    recipes,
    targets,
    mealsPerDay,
    mealTimes,
    days = 3,
    optionsPerMeal = 3,
  } = input;

  if (!mealsPerDay || mealsPerDay <= 0) return [];

  // Filter usable recipes (must have non-zero kcal).
  const usable = recipes.filter((r) =>
    r &&
    isPositive(r.perRecipe?.kcal) &&
    typeof r.perRecipe.protein_g === "number" &&
    typeof r.perRecipe.carbs_g === "number" &&
    typeof r.perRecipe.fat_g === "number"
  );

  if (!usable.length) return [];

  // Per-meal kcal split: simple equal % for now.
  const kcalDist = equalSplit(mealsPerDay); // e.g. [34, 33, 33]
  const dailyKcal = targets.goalKcal || targets.tdee || 0;
  const mealKcalTargets = kcalDist.map((pct) => (dailyKcal * pct) / 100);

  const plans: DayPlan[] = [];

  for (let dayIndex = 0; dayIndex < days; dayIndex++) {
    const meals: MealPlan[] = [];

    for (let i = 0; i < mealsPerDay; i++) {
      const kcalTarget = mealKcalTargets[i] ?? dailyKcal / mealsPerDay;
      const label = `Meal ${i + 1}`;
      const time = mealTimes && mealTimes[i] ? mealTimes[i] : undefined;

      const options = pickOptionsForMeal({
        recipes: usable,
        kcalTarget,
        maxOptions: optionsPerMeal,
      });

      meals.push({
        index: i,
        label,
        time,
        kcalTarget,
        options,
      });
    }

    plans.push({ dayIndex, meals });
  }

  return plans;
}

type PickOptsParams = {
  recipes: PlannerRecipe[];
  kcalTarget: number;
  maxOptions: number;
};

/**
 * Choose up to `maxOptions` recipes for a single meal.
 * Preference:
 *  - kcal close to target
 *  - portion between ~0.25x and 3x of the whole recipe
 */
function pickOptionsForMeal(params: PickOptsParams): MealOption[] {
  const { recipes, kcalTarget, maxOptions } = params;

  if (!isPositive(kcalTarget)) return [];

  const scored: {
    recipe: PlannerRecipe;
    portion: number;
    score: number;
  }[] = [];

  for (const r of recipes) {
    const kcal = r.perRecipe.kcal;
    if (!isPositive(kcal)) continue;

    // Portion needed for this meal
    const portion = kcalTarget / kcal;

    // Skip completely unreasonable portions initially
    if (portion <= 0.25 || portion > 3.0) continue;

    // Score: closeness to 1.0 portion and kcal target.
    const kcalDiff = Math.abs(kcalTarget - kcal * portion);
    const portionDiff = Math.abs(1 - portion);

    const score = kcalDiff + portionDiff * 100; // weight portion sanity

    scored.push({ recipe: r, portion, score });
  }

  if (!scored.length) return [];

  scored.sort((a, b) => a.score - b.score);

  const picked = scored.slice(0, maxOptions);

  return picked.map(({ recipe, portion }) => {
    const factor = portion;
    const kcal = recipe.perRecipe.kcal * factor;
    const proteinG = recipe.perRecipe.protein_g * factor;
    const carbsG = recipe.perRecipe.carbs_g * factor;
    const fatG = recipe.perRecipe.fat_g * factor;

    return {
      recipeId: recipe.id,
      recipeName: recipe.name,
      url: recipe.url,
      portion,
      kcal,
      proteinG,
      carbsG,
      fatG,
    };
  });
}
