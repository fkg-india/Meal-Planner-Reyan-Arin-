"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getUserItem, setUserItem } from "@/lib/store";
import { computeTargets, type Profile } from "@/lib/nutrition";
import { equalSplit, total, type Dist } from "@/lib/distribution";
import { toDateKey } from "@/lib/weight";
import {
  Plus,
  Minus,
  Sparkles,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import type { RecipeEstimate } from "@/lib/recipes";
import { estimateRecipeNutrition } from "@/lib/recipes";

/* ---------------- Types from recipes-estimated.json ---------------- */

type Per100 = {
  kcal?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
};
type PerServing = Per100 & {
  grams?: number;
  fiber_g?: number;
  sodium_mg?: number;
  calcium_mg?: number;
  iron_mg?: number;
  vitamin_c_mg?: number;
};

type IngredientItem = {
  grams?: number | string;
  unit?: string;
  quantity?: number | string;
  notes?: string;
};

type InstructionBlock = { heading?: string; instructions?: string };

type RecipeRow = {
  id: string;
  name: string;
  url?: string;
  sourceUrl?: string;
  sourceDomain?: string;
  per100g?: Per100;
  perServing?: PerServing;

  ingredients?: string[];
  ingredientItems?: Record<string, IngredientItem>;
  instructions?: string | string[] | InstructionBlock[];
  instructionsText?: string;
  mealTypes?: string[];
};

/* ---------------- Plan types (from /plan) ---------------- */

type PlannedMeal = {
  mealIndex: number;
  recipeId: string | null;
  recipeName: string | null;
};

type DayPlan = {
  dayIndex: number;
  label: string;
  meals: PlannedMeal[];
};

type StoredPlan = {
  createdAt: string; // YYYY-MM-DD
  mealsPerDay: number;
  days: DayPlan[];
};

/* ---------------- Small helpers ---------------- */

const fmt = (n?: number, d = 0) =>
  typeof n === "number" ? n.toFixed(d) : (0).toFixed(d);

function has(v: unknown): boolean {
  return !(v === undefined || v === null || v === "" || v === "NA");
}

/** kcal derived from macros (what we consider the "real" kcal) */
function kcalFromMacros(p?: number, c?: number, f?: number) {
  const P = p ?? 0;
  const C = c ?? 0;
  const F = f ?? 0;
  return Math.round(4 * P + 4 * C + 9 * F);
}

/** Find matching ingredient item by name (case/spacing insensitive) */
function findItemForName(
  map: Record<string, IngredientItem> | undefined,
  name: string
): { key: string; item: IngredientItem } | null {
  if (!map) return null;
  if (map[name]) return { key: name, item: map[name] };

  const target = name.trim().toLowerCase();
  const k1 = Object.keys(map).find((k) => k.toLowerCase() === target);
  if (k1) return { key: k1, item: map[k1] };

  const compact = target.replace(/\s+/g, " ");
  const k2 = Object.keys(map).find(
    (k) => k.toLowerCase().replace(/\s+/g, " ") === compact
  );
  if (k2) return { key: k2, item: map[k2] };

  return null;
}

/** Build the exact line we’ll show (and send to AI) for a given ingredient name */
function buildVerbatimLine(name: string, item: IngredientItem | null): string {
  const parts: string[] = [];
  parts.push(name);

  if (item) {
    const qty = has(item.quantity) ? String(item.quantity) : "";
    const unit = has(item.unit) ? String(item.unit) : "";
    const grams = has(item.grams) ? String(item.grams) : "";

    if (qty && unit) {
      parts.push(`${qty} ${unit}`);
    } else if (qty) {
      parts.push(qty);
    } else if (grams) {
      parts.push(/\d/.test(grams) ? `${grams} g` : grams);
    }

    if (grams && qty && unit) {
      parts.push(`(~${grams} g)`);
    }

    if (has(item.notes)) {
      parts.push(`(${String(item.notes)})`);
    }
  }

  return parts.join(" ").trim();
}

/** Render instructions preserving whatever structure exists */
function renderInstructionsExact(row: RecipeRow) {
  const ins = row.instructions;

  if (typeof ins === "string" && has(ins)) {
    return <p className="text-sm whitespace-pre-wrap">{ins as string}</p>;
  }

  if (Array.isArray(ins) && ins.every((x) => typeof x === "string")) {
    const steps = ins as string[];
    return (
      <ol className="text-sm list-decimal pl-5 space-y-1">
        {steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
    );
  }

  if (
    Array.isArray(ins) &&
    ins.some((x) => typeof x === "object" && x !== null)
  ) {
    const blocks = ins as InstructionBlock[];
    return (
      <div className="space-y-3">
        {blocks.map((b, i) => (
          <div key={i} className="text-sm">
            {has(b.heading) && (
              <div className="mb-1 font-medium">{b.heading}</div>
            )}
            {has(b.instructions) ? (
              <p className="whitespace-pre-wrap">{b.instructions}</p>
            ) : (
              <p className="text-neutral-600">No text in this section.</p>
            )}
          </div>
        ))}
      </div>
    );
  }

  if (has(row.instructionsText)) {
    return (
      <p className="text-sm whitespace-pre-wrap">{row.instructionsText}</p>
    );
  }

  return (
    <p className="text-sm text-neutral-600">
      Steps not available. Use the source link above for the method.
    </p>
  );
}

/** Build untracked reasons from the raw JSON (client-side heuristics) */
function computeUntrackedReasons(row: RecipeRow): Array<{
  name: string;
  reason: string;
}> {
  const names = Array.isArray(row.ingredients) ? row.ingredients : [];
  const out: Array<{ name: string; reason: string }> = [];

  for (const name of names) {
    const found = findItemForName(row.ingredientItems, name);
    if (!found) {
      out.push({ name, reason: "ingredient not mapped" });
      continue;
    }
    const it = found.item;
    const gramsOk =
      has(it.grams) && !Number.isNaN(Number(it.grams as any));
    const qtyOk =
      has(it.quantity) &&
      !String(it.quantity).toLowerCase().includes("taste");
    const unitOk =
      has(it.unit) && String(it.unit).toLowerCase() !== "na";

    if (!gramsOk && !(qtyOk && unitOk)) {
      out.push({ name, reason: "serving size not known" });
    }
  }

  return out;
}

/** Slot key helper (day-meal) */
function slotKey(dayIndex: number, mealIndex: number) {
  return `${dayIndex}-${mealIndex}`;
}

/** --------- Same calorie calibration as dashboard/plan --------- */
function recalcWithCalAdj(
  base: { kcal: number; proteinG: number; fatG: number; carbG: number },
  profile: Profile,
  adjPct: number
) {
  const newKcal = Math.round(base.kcal * (1 + adjPct / 100));
  const kcalFromProtein = base.proteinG * 4;
  let fatG = base.fatG;
  let carbKcal = newKcal - (kcalFromProtein + fatG * 9);

  const fatMinG = Math.max(0.6 * profile.weightKg, 0);
  if (carbKcal < 0) {
    const need = -carbKcal;
    const possibleFatDropG = Math.max(0, fatG - fatMinG);
    const freeableKcal = possibleFatDropG * 9;
    if (freeableKcal >= need) {
      fatG = fatG - need / 9;
      carbKcal = 0;
    } else {
      fatG = fatMinG;
      carbKcal = newKcal - (kcalFromProtein + fatG * 9);
    }
  }

  const carbG = Math.max(0, Math.round(carbKcal / 4));
  return {
    kcal: newKcal,
    proteinG: Math.round(base.proteinG),
    fatG: Math.round(fatG),
    carbG,
  };
}

/* ---------------- Component types ---------------- */

type MealMacros = {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g?: number;
  sodium_mg?: number;
  calcium_mg?: number;
  iron_mg?: number;
  vitamin_c_mg?: number;
};

type SideMacros = MealMacros;

type MealAdvice = {
  portionSuggested: number;
  sideName: string;
  sideRecipe: string;
  sideSummary: string;
  reasoning: string;
  sideMacros?: SideMacros;
};

type AcceptedSide = {
  name: string;
  recipe: string;
  macros: SideMacros;
};

type CustomSideState = {
  name: string;
  ingredients: string;
  portion: number;
};

export default function CookingPage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [dailyTargets, setDailyTargets] = useState<{
    kcal: number;
    proteinG: number;
    carbG: number;
    fatG: number;
  } | null>(null);
  const [perMealKcal, setPerMealKcal] = useState<number[]>([]);

  const [plan, setPlan] = useState<StoredPlan | null>(null);
  const [planLoaded, setPlanLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [recipesLoaded, setRecipesLoaded] = useState(false);

  const [expandedDay, setExpandedDay] = useState<Record<number, boolean>>({});
  const [expandedMeal, setExpandedMeal] = useState<Record<string, boolean>>({});
  const [estimating, setEstimating] = useState<Record<string, boolean>>({});
  const [estimates, setEstimates] = useState<
    Record<string, RecipeEstimate | { error: string } | null>
  >({});

  // portion per meal slot
  const [portionByMeal, setPortionByMeal] = useState<Record<string, number>>(
    {}
  );

  // AI helper state
  const [aiAdvice, setAiAdvice] = useState<Record<string, MealAdvice | null>>(
    {}
  );
  const [aiAdviceLoading, setAiAdviceLoading] = useState<
    Record<string, boolean>
  >({});
  const [aiAdviceError, setAiAdviceError] = useState<
    Record<string, string | null>
  >({});

  // Macro preference per meal
  const [macroPrefByMeal, setMacroPrefByMeal] = useState<
    Record<string, string>
  >({});

  // Accepted sides per meal
  const [sideByMeal, setSideByMeal] = useState<
    Record<string, AcceptedSide | null>
  >({});

  // Ingredient grams overrides for untracked ingredients
  const [ingredientOverrides, setIngredientOverrides] = useState<
    Record<string, Record<string, number>>
  >({});

  // Custom side state per meal
  const [customSideState, setCustomSideState] = useState<
    Record<string, CustomSideState>
  >({});
  const [customSideEstimate, setCustomSideEstimate] = useState<
    Record<string, SideMacros | null>
  >({});
  const [customSideLoading, setCustomSideLoading] = useState<
    Record<string, boolean>
  >({});
  const [customSideError, setCustomSideError] = useState<
    Record<string, string | null>
  >({});

  /* ---------- Load profile + daily targets + per-meal kcal ---------- */
  useEffect(() => {
    try {
      const p = getUserItem<Profile>("profile");
      if (!p) {
        setError("No profile found. Please complete onboarding first.");
        return;
      }
      setProfile(p);

      const t = computeTargets(p);

      const calAdj = getUserItem<number>("calAdjPct") ?? 0;
      const autoAdj =
        (getUserItem<{ pct?: number }>("autoAdj")?.pct ?? 0) as number;
      const totalAdjPct = Math.max(-20, Math.min(20, calAdj + autoAdj));

      const adjusted = recalcWithCalAdj(
        {
          kcal: t.goalKcal,
          proteinG: t.proteinG,
          fatG: t.fatG,
          carbG: t.carbG,
        },
        p,
        totalAdjPct
      );

      setDailyTargets({
        kcal: adjusted.kcal,
        proteinG: adjusted.proteinG,
        carbG: adjusted.carbG,
        fatG: adjusted.fatG,
      });

      const meals = p.mealsPerDay ?? 3;
      const storedDist = getUserItem<Dist>("dist");
      let dist: Dist;
      if (
        storedDist &&
        Array.isArray(storedDist) &&
        storedDist.length === meals &&
        total(storedDist) === 100
      ) {
        dist = storedDist;
      } else {
        dist = equalSplit(meals);
      }
      const perMeal = dist.map((pct) =>
        Math.round((pct / 100) * adjusted.kcal)
      );
      setPerMealKcal(perMeal);
    } catch (e) {
      console.error(e);
      setError("Could not read your saved profile. Please redo onboarding.");
    }
  }, []);

  /* ---------- Load saved plan ---------- */
  useEffect(() => {
    try {
      const stored = getUserItem<StoredPlan>("mealPlan.v1");
      if (!stored) {
        setPlan(null);
      } else {
        setPlan(stored);
      }
    } catch (e) {
      console.error(e);
      setPlan(null);
    } finally {
      setPlanLoaded(true);
    }
  }, []);

  /* ---------- Load recipes-estimated.json ---------- */
  useEffect(() => {
    let alive = true;
    fetch("/data/recipes-estimated.json", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        const items: RecipeRow[] = Array.isArray(data?.items)
          ? data.items
          : data;
        setRecipes(items || []);
      })
      .catch((e) => {
        console.error(e);
        setRecipes([]);
      })
      .finally(() => {
        if (alive) setRecipesLoaded(true);
      });

    return () => {
      alive = false;
    };
  }, []);

  /* ---------- Merge user-created recipes into recipes list ---------- */
  useEffect(() => {
    if (!recipesLoaded) return;

    try {
      const raw = getUserItem<any[]>("userRecipes.v1") ?? [];
      if (!Array.isArray(raw) || !raw.length) return;

      setRecipes((prev) => {
        const byId = new Map<string, RecipeRow>();
        prev.forEach((r) => byId.set(r.id, r));

        raw.forEach((u: any) => {
          if (!u || !u.id || !u.name) return;
          if (byId.has(u.id)) return; // avoid double-adding

          let ingredientsList: string[] = [];
          let ingredientItemsMap: Record<string, IngredientItem> = {};

          // 1) If there's already a map, take it and derive ingredient names from its keys
          if (
            u.ingredientItems &&
            typeof u.ingredientItems === "object" &&
            !Array.isArray(u.ingredientItems)
          ) {
            ingredientItemsMap = { ...u.ingredientItems };
            ingredientsList = Object.keys(ingredientItemsMap);
          }

          // 2) If u.ingredients exists, merge it
          if (Array.isArray(u.ingredients)) {
            const arr = u.ingredients as any[];

            // 2a) Simple string list
            if (arr.length > 0 && typeof arr[0] === "string") {
              const fromStrings = arr
                .map((s) => String(s).trim())
                .filter(Boolean);
              if (!ingredientsList.length) {
                ingredientsList = fromStrings;
              } else {
                fromStrings.forEach((name) => {
                  if (!ingredientsList.includes(name)) {
                    ingredientsList.push(name);
                  }
                });
              }
            } else {
              // 2b) Object form: { name/label, quantity, unit, grams, notes }
              arr.forEach((ing: any) => {
                if (!ing) return;

                const name = String(
                  ing.name ?? ing.label ?? ing.title ?? ""
                ).trim();
                if (!name) return;

                if (!ingredientsList.includes(name)) {
                  ingredientsList.push(name);
                }

                const prevItem = ingredientItemsMap[name] ?? {};
                ingredientItemsMap[name] = {
                  grams:
                    ing.grams ??
                    ing.g ??
                    ing.weightGrams ??
                    prevItem.grams,
                  unit: ing.unit ?? ing.units ?? prevItem.unit,
                  quantity:
                    ing.quantity ??
                    ing.qty ??
                    ing.amount ??
                    prevItem.quantity,
                  notes: ing.notes ?? ing.note ?? prevItem.notes,
                };
              });
            }
          }

          // 3) Fallbacks if still no ingredients
          if (!ingredientsList.length && typeof u.ingredientsText === "string") {
            ingredientsList = u.ingredientsText
              .split("\n")
              .map((l: string) => l.trim())
              .filter(Boolean);
          }

          // 4) FINAL FALLBACK: your custom recipes use `ingredientsLines`
          if (
            !ingredientsList.length &&
            Array.isArray(u.ingredientsLines)
          ) {
            ingredientsList = u.ingredientsLines
              .map((l: any) => String(l).trim())
              .filter(Boolean);
          }

          const row: RecipeRow = {
            id: u.id,
            name: u.name,
            url: u.url,
            sourceUrl: u.sourceUrl,
            sourceDomain: u.sourceDomain || "Your recipe",
            per100g: u.per100g,
            perServing: u.perServing,
            ingredients: ingredientsList,
            ingredientItems: ingredientItemsMap,
            instructions:
              u.instructions ??
              u.steps ??
              u.method ??
              u.directions ??
              undefined,
            instructionsText:
              u.instructionsText ?? u.methodText ?? u.stepsText,
            mealTypes: u.mealTypes,
          };

          byId.set(row.id, row);
        });

        return Array.from(byId.values());
      });
    } catch (e) {
      console.error("Failed to merge user recipes into cooking view", e);
    }
  }, [recipesLoaded]);

  /* ---------- Load saved portions ---------- */
  useEffect(() => {
    try {
      const saved = getUserItem<Record<string, number>>("cook.portions");
      if (saved && typeof saved === "object") {
        setPortionByMeal(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  /* ---------- Load saved ingredient overrides ---------- */
  useEffect(() => {
    try {
      const saved =
        getUserItem<Record<string, Record<string, number>>>(
          "cook.ingredientOverrides"
        );
      if (saved && typeof saved === "object") {
        setIngredientOverrides(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  const setPortionForKey = (key: string, value: number) => {
    const clamped = Math.min(2, Math.max(0.25, value || 0));
    setPortionByMeal((prev) => {
      const next = { ...prev, [key]: clamped };
      setUserItem("cook.portions", next);
      return next;
    });
  };

  const setOverrideForIngredient = (
    recipeId: string,
    ingredientName: string,
    grams: number | null
  ) => {
    setIngredientOverrides((prev) => {
      const next = { ...prev };
      const existing = next[recipeId] ? { ...next[recipeId] } : {};

      if (grams === null || Number.isNaN(grams) || grams <= 0) {
        delete existing[ingredientName];
      } else {
        existing[ingredientName] = grams;
      }

      next[recipeId] = existing;
      setUserItem("cook.ingredientOverrides", next);
      return next;
    });
  };

  const setCustomSideField = (
    key: string,
    field: keyof CustomSideState,
    value: string | number
  ) => {
    setCustomSideState((prev) => {
      const current = prev[key] || { name: "", ingredients: "", portion: 1 };
      let nextVal = value;
      if (field === "portion") {
        const num = Number(value);
        const clamped = isNaN(num)
          ? 0
          : Math.max(0, Math.min(10, num));
        nextVal = clamped;
      }
      return {
        ...prev,
        [key]: {
          ...current,
          [field]: nextVal,
        },
      };
    });
  };

  /* ---------- Derived: plan + recipes + AI estimates per meal ---------- */

  const daysWithDetails = useMemo(() => {
    if (!plan || !recipes.length) return [];

    const mealTargets = perMealKcal;
    const recipeMap = new Map<string, RecipeRow>();
    for (const r of recipes) recipeMap.set(r.id, r);

    return plan.days.map((day) => {
      let sumKcal = 0;
      let sumP = 0;
      let sumC = 0;
      let sumF = 0;
      let countedMeals = 0;

      const mealsDetailed = day.meals.map((m) => {
        const recipe =
          (m.recipeId && recipeMap.get(m.recipeId)) || null;
        const estRaw =
          recipe && estimates[recipe.id] ? estimates[recipe.id] : null;
        const estOk =
          estRaw && !("error" in (estRaw as any))
            ? (estRaw as RecipeEstimate)
            : null;

        const key = slotKey(day.dayIndex, m.mealIndex);
        const portion = portionByMeal[key] ?? 1;

        let macros: MealMacros | null = null;

        if (estOk && estOk.perServing) {
          const ps = estOk.perServing as any;
          const p = (ps.protein_g ?? 0) * portion;
          const c = (ps.carbs_g ?? 0) * portion;
          const f = (ps.fat_g ?? 0) * portion;
          const kcal = kcalFromMacros(p, c, f);

          macros = {
            kcal,
            protein_g: p,
            carbs_g: c,
            fat_g: f,
            fiber_g: (ps.fiber_g ?? 0) * portion,
            sodium_mg: (ps.sodium_mg ?? 0) * portion,
            calcium_mg: (ps.calcium_mg ?? 0) * portion,
            iron_mg: (ps.iron_mg ?? 0) * portion,
            vitamin_c_mg: (ps.vitamin_c_mg ?? 0) * portion,
          };

          sumKcal += kcal;
          sumP += macros.protein_g;
          sumC += macros.carbs_g;
          sumF += macros.fat_g;
          countedMeals += 1;
        }

        const side = sideByMeal[key] ?? null;
        if (side) {
          sumKcal += side.macros.kcal;
          sumP += side.macros.protein_g;
          sumC += side.macros.carbs_g;
          sumF += side.macros.fat_g;
        }

        const mealKcalTarget =
          typeof m.mealIndex === "number"
            ? mealTargets[m.mealIndex] ?? null
            : null;

        return {
          ...m,
          key,
          recipe,
          estimate: estOk,
          estimateRaw: estRaw,
          macros,
          mealKcalTarget,
          portion,
          side,
        };
      });

      return {
        ...day,
        summary: {
          kcal: sumKcal,
          protein_g: sumP,
          carbs_g: sumC,
          fat_g: sumF,
          mealsWithEstimate: countedMeals,
        },
        mealsDetailed,
      };
    });
  }, [plan, recipes, estimates, perMealKcal, portionByMeal, sideByMeal]);

  /* ---------- Actions ---------- */

  const toggleDay = (dayIndex: number) => {
    setExpandedDay((prev) => ({
      ...prev,
      [dayIndex]: !prev[dayIndex],
    }));
  };

  const toggleMeal = (key: string) => {
    setExpandedMeal((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  async function runEstimateForRecipe(row: RecipeRow) {
    const names = Array.isArray(row.ingredients) ? row.ingredients : [];
    const overridesForRecipe = ingredientOverrides[row.id] || {};

    const lines = names.map((name) => {
      const overrideGrams = overridesForRecipe[name];
      const found = findItemForName(row.ingredientItems, name);

      let item: IngredientItem | null = found ? { ...found.item } : null;

      if (
        overrideGrams !== undefined &&
        !Number.isNaN(overrideGrams) &&
        overrideGrams > 0
      ) {
        item = item ? { ...item, grams: overrideGrams } : { grams: overrideGrams };
      }

      return buildVerbatimLine(name, item);
    });

    if (!lines.length) {
      setEstimates((s) => ({
        ...s,
        [row.id]: { error: "No ingredients available for this recipe." },
      }));
      return;
    }

    setEstimating((s) => ({ ...s, [row.id]: true }));
    setEstimates((s) => ({ ...s, [row.id]: null }));
    try {
      const data = await estimateRecipeNutrition({
        name: row.name,
        servings: undefined,
        ingredients: lines,
      });
      setEstimates((s) => ({ ...s, [row.id]: data }));
    } catch (e: any) {
      setEstimates((s) => ({
        ...s,
        [row.id]: {
          error: e?.message || "Failed to estimate",
        },
      }));
    } finally {
      setEstimating((s) => ({ ...s, [row.id]: false }));
    }
  }

  async function runMealAdvice(opts: {
    key: string;
    dayLabel: string;
    mealLabel: string;
    mealName: string;
    mealTargetKcal: number | null;
    portion: number;
    perServing: PerServing;
    macros: MealMacros | null;
    macroPreference: string;
  }) {
    const {
      key,
      dayLabel,
      mealLabel,
      mealName,
      mealTargetKcal,
      portion,
      perServing,
      macros,
      macroPreference,
    } = opts;

    if (!dailyTargets) return;

    setAiAdviceLoading((s) => ({ ...s, [key]: true }));
    setAiAdviceError((s) => ({ ...s, [key]: null }));

    try {
      const res = await fetch("/api/cooking/advice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealName,
          dayLabel,
          mealLabel,
          mealTargetKcal,
          dailyTargets,
          currentPortion: portion,
          perServing,
          currentMacros: macros
            ? {
                kcal: macros.kcal,
                protein_g: macros.protein_g,
                carbs_g: macros.carbs_g,
                fat_g: macros.fat_g,
              }
            : null,
          macroPreference,
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `Advice endpoint failed (${res.status}): ${text || res.statusText}`
        );
      }

      const data = await res.json();
      if (!data?.ok) {
        throw new Error(data?.error || "Advice not ok");
      }

      let sideMacros: SideMacros | undefined;
      if (data.sideMacros) {
        const pSide = data.sideMacros.protein_g ?? 0;
        const cSide = data.sideMacros.carbs_g ?? 0;
        const fSide = data.sideMacros.fat_g ?? 0;
        const kcalSide = kcalFromMacros(pSide, cSide, fSide);

        sideMacros = {
          kcal: kcalSide,
          protein_g: pSide,
          carbs_g: cSide,
          fat_g: fSide,
          fiber_g: data.sideMacros.fiber_g,
          sodium_mg: data.sideMacros.sodium_mg,
          calcium_mg: data.sideMacros.calcium_mg,
          iron_mg: data.sideMacros.iron_mg,
          vitamin_c_mg: data.sideMacros.vitamin_c_mg,
        };
      }

      const advice: MealAdvice = {
        portionSuggested: data.portionSuggested,
        sideName: data.sideName,
        sideRecipe: data.sideRecipe,
        sideSummary: data.sideSummary,
        reasoning: data.reasoning,
        sideMacros,
      };

      setAiAdvice((s) => ({ ...s, [key]: advice }));
    } catch (e: any) {
      setAiAdviceError((s) => ({
        ...s,
        [key]: e?.message || "Failed to get advice",
      }));
    } finally {
      setAiAdviceLoading((s) => ({ ...s, [key]: false }));
    }
  }

  async function runCustomSideEstimateForMeal(key: string) {
    const state = customSideState[key];
    if (!state || !state.ingredients.trim()) {
      setCustomSideError((prev) => ({
        ...prev,
        [key]: "Add at least one ingredient line for your side.",
      }));
      return;
    }

    const portion = Number.isFinite(state.portion) ? state.portion : 1;
    const clampedPortion = Math.max(0, Math.min(10, portion || 0));

    const lines = state.ingredients
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (!lines.length) {
      setCustomSideError((prev) => ({
        ...prev,
        [key]: "Add at least one ingredient line for your side.",
      }));
      return;
    }

    setCustomSideLoading((prev) => ({ ...prev, [key]: true }));
    setCustomSideError((prev) => ({ ...prev, [key]: null }));
    setCustomSideEstimate((prev) => ({ ...prev, [key]: null }));

    try {
      const data = await estimateRecipeNutrition({
        name: state.name || "Custom side",
        servings: 1,
        ingredients: lines,
      });

      const src = (data.perServing || data.perRecipe || {}) as any;

      const pBase = src.protein_g ?? 0;
      const cBase = src.carbs_g ?? 0;
      const fBase = src.fat_g ?? 0;

      const p = pBase * clampedPortion;
      const c = cBase * clampedPortion;
      const f = fBase * clampedPortion;
      const kcal = kcalFromMacros(p, c, f);

      const sideMacros: SideMacros = {
        kcal,
        protein_g: p,
        carbs_g: c,
        fat_g: f,
        fiber_g: (src.fiber_g ?? 0) * clampedPortion,
        sodium_mg: (src.sodium_mg ?? 0) * clampedPortion,
        calcium_mg: (src.calcium_mg ?? 0) * clampedPortion,
        iron_mg: (src.iron_mg ?? 0) * clampedPortion,
        vitamin_c_mg: (src.vitamin_c_mg ?? 0) * clampedPortion,
      };

      setCustomSideEstimate((prev) => ({
        ...prev,
        [key]: sideMacros,
      }));
    } catch (e: any) {
      setCustomSideError((prev) => ({
        ...prev,
        [key]:
          e?.message || "Failed to estimate your side with AI + USDA.",
      }));
    } finally {
      setCustomSideLoading((prev) => ({ ...prev, [key]: false }));
    }
  }

  /* ---------- Render ---------- */

  const noPlan = planLoaded && !plan;

  if (error) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <Card className="border-none shadow-sm">
          <CardContent className="space-y-3 p-6">
            <h1 className="text-2xl font-semibold">Cooking view</h1>
            <p className="text-sm text-neutral-600">{error}</p>
            <a
              href="/onboarding"
              className="text-sm text-emerald-700 underline"
            >
              Go to onboarding
            </a>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (noPlan) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <Card className="border-none shadow-sm">
          <CardContent className="space-y-4 p-6">
            <h1 className="text-2xl font-semibold">Cooking view</h1>
            <p className="text-sm text-neutral-600">
              No saved 3-day plan found. First build a plan from the{" "}
              <a href="/plan" className="text-emerald-700 underline">
                meal planner
              </a>
              .
            </p>
            <div>
              <Button asChild>
                <a href="/plan">Open meal planner</a>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!plan || !dailyTargets) {
    return null;
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      {/* Header */}
      <Card className="border-none shadow-sm">
        <CardContent className="flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Cooking view</h1>
            <p className="text-sm text-neutral-600">
              Your 3-day plan with exact ingredients, method, AI+USDA
              estimates, and an AI helper to tune portions and suggest sides.
              All AI+USDA calories shown here are derived from macros only
              (4·P + 4·C + 9·F).
            </p>
            <p className="mt-2 text-xs text-neutral-500">
              Plan created on <b>{plan.createdAt || toDateKey()}</b> ·{" "}
              {plan.mealsPerDay} meals per day
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <a href="/plan">Back to planner</a>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Daily targets summary */}
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h2 className="mb-2 text-lg font-semibold">Daily targets</h2>
          <p className="mb-3 text-sm text-neutral-600">
            Adjusted daily macros after personal + auto calibration. Each meal
            should roughly stay within ±10% of its kcal target; each day will
            eventually aim for ±5% of your total kcal once all portions/sides
            are set.
          </p>
          <div className="grid gap-3 text-sm md:grid-cols-4">
            <div className="rounded-md border bg-white p-3">
              <div className="text-xs text-neutral-500">Calories</div>
              <div className="mt-1 text-base font-semibold">
                {dailyTargets.kcal} kcal
              </div>
            </div>
            <div className="rounded-md border bg-white p-3">
              <div className="text-xs text-neutral-500">Protein</div>
              <div className="mt-1 text-base font-semibold">
                {dailyTargets.proteinG} g
              </div>
            </div>
            <div className="rounded-md border bg-white p-3">
              <div className="text-xs text-neutral-500">Carbs</div>
              <div className="mt-1 text-base font-semibold">
                {dailyTargets.carbG} g
              </div>
            </div>
            <div className="rounded-md border bg-white p-3">
              <div className="text-xs text-neutral-500">Fat</div>
              <div className="mt-1 text-base font-semibold">
                {dailyTargets.fatG} g
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Days */}
      {daysWithDetails.map((day) => {
        const isDayOpen = !!expandedDay[day.dayIndex];
        const targetKcal = dailyTargets.kcal;
        const dayKcal = day.summary.kcal;
        const pctDiff =
          targetKcal > 0
            ? Math.round(((dayKcal - targetKcal) / targetKcal) * 100)
            : 0;

        let dayBadgeClass =
          "text-xs rounded-full px-2 py-0.5 border bg-neutral-50 text-neutral-700 border-neutral-200";
        if (day.summary.mealsWithEstimate === 0) {
          dayBadgeClass =
            "text-xs rounded-full px-2 py-0.5 border bg-neutral-50 text-neutral-600 border-dashed border-neutral-300";
        } else if (Math.abs(pctDiff) <= 5) {
          dayBadgeClass =
            "text-xs rounded-full px-2 py-0.5 border bg-emerald-50 text-emerald-800 border-emerald-300";
        } else if (Math.abs(pctDiff) <= 12) {
          dayBadgeClass =
            "text-xs rounded-full px-2 py-0.5 border bg-amber-50 text-amber-800 border-amber-300";
        } else {
          dayBadgeClass =
            "text-xs rounded-full px-2 py-0.5 border bg-red-50 text-red-800 border-red-300";
        }

        return (
          <Card
            key={day.dayIndex}
            className="border border-neutral-200 bg-white shadow-sm"
          >
            <CardContent className="p-4 sm:p-5">
              {/* Day header */}
              <button
                type="button"
                onClick={() => toggleDay(day.dayIndex)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3">
                  {isDayOpen ? (
                    <ChevronDown className="h-4 w-4 text-neutral-500" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-neutral-500" />
                  )}
                  <div>
                    <div className="text-sm font-semibold">
                      {day.label || `Day ${day.dayIndex + 1}`}
                    </div>
                    <div className="mt-0.5 text-xs text-neutral-600">
                      {day.summary.mealsWithEstimate > 0 ? (
                        <>
                          Est. from AI+USDA & portions (incl. sides):{" "}
                          <b>{Math.round(day.summary.kcal)} kcal</b> · P{" "}
                          {Math.round(day.summary.protein_g)} g · C{" "}
                          {Math.round(day.summary.carbs_g)} g · F{" "}
                          {Math.round(day.summary.fat_g)} g
                        </>
                      ) : (
                        <>No AI+USDA estimates yet for this day.</>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className={dayBadgeClass}>
                    {day.summary.mealsWithEstimate === 0
                      ? "No estimates yet"
                      : `Δ ${pctDiff > 0 ? "+" : ""}${pctDiff}% vs daily kcal`}
                  </span>
                  <div className="text-[11px] text-neutral-500">
                    Meals with estimate: {day.summary.mealsWithEstimate}/
                    {plan.mealsPerDay}
                  </div>
                </div>
              </button>

              {/* Day body */}
              {isDayOpen && (
                <div className="mt-4 space-y-4">
                  {day.mealsDetailed.map((m) => {
                    const key = m.key as string;
                    const isMealOpen = !!expandedMeal[key];
                    const recipe = m.recipe as RecipeRow | null;
                    const estOk = m.estimate as RecipeEstimate | null;
                    const estRaw = m.estimateRaw;
                    const macros = m.macros as MealMacros | null;
                    const portion = m.portion as number;
                    const side = m.side as AcceptedSide | null;

                    const ingredientNames = Array.isArray(recipe?.ingredients)
                      ? recipe!.ingredients!
                      : [];
                    const displayIngredients = ingredientNames.map((name) => {
                      const found = findItemForName(
                        recipe?.ingredientItems,
                        name
                      );
                      return buildVerbatimLine(
                        name,
                        found ? found.item : null
                      );
                    });

                    const isUserRecipe =
                      recipe?.sourceDomain === "Your recipe";

                    const rawUntracked =
                      recipe && !isUserRecipe
                        ? computeUntrackedReasons(recipe)
                        : [];
                    const overridesForRecipe = recipe
                      ? ingredientOverrides[recipe.id] || {}
                      : {};
                    const untracked = rawUntracked;

                    const target = m.mealKcalTarget;
                    const currentKcal =
                      (macros?.kcal ?? 0) +
                      (side?.macros?.kcal ?? 0);
                    const mealPctDiff =
                      target && currentKcal
                        ? Math.round(
                            ((currentKcal - target) / target) * 100
                          )
                        : null;

                    let mealBadgeClass =
                      "text-[11px] rounded-full px-2 py-0.5 border bg-neutral-50 text-neutral-700 border-neutral-200";
                    if (!estOk || target == null) {
                      mealBadgeClass =
                        "text-[11px] rounded-full px-2 py-0.5 border bg-neutral-50 text-neutral-600 border-dashed border-neutral-300";
                    } else if (Math.abs(mealPctDiff!) <= 10) {
                      mealBadgeClass =
                        "text-[11px] rounded-full px-2 py-0.5 border bg-emerald-50 text-emerald-800 border-emerald-300";
                    } else if (Math.abs(mealPctDiff!) <= 20) {
                      mealBadgeClass =
                        "text-[11px] rounded-full px-2 py-0.5 border bg-amber-50 text-amber-800 border-amber-300";
                    } else {
                      mealBadgeClass =
                        "text-[11px] rounded-full px-2 py-0.5 border bg-red-50 text-red-800 border-red-300";
                    }

                    const canAdjustPortion = !!estOk;
                    const advice = aiAdvice[key] ?? null;
                    const adviceLoading = !!aiAdviceLoading[key];
                    const adviceError = aiAdviceError[key] ?? null;

                    const macroPreference =
                      macroPrefByMeal[key] ?? "balanced";

                    const customState = customSideState[key] || {
                      name: "",
                      ingredients: "",
                      portion: 1,
                    };
                    const customSide = customSideEstimate[key] ?? null;
                    const customLoading = !!customSideLoading[key];
                    const customError = customSideError[key] ?? null;

                    let combinedTotals: MealMacros | null = null;
                    if (advice && estOk && advice.sideMacros) {
                      const ps = estOk.perServing as any;
                      const pMain =
                        (ps.protein_g ?? 0) * advice.portionSuggested;
                      const cMain =
                        (ps.carbs_g ?? 0) * advice.portionSuggested;
                      const fMain =
                        (ps.fat_g ?? 0) * advice.portionSuggested;

                      const pTotal =
                        pMain + (advice.sideMacros.protein_g ?? 0);
                      const cTotal =
                        cMain + (advice.sideMacros.carbs_g ?? 0);
                      const fTotal =
                        fMain + (advice.sideMacros.fat_g ?? 0);
                      const kcalTotal = kcalFromMacros(
                        pTotal,
                        cTotal,
                        fTotal
                      );

                      combinedTotals = {
                        kcal: kcalTotal,
                        protein_g: pTotal,
                        carbs_g: cTotal,
                        fat_g: fTotal,
                        fiber_g:
                          (ps.fiber_g ?? 0) * advice.portionSuggested +
                          (advice.sideMacros.fiber_g ?? 0),
                        sodium_mg:
                          (ps.sodium_mg ?? 0) *
                            advice.portionSuggested +
                          (advice.sideMacros.sodium_mg ?? 0),
                        calcium_mg:
                          (ps.calcium_mg ?? 0) *
                            advice.portionSuggested +
                          (advice.sideMacros.calcium_mg ?? 0),
                        iron_mg:
                          (ps.iron_mg ?? 0) *
                            advice.portionSuggested +
                          (advice.sideMacros.iron_mg ?? 0),
                        vitamin_c_mg:
                          (ps.vitamin_c_mg ?? 0) *
                            advice.portionSuggested +
                          (advice.sideMacros.vitamin_c_mg ?? 0),
                      };
                    }

                    return (
                      <div
                        key={key}
                        className="rounded-md border border-neutral-200 bg-neutral-50 p-3 sm:p-4"
                      >
                        {/* Meal header */}
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <div className="text-sm font-semibold">
                                Meal {m.mealIndex + 1}
                              </div>
                              {recipe?.sourceDomain && (
                                <span className="text-[11px] rounded-full bg-white px-2 py-0.5 text-neutral-700">
                                  {recipe.sourceDomain}
                                </span>
                              )}
                            </div>

                            <div className="text-sm font-medium text-neutral-900">
                              {recipe?.name ||
                                m.recipeName ||
                                "No recipe chosen"}
                            </div>

                            {(recipe?.url || recipe?.sourceUrl) && (
                              <a
                                href={recipe.url || recipe.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs text-blue-600 underline"
                              >
                                View source
                              </a>
                            )}

                            <div className="text-xs text-neutral-600">
                              {target ? (
                                <>
                                  Target ~{target} kcal{" "}
                                  {estOk && mealPctDiff != null && (
                                    <>
                                      · Est. incl. side{" "}
                                      <b>{currentKcal} kcal</b>{" "}
                                      <span
                                        className={
                                          Math.abs(mealPctDiff) <= 10
                                            ? "text-emerald-700"
                                            : Math.abs(mealPctDiff) <=
                                              20
                                            ? "text-amber-700"
                                            : "text-red-700"
                                        }
                                      >
                                        (Δ{" "}
                                        {mealPctDiff > 0 ? "+" : ""}
                                        {mealPctDiff}%)
                                      </span>
                                    </>
                                  )}
                                </>
                              ) : (
                                <>No per-meal kcal target available.</>
                              )}
                            </div>

                            {macros && (
                              <div className="text-xs text-neutral-700">
                                <span className="font-medium">
                                  Main recipe, current portion
                                  (macros-based kcal):
                                </span>{" "}
                                {macros.kcal} kcal · P{" "}
                                {Math.round(macros.protein_g)} g · C{" "}
                                {Math.round(macros.carbs_g)} g · F{" "}
                                {Math.round(macros.fat_g)} g
                              </div>
                            )}

                            {side && (
                              <div className="text-xs text-neutral-700">
                                <span className="font-medium">
                                  Applied side:
                                </span>{" "}
                                {side.name} · {side.macros.kcal} kcal · P{" "}
                                {Math.round(side.macros.protein_g)} g · C{" "}
                                {Math.round(side.macros.carbs_g)} g · F{" "}
                                {Math.round(side.macros.fat_g)} g
                              </div>
                            )}
                          </div>

                          <div className="flex flex-col items-end gap-2">
                            <span className={mealBadgeClass}>
                              {estOk && target && mealPctDiff != null
                                ? `Δ ${
                                    mealPctDiff! > 0 ? "+" : ""
                                  }${mealPctDiff}% vs meal kcal`
                                : "No estimate yet"}
                            </span>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() => toggleMeal(key)}
                                title={
                                  isMealOpen
                                    ? "Hide ingredients & method"
                                    : "Show ingredients & method"
                                }
                              >
                                {isMealOpen ? (
                                  <Minus className="h-4 w-4" />
                                ) : (
                                  <Plus className="h-4 w-4" />
                                )}
                              </Button>
                              {recipe && (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() =>
                                    runEstimateForRecipe(recipe)
                                  }
                                  disabled={estimating[recipe.id]}
                                  className="h-8"
                                >
                                  <Sparkles className="mr-2 h-4 w-4" />
                                  {estimating[recipe.id]
                                    ? "Estimating…"
                                    : "AI + USDA estimate"}
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Portion control */}
                        <div className="mt-3 rounded-md border border-dashed border-neutral-300 bg-white p-3">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div className="text-xs text-neutral-600">
                              <span className="font-medium">
                                Portion for this meal
                              </span>{" "}
                              (relative to 1 serving from the recipe).
                            </div>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-300 text-sm text-neutral-700 disabled:opacity-40"
                                onClick={() =>
                                  setPortionForKey(
                                    key,
                                    parseFloat(
                                      (portion - 0.25).toFixed(2)
                                    )
                                  )
                                }
                                disabled={!canAdjustPortion}
                              >
                                −
                              </button>
                              <div className="text-sm font-medium tabular-nums">
                                ×{" "}
                                {portion
                                  .toFixed(2)
                                  .replace(/0+$/, "")
                                  .replace(/\.$/, "")}
                              </div>
                              <button
                                type="button"
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-300 text-sm text-neutral-700 disabled:opacity-40"
                                onClick={() =>
                                  setPortionForKey(
                                    key,
                                    parseFloat(
                                      (portion + 0.25).toFixed(2)
                                    )
                                  )
                                }
                                disabled={!canAdjustPortion}
                              >
                                +
                              </button>
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0.25}
                            max={2}
                            step={0.05}
                            value={portion}
                            onChange={(e) =>
                              setPortionForKey(
                                key,
                                parseFloat(e.target.value)
                              )
                            }
                            disabled={!canAdjustPortion}
                            className="mt-2 w-full"
                          />
                          {!canAdjustPortion && (
                            <p className="mt-1 text-[11px] text-neutral-500">
                              Run AI + USDA first to enable portion-based
                              macros.
                            </p>
                          )}
                        </div>

                        {/* AI helper section */}
                        <div className="mt-3 rounded-md border border-sky-200 bg-sky-50 p-3">
                          <div className="flex flex-col gap-2">
                            <div className="text-xs text-sky-900">
                              <span className="font-semibold">
                                AI helper:
                              </span>{" "}
                              choose your macro focus, then either let AI pick a
                              portion + side, or add your own side and still use
                              AI + USDA for macros.
                            </div>

                            {/* Macro preference */}
                            <div className="mt-1 grid gap-2 text-[11px] sm:grid-cols-2">
                              <div className="flex flex-col gap-1">
                                <span className="font-semibold text-sky-900">
                                  Macro focus
                                </span>
                                <select
                                  className="rounded border border-sky-200 bg-white px-2 py-1 text-xs"
                                  value={macroPreference}
                                  onChange={(e) =>
                                    setMacroPrefByMeal((prev) => ({
                                      ...prev,
                                      [key]: e.target.value,
                                    }))
                                  }
                                >
                                  <option value="balanced">
                                    Balanced (default)
                                  </option>
                                  <option value="high_protein">
                                    Higher protein
                                  </option>
                                  <option value="high_carb">
                                    More carbs
                                  </option>
                                  <option value="lower_fat">
                                    Lower fat
                                  </option>
                                </select>
                              </div>
                            </div>

                            {/* Ask AI buttons */}
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 border-sky-400 text-sky-900 hover:bg-sky-100"
                                disabled={!estOk || adviceLoading}
                                onClick={() => {
                                  if (!estOk) return;
                                  runMealAdvice({
                                    key,
                                    dayLabel:
                                      day.label ||
                                      `Day ${day.dayIndex + 1}`,
                                    mealLabel: `Meal ${m.mealIndex + 1}`,
                                    mealName:
                                      recipe?.name ||
                                      m.recipeName ||
                                      "This meal",
                                    mealTargetKcal: target ?? null,
                                    portion,
                                    perServing:
                                      estOk.perServing as PerServing,
                                    macros,
                                    macroPreference,
                                  });
                                }}
                              >
                                {adviceLoading
                                  ? "AI is thinking…"
                                  : "Ask AI: portion + side"}
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-8 text-sky-900"
                                disabled={!estOk || adviceLoading}
                                onClick={() => {
                                  if (!estOk) return;
                                  runMealAdvice({
                                    key,
                                    dayLabel:
                                      day.label ||
                                      `Day ${day.dayIndex + 1}`,
                                    mealLabel: `Meal ${m.mealIndex + 1}`,
                                    mealName:
                                      recipe?.name ||
                                      m.recipeName ||
                                      "This meal",
                                    mealTargetKcal: target ?? null,
                                    portion,
                                    perServing:
                                      estOk.perServing as PerServing,
                                    macros,
                                    macroPreference,
                                  });
                                }}
                              >
                                Refresh side idea
                              </Button>
                            </div>
                          </div>

                          {adviceError && (
                            <p className="mt-2 text-[11px] text-red-700">
                              {adviceError}
                            </p>
                          )}

                          {advice && (
                            <div className="mt-3 space-y-2 text-xs text-sky-950">
                              <div>
                                <span className="font-semibold">
                                  Suggested portion:
                                </span>{" "}
                                ×{" "}
                                {advice.portionSuggested
                                  .toFixed(2)
                                  .replace(/0+$/, "")
                                  .replace(/\.$/, "")}{" "}
                                for the main recipe
                              </div>
                              <div>
                                <span className="font-semibold">
                                  Side idea:
                                </span>{" "}
                                {advice.sideName}
                              </div>
                              <div>
                                <span className="font-semibold">
                                  Tiny recipe:
                                </span>
                                <div className="mt-1 whitespace-pre-wrap">
                                  {advice.sideRecipe}
                                </div>
                              </div>
                              <div>
                                <span className="font-semibold">
                                  Why this helps:
                                </span>{" "}
                                {advice.sideSummary}
                              </div>

                              {advice.sideMacros && (
                                <div className="mt-2 space-y-1">
                                  <div className="font-semibold">
                                    Side macros (macros-based kcal):
                                  </div>
                                  <div>
                                    {advice.sideMacros.kcal} kcal · P{" "}
                                    {Math.round(
                                      advice.sideMacros.protein_g
                                    )}{" "}
                                    g · C{" "}
                                    {Math.round(
                                      advice.sideMacros.carbs_g
                                    )}{" "}
                                    g · F{" "}
                                    {Math.round(
                                      advice.sideMacros.fat_g
                                    )}{" "}
                                    g
                                  </div>
                                  <div className="text-[11px]">
                                    Fiber{" "}
                                    {fmt(
                                      advice.sideMacros.fiber_g,
                                      1
                                    )}{" "}
                                    g · Na{" "}
                                    {fmt(
                                      advice.sideMacros.sodium_mg,
                                      0
                                    )}{" "}
                                    mg · Ca{" "}
                                    {fmt(
                                      advice.sideMacros.calcium_mg,
                                      0
                                    )}{" "}
                                    mg · Fe{" "}
                                    {fmt(
                                      advice.sideMacros.iron_mg,
                                      1
                                    )}{" "}
                                    mg · Vit C{" "}
                                    {fmt(
                                      advice.sideMacros.vitamin_c_mg,
                                      1
                                    )}{" "}
                                    mg
                                  </div>
                                </div>
                              )}

                              {combinedTotals && (
                                <div className="mt-2 space-y-1 rounded border border-sky-200 bg-sky-100 p-2 text-xs">
                                  <div className="font-semibold">
                                    Total if you accept this
                                    (main @ suggested portion + side):
                                  </div>
                                  <div>
                                    {combinedTotals.kcal} kcal · P{" "}
                                    {Math.round(
                                      combinedTotals.protein_g
                                    )}{" "}
                                    g · C{" "}
                                    {Math.round(
                                      combinedTotals.carbs_g
                                    )}{" "}
                                    g · F{" "}
                                    {Math.round(
                                      combinedTotals.fat_g
                                    )}{" "}
                                    g
                                  </div>
                                  <div className="text-[11px]">
                                    Fiber{" "}
                                    {fmt(
                                      combinedTotals.fiber_g,
                                      1
                                    )}{" "}
                                    g · Na{" "}
                                    {fmt(
                                      combinedTotals.sodium_mg,
                                      0
                                    )}{" "}
                                    mg · Ca{" "}
                                    {fmt(
                                      combinedTotals.calcium_mg,
                                      0
                                    )}{" "}
                                    mg · Fe{" "}
                                    {fmt(
                                      combinedTotals.iron_mg,
                                      1
                                    )}{" "}
                                    mg · Vit C{" "}
                                    {fmt(
                                      combinedTotals.vitamin_c_mg,
                                      1
                                    )}{" "}
                                    mg
                                  </div>
                                </div>
                              )}

                              <div className="mt-2 flex flex-wrap gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 px-3"
                                  onClick={() => {
                                    // Apply suggestion: set portion + side
                                    setPortionForKey(
                                      key,
                                      advice.portionSuggested
                                    );
                                    if (advice.sideMacros) {
                                      setSideByMeal((prev) => ({
                                        ...prev,
                                        [key]: {
                                          name: advice.sideName,
                                          recipe: advice.sideRecipe,
                                          macros: advice.sideMacros!,
                                        },
                                      }));
                                    }
                                  }}
                                >
                                  Apply suggestion
                                </Button>
                                {side && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-3"
                                    onClick={() => {
                                      setSideByMeal((prev) => ({
                                        ...prev,
                                        [key]: null,
                                      }));
                                    }}
                                  >
                                    Remove applied side
                                  </Button>
                                )}
                              </div>

                              <div className="text-[11px] text-sky-900/80">
                                {advice.reasoning}
                              </div>
                            </div>
                          )}

                          {/* Custom side block */}
                          <div className="mt-4 rounded-md border border-sky-100 bg-white/70 p-3 text-[11px] text-sky-900">
                            <div className="mb-2 font-semibold">
                              Or add your own side
                            </div>
                            <div className="grid gap-2 sm:grid-cols-3">
                              <div className="flex flex-col gap-1">
                                <label className="text-[11px]">
                                  Side name
                                </label>
                                <input
                                  type="text"
                                  className="h-7 rounded border border-sky-200 bg-white px-2 text-[11px] outline-none"
                                  value={customState.name}
                                  onChange={(e) =>
                                    setCustomSideField(
                                      key,
                                      "name",
                                      e.target.value
                                    )
                                  }
                                  placeholder="e.g., 1 roti, salad"
                                />
                              </div>
                              <div className="flex flex-col gap-1 sm:col-span-2">
                                <label className="text-[11px]">
                                  Ingredients (one per line, like recipes)
                                </label>
                                <textarea
                                  className="min-h-[60px] rounded border border-sky-200 bg-white px-2 py-1 text-[11px] outline-none"
                                  value={customState.ingredients}
                                  onChange={(e) =>
                                    setCustomSideField(
                                      key,
                                      "ingredients",
                                      e.target.value
                                    )
                                  }
                                  placeholder={
                                    "e.g.\n60 g boiled potato\n1 tsp olive oil"
                                  }
                                />
                              </div>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-3">
                              <div className="flex items-center gap-1">
                                <span>Side portion</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={10}
                                  step={0.1}
                                  className="h-7 w-16 rounded border border-sky-200 bg-white px-1 text-[11px] outline-none"
                                  value={customState.portion}
                                  onChange={(e) =>
                                    setCustomSideField(
                                      key,
                                      "portion",
                                      e.target.value
                                    )
                                  }
                                />
                                <span className="text-[10px] text-sky-800">
                                  scale 0.0–10.0 (relative to 1x base)
                                </span>
                              </div>

                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 border-sky-400 text-sky-900 hover:bg-sky-100"
                                disabled={customLoading}
                                onClick={() =>
                                  runCustomSideEstimateForMeal(key)
                                }
                              >
                                {customLoading
                                  ? "Estimating your side…"
                                  : "AI + USDA for my side"}
                              </Button>
                            </div>

                            {customError && (
                              <p className="mt-1 text-[11px] text-red-700">
                                {customError}
                              </p>
                            )}

                            {customSide && (
                              <div className="mt-2 space-y-1 text-[11px]">
                                <div className="font-semibold">
                                  Your side (macros-based kcal):
                                </div>
                                <div>
                                  {customSide.kcal} kcal · P{" "}
                                  {fmt(customSide.protein_g, 1)} g · C{" "}
                                  {fmt(customSide.carbs_g, 1)} g · F{" "}
                                  {fmt(customSide.fat_g, 1)} g
                                </div>
                                <div>
                                  Fiber {fmt(customSide.fiber_g, 1)} g · Na{" "}
                                  {fmt(customSide.sodium_mg, 0)} mg · Ca{" "}
                                  {fmt(customSide.calcium_mg, 0)} mg · Fe{" "}
                                  {fmt(customSide.iron_mg, 1)} mg · Vit C{" "}
                                  {fmt(customSide.vitamin_c_mg, 1)} mg
                                </div>
                                <div className="mt-2 flex flex-wrap gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    className="h-7 px-3"
                                    onClick={() => {
                                      setSideByMeal((prev) => ({
                                        ...prev,
                                        [key]: {
                                          name:
                                            customState.name ||
                                            "Custom side",
                                          recipe:
                                            customState.ingredients,
                                          macros: customSide,
                                        },
                                      }));
                                    }}
                                  >
                                    Apply my side to this meal
                                  </Button>
                                  {side && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-3"
                                      onClick={() => {
                                        setSideByMeal((prev) => ({
                                          ...prev,
                                          [key]: null,
                                        }));
                                      }}
                                    >
                                      Remove applied side
                                    </Button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Meal body (ingredients + method + AI+USDA breakdown) */}
                        {isMealOpen && (
                          <div className="mt-3 space-y-4 rounded-md border bg-white p-3 sm:p-4">
                            {/* Ingredients + method */}
                            <div className="grid gap-4 md:grid-cols-2">
                              <div>
                                <h4 className="mb-2 text-sm font-semibold">
                                  Ingredients
                                </h4>
                                {displayIngredients.length > 0 ? (
                                  <ul className="list-disc space-y-1 pl-5 text-sm">
                                    {displayIngredients.map(
                                      (line, idx) => (
                                        <li key={idx}>{line}</li>
                                      )
                                    )}
                                  </ul>
                                ) : (
                                  <p className="text-sm text-neutral-600">
                                    Ingredients not available.
                                  </p>
                                )}

                                {!!untracked.length && (
                                  <div className="mt-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                                    <div className="mb-1 font-medium">
                                      Untracked / manual portions:
                                    </div>
                                    <p className="mb-1 text-[11px]">
                                      Add grams for any items you know. We will
                                      use these in the next AI + USDA estimate
                                      for more accurate macros.
                                    </p>
                                    <ul className="space-y-1 pl-1">
                                      {untracked.map((u, i) => {
                                        const override =
                                          overridesForRecipe[u.name];
                                        return (
                                          <li key={i}>
                                            <div className="flex flex-col gap-1">
                                              <div>
                                                <span className="font-medium">
                                                  {u.name}
                                                </span>
                                                <span className="ml-1 text-[11px] text-amber-900">
                                                  ({u.reason})
                                                </span>
                                              </div>
                                              <div className="flex items-center gap-1">
                                                <input
                                                  type="number"
                                                  min={0}
                                                  className="h-6 w-16 rounded border border-amber-300 bg-amber-50 px-1 text-[11px] text-amber-900 outline-none"
                                                  value={
                                                    override === undefined
                                                      ? ""
                                                      : String(override)
                                                  }
                                                  onChange={(e) => {
                                                    const v = e.target.value;
                                                    const num = Number(v);
                                                    setOverrideForIngredient(
                                                      recipe?.id || "",
                                                      u.name,
                                                      v === ""
                                                        ? null
                                                        : num
                                                    );
                                                  }}
                                                />
                                                <span className="text-[11px]">
                                                  g
                                                </span>
                                                {override !== undefined &&
                                                  override > 0 && (
                                                    <span className="ml-1 text-[11px] text-emerald-700">
                                                      will use {override} g
                                                      next estimate
                                                    </span>
                                                  )}
                                              </div>
                                            </div>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                    {recipe && (
                                      <div className="mt-2 flex justify-end">
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          className="h-7 px-2 text-[11px]"
                                          disabled={estimating[recipe.id]}
                                          onClick={() =>
                                            runEstimateForRecipe(recipe)
                                          }
                                        >
                                          <Sparkles className="mr-1 h-3 w-3" />
                                          Re-run AI + USDA
                                        </Button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div>
                                <h4 className="mb-2 text-sm font-semibold">
                                  Method
                                </h4>
                                {recipe ? (
                                  renderInstructionsExact(recipe)
                                ) : (
                                  <p className="text-sm text-neutral-600">
                                    No method available. Go back to the
                                    planner and re-select this meal.
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* AI+USDA detail */}
                            {estRaw && "error" in estRaw && (
                              <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
                                {(estRaw as any).error}
                              </div>
                            )}

                            {estOk && (
                              <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                  <h4 className="text-sm font-semibold">
                                    AI + USDA breakdown
                                  </h4>
                                  {!!estOk.warn?.length && (
                                    <div className="text-xs text-amber-700">
                                      {estOk.warn.join(" ")}
                                    </div>
                                  )}
                                </div>

                                {(() => {
                                  const pr = estOk.perRecipe || {};
                                  const ps = estOk.perServing || {};

                                  const perRecipeP = (pr as any).protein_g ?? 0;
                                  const perRecipeC = (pr as any).carbs_g ?? 0;
                                  const perRecipeF = (pr as any).fat_g ?? 0;
                                  const perRecipeKcal = kcalFromMacros(
                                    perRecipeP,
                                    perRecipeC,
                                    perRecipeF
                                  );

                                  const mainP =
                                    macros?.protein_g ??
                                    ((ps as any).protein_g ?? 0) * portion;
                                  const mainC =
                                    macros?.carbs_g ??
                                    ((ps as any).carbs_g ?? 0) * portion;
                                  const mainF =
                                    macros?.fat_g ??
                                    ((ps as any).fat_g ?? 0) * portion;

                                  const sideP =
                                    side?.macros?.protein_g ?? 0;
                                  const sideC =
                                    side?.macros?.carbs_g ?? 0;
                                  const sideF =
                                    side?.macros?.fat_g ?? 0;

                                  const chosenP = mainP + sideP;
                                  const chosenC = mainC + sideC;
                                  const chosenF = mainF + sideF;
                                  const chosenKcal = kcalFromMacros(
                                    chosenP,
                                    chosenC,
                                    chosenF
                                  );

                                  const fiberTotal =
                                    (macros?.fiber_g ?? 0) +
                                    (side?.macros?.fiber_g ?? 0);
                                  const sodiumTotal =
                                    (macros?.sodium_mg ?? 0) +
                                    (side?.macros?.sodium_mg ?? 0);
                                  const calciumTotal =
                                    (macros?.calcium_mg ?? 0) +
                                    (side?.macros?.calcium_mg ?? 0);
                                  const ironTotal =
                                    (macros?.iron_mg ?? 0) +
                                    (side?.macros?.iron_mg ?? 0);
                                  const vitCTotal =
                                    (macros?.vitamin_c_mg ?? 0) +
                                    (side?.macros?.vitamin_c_mg ?? 0);

                                  return (
                                    <div className="grid gap-3 text-sm md:grid-cols-3">
                                      {/* Per recipe, macros-based kcal */}
                                      <div className="rounded-md border bg-neutral-50 p-3">
                                        <div className="text-xs text-neutral-500">
                                          Per recipe (macros-based)
                                        </div>
                                        <div className="mt-1 text-sm font-medium">
                                          {perRecipeKcal} kcal
                                        </div>
                                        <div className="text-xs">
                                          P {fmt(perRecipeP, 1)} g · C{" "}
                                          {fmt(perRecipeC, 1)} g · F{" "}
                                          {fmt(perRecipeF, 1)} g
                                        </div>
                                      </div>

                                      {/* Chosen portion kcal (main + side), macros-based */}
                                      <div className="rounded-md border bg-neutral-50 p-3">
                                        <div className="text-xs text-neutral-500">
                                          Chosen portion (main + side)
                                        </div>
                                        <div className="mt-1 text-sm font-medium">
                                          {chosenKcal} kcal
                                        </div>
                                        <div className="text-xs">
                                          P {fmt(chosenP, 1)} g · C{" "}
                                          {fmt(chosenC, 1)} g · F{" "}
                                          {fmt(chosenF, 1)} g
                                        </div>
                                      </div>

                                      {/* Micros for chosen portion */}
                                      <div className="rounded-md border bg-neutral-50 p-3">
                                        <div className="text-xs text-neutral-500">
                                          Micros (chosen portion)
                                        </div>
                                        <div className="mt-1 text-xs">
                                          Fiber {fmt(fiberTotal, 1)} g
                                        </div>
                                        <div className="text-xs">
                                          Na {fmt(sodiumTotal, 0)} mg · Ca{" "}
                                          {fmt(calciumTotal, 0)} mg
                                        </div>
                                        <div className="text-xs">
                                          Fe {fmt(ironTotal, 1)} mg · Vit C{" "}
                                          {fmt(vitCTotal, 1)} mg
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })()}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}

      {/* Placeholder if recipes haven’t loaded yet */}
      {!recipesLoaded && (
        <Card className="border-none shadow-sm">
          <CardContent className="p-4 text-sm text-neutral-600">
            Loading recipe details…
          </CardContent>
        </Card>
      )}
    </div>
  );
}
