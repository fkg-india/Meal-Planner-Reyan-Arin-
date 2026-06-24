
"use client";

import { Suspense } from "react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Plus, Minus, Sparkles } from "lucide-react";
import {
  estimateRecipeNutrition,
  type RecipeEstimate,
} from "@/lib/recipes";
import { getUserItem, setUserItem } from "@/lib/store";
import { computeTargets, type Profile } from "@/lib/nutrition";
import { equalSplit, total, type Dist } from "@/lib/distribution";

/** Shapes we might see in recipes-estimated.json */
type Per100 = {
  kcal?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
};
type PerServing = Per100 & { grams?: number };

type IngredientItem = {
  grams?: number | string;
  unit?: string;
  quantity?: number | string;
  notes?: string;
};

type Ingredient = string; // in your file, `ingredients` is an array of names

type InstructionBlock = { heading?: string; instructions?: string };

type RecipeRow = {
  id: string;
  name: string;
  url?: string;
  sourceUrl?: string;
  sourceDomain?: string;
  per100g?: Per100;
  perServing?: PerServing;

  /** Verbatim fields from your compiled JSON */
  ingredients?: Ingredient[]; // array of names
  ingredientItems?: Record<string, IngredientItem>; // details keyed by name (case may vary)
  instructions?: string | string[] | InstructionBlock[];
  instructionsText?: string;
  mealTypes?: string[];
};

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
  portionSuggested: number; // main recipe portion (relative to 1 serving)
  sideName: string;
  sideRecipe: string;
  sideSummary: string;
  reasoning: string;
  sideMacros?: SideMacros; // macros for the suggested side only
};

type AcceptedSide = {
  name: string;
  recipe: string;
  macros: SideMacros;
};

/** User recipes saved from /recipes/custom */
type UserRecipe = {
  id: string;
  name: string;
  servings: number;
  ingredientsLines: string[];
  instructions: string;
  estimate: RecipeEstimate;
  createdAt: string; // YYYY-MM-DD
  createdByName?: string | null;
};

type CustomSideState = {
  name: string;
  ingredients: string;
  portion: number; // 0.0 – 10.0
};

const fmt = (n?: number, d = 0) =>
  typeof n === "number" ? n.toFixed(d) : (0).toFixed(d);

/* ---------------- shared helpers ---------------- */

function has(v: unknown): boolean {
  return !(v === undefined || v === null || v === "" || v === "NA");
}

/** kcal derived from macros (the canonical kcal everywhere we show numbers) */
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
  parts.push(name); // keep original display name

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
      <ol className="list-decimal space-y-1 pl-5 text-sm">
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
      <div className="space-y-3 text-sm">
        {blocks.map((b, i) => (
          <div key={i}>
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

    // If none of grams/qty/unit is good, we can’t quantify it
    if (!gramsOk && !(qtyOk && unitOk)) {
      out.push({ name, reason: "serving size not known" });
    }
  }

  return out;
}

/** --------- Same calorie calibration as dashboard/plan/cook --------- */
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

/* ---------------- Component ---------------- */

function RecipesPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [rows, setRows] = useState<RecipeRow[]>([]);
  const [userRecipes, setUserRecipes] = useState<UserRecipe[]>([]);
  const [q, setQ] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"ashoka" | "user">(
    "ashoka"
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [estimating, setEstimating] = useState<Record<string, boolean>>({});
  const [estimates, setEstimates] = useState<
    Record<string, RecipeEstimate | { error: string } | null>
  >({});

  // Profile + daily targets
  const [profile, setProfile] = useState<Profile | null>(null);
  const [dailyTargets, setDailyTargets] = useState<{
    kcal: number;
    proteinG: number;
    carbG: number;
    fatG: number;
  } | null>(null);
  const [perMealKcal, setPerMealKcal] = useState<number[]>([]);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Portion per recipe (applies to both Ashoka + user recipes by id)
  const [portionByRecipe, setPortionByRecipe] = useState<
    Record<string, number>
  >({});

  // Ingredient grams overrides for untracked ingredients (Ashoka recipes only)
  const [ingredientOverrides, setIngredientOverrides] = useState<
    Record<string, Record<string, number>>
  >({});

  // AI helper state (per recipe, Ashoka recipes only)
  const [aiAdvice, setAiAdvice] = useState<
    Record<string, MealAdvice | null>
  >({});
  const [aiAdviceLoading, setAiAdviceLoading] = useState<
    Record<string, boolean>
  >({});
  const [aiAdviceError, setAiAdviceError] = useState<
    Record<string, string | null>
  >({});
  const [macroPrefByRecipe, setMacroPrefByRecipe] = useState<
    Record<string, string>
  >({});
  const [sideByRecipe, setSideByRecipe] = useState<
    Record<string, AcceptedSide | null>
  >({});

  // Custom side state per recipe (Ashoka recipes)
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

  // Planner slot selection for hand-off back to /plan
  const [activeDayIndex, setActiveDayIndex] = useState<number | null>(
    null
  );
  const [activeMealIndex, setActiveMealIndex] = useState<number | null>(
    null
  );

  /* ---------- Load profile + daily targets + per-meal kcal ---------- */
  useEffect(() => {
    try {
      const p = getUserItem<Profile>("profile");
      if (!p) {
        setProfileError(
          "No profile found. Daily targets are hidden. Please complete onboarding."
        );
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
      setProfileError(
        "Could not read your saved profile. Daily targets may be off. You can redo onboarding."
      );
    }
  }, []);

  const mealsPerDayFromProfile = profile?.mealsPerDay ?? 3;

  /* ---------- Pre-fill Day/Meal from query (?day=&meal=) ---------- */
  useEffect(() => {
    const dayParam = searchParams.get("day");
    const mealParam = searchParams.get("meal");

    if (dayParam !== null) {
      const d = Number(dayParam);
      if (Number.isFinite(d) && d >= 0 && d < 3) {
        setActiveDayIndex(d);
      }
    }
    if (mealParam !== null) {
      const m = Number(mealParam);
      if (
        Number.isFinite(m) &&
        m >= 0 &&
        m < (profile?.mealsPerDay ?? 3)
      ) {
        setActiveMealIndex(m);
      }
    }
  }, [searchParams, profile?.mealsPerDay]);

  /* ---------- Respect ?source=user to open Your recipes tab ---------- */
  useEffect(() => {
    const sourceParam = searchParams.get("source");
    if (sourceParam === "user") {
      setSourceFilter("user");
    }
  }, [searchParams]);

  /* ---------- Load recipes-estimated.json (Ashoka recipes) ---------- */
  useEffect(() => {
    let alive = true;
    fetch("/data/recipes-estimated.json", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        const items: RecipeRow[] = Array.isArray(data?.items)
          ? data.items
          : data;
        setRows(items || []);
      })
      .catch(() => setRows([]));
    return () => {
      alive = false;
    };
  }, []);

  /* ---------- Load user recipes ---------- */
  useEffect(() => {
    try {
      const saved = getUserItem<UserRecipe[]>("userRecipes.v1") ?? [];
      setUserRecipes(saved);
    } catch {
      setUserRecipes([]);
    }
  }, []);

  /* ---------- Load saved portions ---------- */
  useEffect(() => {
    try {
      const saved = getUserItem<Record<string, number>>(
        "recipes.portions"
      );
      if (saved && typeof saved === "object") {
        setPortionByRecipe(saved);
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
          "recipes.ingredientOverrides"
        );
      if (saved && typeof saved === "object") {
        setIngredientOverrides(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  const setPortionForRecipe = (id: string, value: number) => {
    const clamped = Math.min(2, Math.max(0.25, value || 0));
    setPortionByRecipe((prev) => {
      const next = { ...prev, [id]: clamped };
      setUserItem("recipes.portions", next);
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
      setUserItem("recipes.ingredientOverrides", next);
      return next;
    });
  };

  const setCustomSideField = (
    id: string,
    field: keyof CustomSideState,
    value: string | number
  ) => {
    setCustomSideState((prev) => {
      const current = prev[id] || {
        name: "",
        ingredients: "",
        portion: 1,
      };
      let nextVal: string | number = value;
      if (field === "portion") {
        const num = Number(value);
        const clamped = isNaN(num)
          ? 0
          : Math.max(0, Math.min(10, num));
        nextVal = clamped;
      }
      return {
        ...prev,
        [id]: {
          ...current,
          [field]: nextVal,
        },
      };
    });
  };

  /* ---------- Edit / Delete handlers for USER recipes ---------- */

  function handleEditUserRecipe(id: string) {
    router.push(`/recipes/custom?editId=${encodeURIComponent(id)}`);
  }

  function handleDeleteUserRecipe(id: string) {
    const ok = window.confirm(
      "Are you sure you want to delete this recipe? This cannot be undone."
    );
    if (!ok) return;

    // 1) Remove from saved user recipes
    setUserRecipes((prev) => {
      const next = prev.filter((r) => r.id !== id);
      setUserItem("userRecipes.v1", next);
      return next;
    });

    // 2) Remove any saved portion for this recipe
    setPortionByRecipe((prev) => {
      if (!prev || !(id in prev)) return prev;
      const { [id]: _, ...rest } = prev;
      setUserItem("recipes.portions", rest);
      return rest;
    });

    // 3) Remove any applied side info for this recipe
    setSideByRecipe((prev) => {
      if (!prev || !(id in prev)) return prev;
      const { [id]: _, ...rest } = prev;
      return rest;
    });

    // 4) Collapse details if open
    setExpanded((prev) => {
      if (!prev[id]) return prev;
      const { [id]: _, ...rest } = prev;
      return rest;
    });
  }

  /* ---------- Filtered lists ---------- */

  const ashokaFiltered = useMemo(() => {
    const qlc = q.trim().toLowerCase();
    return rows
      .filter(
        (r) =>
          !qlc ||
          r.name?.toLowerCase().includes(qlc) ||
          r.sourceDomain?.toLowerCase().includes(qlc)
      )
      .slice(0, 300);
  }, [rows, q]);

  const userFiltered = useMemo(() => {
    const qlc = q.trim().toLowerCase();
    return userRecipes.filter((u) => {
      if (!qlc) return true;
      const inName = u.name.toLowerCase().includes(qlc);
      const inIngredients = u.ingredientsLines?.some((line) =>
        line.toLowerCase().includes(qlc)
      );
      return inName || inIngredients;
    });
  }, [userRecipes, q]);

  const toggle = (id: string) =>
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  async function runEstimate(r: RecipeRow) {
    const names = Array.isArray(r.ingredients) ? r.ingredients : [];
    const overridesForRecipe = ingredientOverrides[r.id] || {};

    const lines = names.map((name) => {
      const overrideGrams = overridesForRecipe[name];
      const found = findItemForName(r.ingredientItems, name);

      let item: IngredientItem | null = found ? { ...found.item } : null;

      if (
        overrideGrams !== undefined &&
        !Number.isNaN(overrideGrams) &&
        overrideGrams > 0
      ) {
        item = item
          ? { ...item, grams: overrideGrams }
          : { grams: overrideGrams };
      }

      return buildVerbatimLine(name, item);
    });

    if (!lines.length) {
      setEstimates((s) => ({
        ...s,
        [r.id]: { error: "No ingredients available for this recipe." },
      }));
      return;
    }

    setEstimating((s) => ({ ...s, [r.id]: true }));
    setEstimates((s) => ({ ...s, [r.id]: null }));
    try {
      const data = await estimateRecipeNutrition({
        name: r.name,
        servings: undefined,
        ingredients: lines,
      });
      setEstimates((s) => ({ ...s, [r.id]: data }));
      if (!expanded[r.id]) toggle(r.id);
    } catch (e: any) {
      setEstimates((s) => ({
        ...s,
        [r.id]: {
          error: e?.message || "Failed to estimate",
        },
      }));
      if (!expanded[r.id]) toggle(r.id);
    } finally {
      setEstimating((s) => ({ ...s, [r.id]: false }));
    }
  }

  async function runCustomSideEstimateForRecipe(id: string) {
    const state = customSideState[id];
    if (!state || !state.ingredients.trim()) {
      setCustomSideError((prev) => ({
        ...prev,
        [id]: "Add at least one ingredient line for your side.",
      }));
      return;
    }

    const portionRaw = Number(state.portion);
    const portion = Math.max(
      0,
      Math.min(10, Number.isFinite(portionRaw) ? portionRaw : 0)
    );

    const lines = state.ingredients
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (!lines.length) {
      setCustomSideError((prev) => ({
        ...prev,
        [id]: "Add at least one ingredient line for your side.",
      }));
      return;
    }

    setCustomSideLoading((prev) => ({ ...prev, [id]: true }));
    setCustomSideError((prev) => ({ ...prev, [id]: null }));
    setCustomSideEstimate((prev) => ({ ...prev, [id]: null }));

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

      const p = pBase * portion;
      const c = cBase * portion;
      const f = fBase * portion;
      const kcal = kcalFromMacros(p, c, f);

      const sideMacros: SideMacros = {
        kcal,
        protein_g: p,
        carbs_g: c,
        fat_g: f,
        fiber_g: (src.fiber_g ?? 0) * portion,
        sodium_mg: (src.sodium_mg ?? 0) * portion,
        calcium_mg: (src.calcium_mg ?? 0) * portion,
        iron_mg: (src.iron_mg ?? 0) * portion,
        vitamin_c_mg: (src.vitamin_c_mg ?? 0) * portion,
      };

      setCustomSideEstimate((prev) => ({
        ...prev,
        [id]: sideMacros,
      }));
    } catch (e: any) {
      setCustomSideError((prev) => ({
        ...prev,
        [id]:
          e?.message || "Failed to estimate your side with AI + USDA.",
      }));
    } finally {
      setCustomSideLoading((prev) => ({ ...prev, [id]: false }));
    }
  }

  async function runMealAdviceForRecipe(opts: {
    recipe: RecipeRow;
    est: RecipeEstimate;
    macros: MealMacros | null;
    portion: number;
    macroPreference: string;
  }) {
    const { recipe, est, macros, portion, macroPreference } = opts;

    if (!dailyTargets || !profile) return;

    const key = recipe.id;
    const mealsPerDay = profile.mealsPerDay ?? 3;
    const mealTargetKcal =
      mealsPerDay > 0
        ? Math.round(dailyTargets.kcal / mealsPerDay)
        : dailyTargets.kcal;

    setAiAdviceLoading((s) => ({ ...s, [key]: true }));
    setAiAdviceError((s) => ({ ...s, [key]: null }));

    try {
      const res = await fetch("/api/cooking/advice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealName: recipe.name,
          dayLabel: "Recipes",
          mealLabel: "This recipe",
          mealTargetKcal,
          dailyTargets,
          currentPortion: portion,
          perServing: est.perServing,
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

      const sideProtein = data.sideMacros?.protein_g ?? 0;
      const sideCarbs = data.sideMacros?.carbs_g ?? 0;
      const sideFat = data.sideMacros?.fat_g ?? 0;
      const sideKcal = kcalFromMacros(sideProtein, sideCarbs, sideFat);

      const advice: MealAdvice = {
        portionSuggested: data.portionSuggested,
        sideName: data.sideName,
        sideRecipe: data.sideRecipe,
        sideSummary: data.sideSummary,
        reasoning: data.reasoning,
        sideMacros: data.sideMacros
          ? {
              kcal: sideKcal,
              protein_g: sideProtein,
              carbs_g: sideCarbs,
              fat_g: sideFat,
              fiber_g: data.sideMacros.fiber_g,
              sodium_mg: data.sideMacros.sodium_mg,
              calcium_mg: data.sideMacros.calcium_mg,
              iron_mg: data.sideMacros.iron_mg,
              vitamin_c_mg: data.sideMacros.vitamin_c_mg,
            }
          : undefined,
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

  function handleUseForPlannerGeneric(id: string, name: string) {
    if (activeDayIndex == null || activeMealIndex == null) {
      alert("Pick a Day and Meal in the planner section at the top first.");
      return;
    }

    setUserItem("planner.fromRecipes", {
      dayIndex: activeDayIndex,
      mealIndex: activeMealIndex,
      recipeId: id,
      recipeName: name,
    });

    window.location.href = "/plan";
  }

  const avgMealTarget =
    dailyTargets && profile
      ? Math.round(
          dailyTargets.kcal / Math.max(1, profile.mealsPerDay ?? 3)
        )
      : null;

  const showingAshoka = sourceFilter === "ashoka";

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">
          Recipes view (exact recipe → AI + USDA)
        </h1>
        <p className="text-sm text-neutral-600">
          See your daily targets at the top, then explore{" "}
          <span className="font-medium">Recipes by Ashoka</span> or your{" "}
          <span className="font-medium">own saved recipes</span> with AI + USDA
          macros, portions and planner integration. All kcal shown in the
          AI+USDA cards are from macros only (4·P + 4·C + 9·F).
        </p>
        <div className="pt-2">
          <Button
            asChild
            className="h-11 rounded-full bg-black px-6 text-sm font-medium text-white hover:bg-neutral-900"
          >
            <a href="/recipes/custom">Create your own recipe</a>
          </Button>
        </div>
      </header>

      {/* Profile / daily target summary */}
      {profileError && (
        <Card className="border-none shadow-sm">
          <CardContent className="space-y-2 p-4 text-sm text-neutral-700">
            <p>{profileError}</p>
            <a href="/onboarding" className="text-emerald-700 underline">
              Go to onboarding
            </a>
          </CardContent>
        </Card>
      )}

      {dailyTargets && (
        <Card className="border-none shadow-sm">
          <CardContent className="space-y-3 p-6">
            <h2 className="text-lg font-semibold">Your daily targets</h2>
            <p className="text-sm text-neutral-600">
              These are the same adjusted targets used in your dashboard,
              planner, and cooking view. Use them as context when choosing
              recipes and portions.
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

            <div className="mt-3 grid gap-3 text-xs md:grid-cols-2">
              <div>
                <div className="font-medium text-neutral-800">
                  Per-meal kcal split
                </div>
                <p className="mt-1 text-neutral-600">
                  {perMealKcal.length
                    ? perMealKcal
                        .map((k, i) => `Meal ${i + 1}: ${k} kcal`)
                        .join(" · ")
                    : "We’ll default to an equal split if you haven’t set a distribution."}
                </p>
              </div>
              <div>
                <div className="font-medium text-neutral-800">
                  Average per meal target
                </div>
                <p className="mt-1 text-neutral-600">
                  {avgMealTarget
                    ? `Roughly ${avgMealTarget} kcal per meal if you spread your intake evenly.`
                    : "Complete onboarding to see average per-meal targets."}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Controls */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="grid gap-2">
          <Label>Search</Label>
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g., chicken, paneer, biryani…"
          />
        </div>

        <div className="grid gap-2">
          <Label>Recipe source</Label>
          <Select
            value={sourceFilter}
            onValueChange={(v) =>
              setSourceFilter(v as "ashoka" | "user")
            }
          >
            <SelectTrigger>
              <SelectValue placeholder="Select recipes source" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ashoka">Recipes by Ashoka</SelectItem>
              <SelectItem value="user">Your recipes</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Planner slot selection */}
        <div className="grid gap-2">
          <Label>Send to meal planner (optional)</Label>
          <div className="grid grid-cols-2 gap-2">
            <Select
              value={
                activeDayIndex != null ? String(activeDayIndex) : "unset"
              }
              onValueChange={(v) => {
                if (v === "unset") setActiveDayIndex(null);
                else setActiveDayIndex(Number(v));
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Day" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unset">None</SelectItem>
                {[0, 1, 2].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    Day {d + 1}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={
                activeMealIndex != null ? String(activeMealIndex) : "unset"
              }
              onValueChange={(v) => {
                if (v === "unset") setActiveMealIndex(null);
                else setActiveMealIndex(Number(v));
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Meal" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unset">None</SelectItem>
                {Array.from({ length: mealsPerDayFromProfile }).map(
                  (_, i) => (
                    <SelectItem key={i} value={String(i)}>
                      Meal {i + 1}
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
          </div>
          <p className="text-[11px] text-neutral-500">
            Pick a Day + Meal. Then click “Use for planner” on any recipe to
            send it back into that slot.
          </p>
        </div>
      </div>

      {/* List */}
      <div className="grid gap-4">
        {/* ---------- ASHOKA RECIPES ---------- */}
        {showingAshoka &&
          ashokaFiltered.map((r) => {
            const isOpen = !!expanded[r.id];
            const est = estimates[r.id];
            const estOk =
              est && !("error" in est)
                ? (est as RecipeEstimate)
                : null;
            const estRaw = est || null;

            const names = Array.isArray(r.ingredients)
              ? r.ingredients
              : [];
            const displayIngredients = names.map((name) => {
              const found = findItemForName(r.ingredientItems, name);
              return buildVerbatimLine(
                name,
                found ? found.item : null
              );
            });

            const untracked = computeUntrackedReasons(r);
            const overridesForRecipe =
              ingredientOverrides[r.id] || {};

            const portion = portionByRecipe[r.id] ?? 1;

            let macros: MealMacros | null = null;
            let perRecipeKcal: number | null = null;

            if (estOk && estOk.perServing) {
              const ps: any = estOk.perServing;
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

              const pr: any = estOk.perRecipe || {};
              const perRecipeP = pr.protein_g ?? 0;
              const perRecipeC = pr.carbs_g ?? 0;
              const perRecipeF = pr.fat_g ?? 0;
              perRecipeKcal = kcalFromMacros(
                perRecipeP,
                perRecipeC,
                perRecipeF
              );
            }

            const side = sideByRecipe[r.id] ?? null;

            const currentKcal =
              (macros?.kcal ?? 0) + (side?.macros?.kcal ?? 0);

            const mealTargetKcal = avgMealTarget;
            const mealPctDiff =
              mealTargetKcal && currentKcal
                ? Math.round(
                    ((currentKcal - mealTargetKcal) / mealTargetKcal) *
                      100
                  )
                : null;

            let mealBadgeClass =
              "text-[11px] rounded-full border bg-neutral-50 px-2 py-0.5 text-neutral-700 border-neutral-200";
            if (!estOk || !mealTargetKcal) {
              mealBadgeClass =
                "text-[11px] rounded-full border border-dashed border-neutral-300 bg-neutral-50 px-2 py-0.5 text-neutral-600";
            } else if (mealPctDiff !== null) {
              if (Math.abs(mealPctDiff) <= 10) {
                mealBadgeClass =
                  "text-[11px] rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-800";
              } else if (Math.abs(mealPctDiff) <= 20) {
                mealBadgeClass =
                  "text-[11px] rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800";
              } else {
                mealBadgeClass =
                  "text-[11px] rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-red-800";
              }
            }

            const canAdjustPortion = !!estOk;
            const advice = aiAdvice[r.id] ?? null;
            const adviceLoading = !!aiAdviceLoading[r.id];
            const adviceError = aiAdviceError[r.id] ?? null;
            const macroPreference =
              macroPrefByRecipe[r.id] ?? "balanced";

            const customState = customSideState[r.id] || {
              name: "",
              ingredients: "",
              portion: 1,
            };
            const customSide = customSideEstimate[r.id] ?? null;
            const customLoading = !!customSideLoading[r.id];
            const customError = customSideError[r.id] ?? null;

            let combinedTotals: MealMacros | null = null;
            if (advice && estOk && advice.sideMacros) {
              const ps: any = estOk.perServing;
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
                  (ps.sodium_mg ?? 0) * advice.portionSuggested +
                  (advice.sideMacros.sodium_mg ?? 0),
                calcium_mg:
                  (ps.calcium_mg ?? 0) * advice.portionSuggested +
                  (advice.sideMacros.calcium_mg ?? 0),
                iron_mg:
                  (ps.iron_mg ?? 0) * advice.portionSuggested +
                  (advice.sideMacros.iron_mg ?? 0),
                vitamin_c_mg:
                  (ps.vitamin_c_mg ?? 0) *
                    advice.portionSuggested +
                  (advice.sideMacros.vitamin_c_mg ?? 0),
              };
            }

            return (
              <Card
                key={r.id}
                className="border border-neutral-200 bg-white"
              >
                <CardContent className="space-y-4 p-4">
                  {/* Row header */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold">
                          {r.name}
                        </h3>
                        {r.sourceDomain && (
                          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700">
                            {r.sourceDomain}
                          </span>
                        )}
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-800">
                          Recipes by Ashoka
                        </span>
                      </div>

                      {(r.url || r.sourceUrl) && (
                        <a
                          href={r.url || r.sourceUrl}
                          target="_blank"
                          className="text-xs text-blue-600 underline"
                        >
                          View source
                        </a>
                      )}

                      {estOk && (
                        <div className="mt-1 space-y-0.5 text-sm text-neutral-800">
                          <div className="flex flex-wrap gap-x-4 gap-y-1">
                            <span className="font-medium">
                              Per recipe (macros-based):
                            </span>
                            <span>
                              {(perRecipeKcal ?? 0)} kcal
                            </span>
                            <span>
                              P{" "}
                              {fmt(
                                estOk.perRecipe.protein_g,
                                1
                              )}{" "}
                              g
                            </span>
                            <span>
                              C{" "}
                              {fmt(
                                estOk.perRecipe.carbs_g,
                                1
                              )}{" "}
                              g
                            </span>
                            <span>
                              F{" "}
                              {fmt(estOk.perRecipe.fat_g, 1)} g
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1">
                            <span className="font-medium">
                              Per serving ({estOk.servings})
                              (macros-based):
                            </span>
                            <span>
                              {kcalFromMacros(
                                estOk.perServing.protein_g,
                                estOk.perServing.carbs_g,
                                estOk.perServing.fat_g
                              )}{" "}
                              kcal
                            </span>
                            <span>
                              P{" "}
                              {fmt(
                                estOk.perServing.protein_g,
                                1
                              )}{" "}
                              g
                            </span>
                            <span>
                              C{" "}
                              {fmt(
                                estOk.perServing.carbs_g,
                                1
                              )}{" "}
                              g
                            </span>
                            <span>
                              F{" "}
                              {fmt(
                                estOk.perServing.fat_g,
                                1
                              )}{" "}
                              g
                            </span>
                          </div>
                        </div>
                      )}

                      {macros && (
                        <div className="text-xs text-neutral-700">
                          <span className="font-medium">
                            Main recipe, current portion (macros-based kcal):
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

                      {avgMealTarget && (
                        <div className="text-xs text-neutral-600">
                          Avg meal target ~{avgMealTarget} kcal{" "}
                          {mealPctDiff !== null && estOk && (
                            <>
                              · Est. for this recipe{" "}
                              <b>{currentKcal} kcal</b>{" "}
                              <span
                                className={
                                  Math.abs(mealPctDiff) <= 10
                                    ? "text-emerald-700"
                                    : Math.abs(mealPctDiff) <= 20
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
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col items-end gap-2">
                      <span className={mealBadgeClass}>
                        {estOk &&
                        mealTargetKcal &&
                        mealPctDiff !== null
                          ? `Δ ${
                              mealPctDiff > 0 ? "+" : ""
                            }${mealPctDiff}% vs avg meal kcal`
                          : "No estimate yet"}
                      </span>
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          className="h-8 w-8 p-0"
                          onClick={() => toggle(r.id)}
                          aria-label={
                            isOpen ? "Hide details" : "Show details"
                          }
                          title={
                            isOpen ? "Hide details" : "Show details"
                          }
                        >
                          {isOpen ? (
                            <Minus className="h-4 w-4" />
                          ) : (
                            <Plus className="h-4 w-4" />
                          )}
                        </Button>

                        <Button
                          type="button"
                          onClick={() => runEstimate(r)}
                          disabled={estimating[r.id]}
                          className="h-8"
                        >
                          <Sparkles className="mr-2 h-4 w-4" />
                          {estimating[r.id]
                            ? "Estimating…"
                            : "AI + USDA estimate"}
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={
                            activeDayIndex == null ||
                            activeMealIndex == null
                          }
                          onClick={() =>
                            handleUseForPlannerGeneric(
                              r.id,
                              r.name
                            )
                          }
                          className="h-8"
                        >
                          Use for Day{" "}
                          {activeDayIndex != null
                            ? activeDayIndex + 1
                            : "?"}{" "}
                          · Meal{" "}
                          {activeMealIndex != null
                            ? activeMealIndex + 1
                            : "?"}
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* Portion control */}
                  <div className="rounded-md border border-dashed border-neutral-300 bg-neutral-50 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="text-xs text-neutral-600">
                        <span className="font-medium">
                          Portion for this recipe
                        </span>{" "}
                        (relative to 1 serving from AI + USDA).
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-300 text-sm text-neutral-700 disabled:opacity-40"
                          onClick={() =>
                            setPortionForRecipe(
                              r.id,
                              parseFloat(
                                (portion - 0.25).toFixed(2)
                              )
                            )
                          }
                          disabled={!canAdjustPortion}
                        >
                          −
                        </button>
                        <div className="tabular-nums text-sm font-medium">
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
                            setPortionForRecipe(
                              r.id,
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
                        setPortionForRecipe(
                          r.id,
                          parseFloat(e.target.value)
                        )
                      }
                      disabled={!canAdjustPortion}
                      className="mt-2 w-full"
                    />
                    {!canAdjustPortion && (
                      <p className="mt-1 text-[11px] text-neutral-500">
                        Run AI + USDA first to enable portion-based macros.
                      </p>
                    )}
                  </div>

                  {/* AI helper + custom side */}
                  <div className="rounded-md border border-sky-200 bg-sky-50 p-3">
                    <div className="flex flex-col gap-2">
                      <div className="text-xs text-sky-900">
                        <span className="font-semibold">
                          AI helper for this recipe:
                        </span>{" "}
                        choose your macro focus, then either let AI pick a
                        portion + side, or add your own side and still use
                        AI + USDA macros.
                      </div>

                      <div className="mt-1 grid gap-2 text-[11px] sm:grid-cols-2">
                        <div className="flex flex-col gap-1">
                          <span className="font-semibold text-sky-900">
                            Macro focus
                          </span>
                          <select
                            className="rounded border border-sky-200 bg-white px-2 py-1 text-xs"
                            value={macroPreference}
                            onChange={(e) =>
                              setMacroPrefByRecipe((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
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

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 border-sky-400 text-sky-900 hover:bg-sky-100"
                          disabled={
                            !estOk || adviceLoading || !dailyTargets
                          }
                          onClick={() => {
                            if (!estOk) return;
                            runMealAdviceForRecipe({
                              recipe: r,
                              est: estOk,
                              macros,
                              portion,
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
                          disabled={
                            !estOk || adviceLoading || !dailyTargets
                          }
                          onClick={() => {
                            if (!estOk) return;
                            runMealAdviceForRecipe({
                              recipe: r,
                              est: estOk,
                              macros,
                              portion,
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
                          of this recipe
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
                              Fiber {fmt(advice.sideMacros.fiber_g, 1)} g
                              · Na {fmt(advice.sideMacros.sodium_mg, 0)}{" "}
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
                              Total if you accept this (recipe @ suggested
                              portion + side):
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
                              Fiber {fmt(combinedTotals.fiber_g, 1)} g ·
                              Na {fmt(combinedTotals.sodium_mg, 0)} mg ·
                              Ca {fmt(combinedTotals.calcium_mg, 0)} mg ·
                              Fe {fmt(combinedTotals.iron_mg, 1)} mg ·
                              Vit C{" "}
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
                              setPortionForRecipe(
                                r.id,
                                advice.portionSuggested
                              );
                              if (advice.sideMacros) {
                                setSideByRecipe((prev) => ({
                                  ...prev,
                                  [r.id]: {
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
                                setSideByRecipe((prev) => ({
                                  ...prev,
                                  [r.id]: null,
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
                                r.id,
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
                                r.id,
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
                                r.id,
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
                            runCustomSideEstimateForRecipe(r.id)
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
                                setSideByRecipe((prev) => ({
                                  ...prev,
                                  [r.id]: {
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
                              Apply my side to this recipe
                            </Button>
                            {side && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-3"
                                onClick={() => {
                                  setSideByRecipe((prev) => ({
                                    ...prev,
                                    [r.id]: null,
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

                  {/* Expanded details: ingredients, missing pieces, method, AI+USDA breakdown */}
                  {isOpen && (
                    <div className="space-y-4 rounded-md border bg-neutral-50 p-3">
                      <div className="grid gap-4 md:grid-cols-2">
                        {/* Ingredients */}
                        <div>
                          <h4 className="mb-2 text-sm font-semibold">
                            Ingredients
                          </h4>
                          {displayIngredients.length > 0 ? (
                            <ul className="list-disc space-y-1 pl-5 text-sm">
                              {displayIngredients.map((line, idx) => (
                                <li key={idx}>{line}</li>
                              ))}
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
                                              const v =
                                                e.target.value;
                                              const num = Number(v);
                                              setOverrideForIngredient(
                                                r.id,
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
                              <div className="mt-2 flex justify-end">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px]"
                                  disabled={estimating[r.id]}
                                  onClick={() => runEstimate(r)}
                                >
                                  <Sparkles className="mr-1 h-3 w-3" />
                                  Re-run AI + USDA
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Method */}
                        <div>
                          <h4 className="mb-2 text-sm font-semibold">
                            Method
                          </h4>
                          {renderInstructionsExact(r)}
                        </div>
                      </div>

                      {/* AI+USDA detail */}
                      {estRaw && "error" in estRaw && (
                        <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
                          {(estRaw as any).error}
                        </div>
                      )}

                      {estOk && (
                        <div className="space-y-3 text-sm">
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
                              <div className="grid gap-3 md:grid-cols-3">
                                {/* Per recipe, macros-based kcal */}
                                <div className="rounded-md border bg-white p-3">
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
                                <div className="rounded-md border bg-white p-3">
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
                                <div className="rounded-md border bg-white p-3">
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
                </CardContent>
              </Card>
            );
          })}

        {/* ---------- USER RECIPES ---------- */}
        {!showingAshoka &&
          userFiltered.map((u) => {
            const isOpen = !!expanded[u.id];
            const est = u.estimate;

            const portion = portionByRecipe[u.id] ?? 1;

            const perRecipeP = est.perRecipe.protein_g ?? 0;
            const perRecipeC = est.perRecipe.carbs_g ?? 0;
            const perRecipeF = est.perRecipe.fat_g ?? 0;
            const perServingP = est.perServing.protein_g ?? 0;
            const perServingC = est.perServing.carbs_g ?? 0;
            const perServingF = est.perServing.fat_g ?? 0;

            const perRecipeKcal = kcalFromMacros(
              perRecipeP,
              perRecipeC,
              perRecipeF
            );
            const perServingKcal = kcalFromMacros(
              perServingP,
              perServingC,
              perServingF
            );

            const ps = est.perServing as any;
            const p = (ps.protein_g ?? 0) * portion;
            const c = (ps.carbs_g ?? 0) * portion;
            const f = (ps.fat_g ?? 0) * portion;

            const macros: MealMacros = {
              kcal: kcalFromMacros(p, c, f),
              protein_g: p,
              carbs_g: c,
              fat_g: f,
              fiber_g: (ps.fiber_g ?? 0) * portion,
              sodium_mg: (ps.sodium_mg ?? 0) * portion,
              calcium_mg: (ps.calcium_mg ?? 0) * portion,
              iron_mg: (ps.iron_mg ?? 0) * portion,
              vitamin_c_mg: (ps.vitamin_c_mg ?? 0) * portion,
            };

            const side = sideByRecipe[u.id] ?? null;

            const totalKcal =
              macros.kcal + (side?.macros?.kcal ?? 0);

            const mealTargetKcal = avgMealTarget;
            const currentKcal = totalKcal;
            const mealPctDiff =
              mealTargetKcal && currentKcal
                ? Math.round(
                    ((currentKcal - mealTargetKcal) / mealTargetKcal) *
                      100
                  )
                : null;

            let mealBadgeClass =
              "text-[11px] rounded-full border bg-neutral-50 px-2 py-0.5 text-neutral-700 border-neutral-200";
            if (!mealTargetKcal) {
              mealBadgeClass =
                "text-[11px] rounded-full border border-dashed border-neutral-300 bg-neutral-50 px-2 py-0.5 text-neutral-600";
            } else if (mealPctDiff !== null) {
              if (Math.abs(mealPctDiff) <= 10) {
                mealBadgeClass =
                  "text-[11px] rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-800";
              } else if (Math.abs(mealPctDiff) <= 20) {
                mealBadgeClass =
                  "text-[11px] rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800";
              } else {
                mealBadgeClass =
                  "text-[11px] rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-red-800";
              }
            }

            const creator =
              u.createdByName ||
              (profile as any)?.name ||
              "You";

            const canAdjustPortion = true;

            return (
              <Card
                key={u.id}
                className="border border-neutral-200 bg-white"
              >
                <CardContent className="space-y-4 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold">
                          {u.name}
                        </h3>
                        <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] text-violet-800">
                          Your recipe
                        </span>
                      </div>
                      <div className="text-xs text-neutral-600">
                        Created by{" "}
                        <span className="font-medium">
                          {creator}
                        </span>{" "}
                        · Saved on {u.createdAt}
                      </div>

                      <div className="mt-1 space-y-0.5 text-sm text-neutral-800">
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          <span className="font-medium">
                            Per recipe (macros-based):
                          </span>
                          <span>{perRecipeKcal} kcal</span>
                          <span>
                            P {fmt(est.perRecipe.protein_g, 1)} g
                          </span>
                          <span>
                            C {fmt(est.perRecipe.carbs_g, 1)} g
                          </span>
                          <span>
                            F {fmt(est.perRecipe.fat_g, 1)} g
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          <span className="font-medium">
                            Per serving ({est.servings})
                            (macros-based):
                          </span>
                          <span>{perServingKcal} kcal</span>
                          <span>
                            P {fmt(est.perServing.protein_g, 1)} g
                          </span>
                          <span>
                            C {fmt(est.perServing.carbs_g, 1)} g
                          </span>
                          <span>
                            F {fmt(est.perServing.fat_g, 1)} g
                          </span>
                        </div>
                      </div>

                      <div className="text-xs text-neutral-700">
                        <span className="font-medium">
                          Main recipe, current portion (macros-based kcal):
                        </span>{" "}
                        {macros.kcal} kcal · P{" "}
                        {Math.round(macros.protein_g)} g · C{" "}
                        {Math.round(macros.carbs_g)} g · F{" "}
                        {Math.round(macros.fat_g)} g
                      </div>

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

                      {avgMealTarget && (
                        <div className="text-xs text-neutral-600">
                          Avg meal target ~{avgMealTarget} kcal{" "}
                          {mealPctDiff !== null && (
                            <>
                              · Est. for this recipe{" "}
                              <b>{currentKcal} kcal</b>{" "}
                              <span
                                className={
                                  Math.abs(mealPctDiff) <= 10
                                    ? "text-emerald-700"
                                    : Math.abs(mealPctDiff) <= 20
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
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2">
                      <span className={mealBadgeClass}>
                        {mealTargetKcal && mealPctDiff !== null
                          ? `Δ ${
                              mealPctDiff > 0 ? "+" : ""
                            }${mealPctDiff}% vs avg meal kcal`
                          : "Targets not available"}
                      </span>
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          className="h-8 w-8 p-0"
                          onClick={() => toggle(u.id)}
                          aria-label={
                            isOpen ? "Hide details" : "Show details"
                          }
                          title={
                            isOpen ? "Hide details" : "Show details"
                          }
                        >
                          {isOpen ? (
                            <Minus className="h-4 w-4" />
                          ) : (
                            <Plus className="h-4 w-4" />
                          )}
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={
                            activeDayIndex == null ||
                            activeMealIndex == null
                          }
                          onClick={() =>
                            handleUseForPlannerGeneric(
                              u.id,
                              u.name
                            )
                          }
                          className="h-8"
                        >
                          Use for Day{" "}
                          {activeDayIndex != null
                            ? activeDayIndex + 1
                            : "?"}{" "}
                          · Meal{" "}
                          {activeMealIndex != null
                            ? activeMealIndex + 1
                            : "?"}
                        </Button>

                        {/* NEW: Edit + Delete for user recipes */}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8"
                          onClick={() => handleEditUserRecipe(u.id)}
                        >
                          Edit
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 border-red-300 text-red-700 hover:bg-red-50"
                          onClick={() => handleDeleteUserRecipe(u.id)}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* Portion control */}
                  <div className="rounded-md border border-dashed border-neutral-300 bg-neutral-50 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="text-xs text-neutral-600">
                        <span className="font-medium">
                          Portion for this recipe
                        </span>{" "}
                        (relative to 1 serving from AI + USDA).
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-300 text-sm text-neutral-700 disabled:opacity-40"
                          onClick={() =>
                            setPortionForRecipe(
                              u.id,
                              parseFloat(
                                (portion - 0.25).toFixed(2)
                              )
                            )
                          }
                          disabled={!canAdjustPortion}
                        >
                          −
                        </button>
                        <div className="tabular-nums text-sm font-medium">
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
                            setPortionForRecipe(
                              u.id,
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
                        setPortionForRecipe(
                          u.id,
                          parseFloat(e.target.value)
                        )
                      }
                      disabled={!canAdjustPortion}
                      className="mt-2 w-full"
                    />
                  </div>

                  {isOpen && (
                    <div className="space-y-4 rounded-md border bg-neutral-50 p-3">
                      <div className="grid gap-4 md:grid-cols-2">
                        <div>
                          <h4 className="mb-2 text-sm font-semibold">
                            Ingredients
                          </h4>
                          {u.ingredientsLines.length ? (
                            <ul className="list-disc space-y-1 pl-5 text-sm">
                              {u.ingredientsLines.map((line, idx) => (
                                <li key={idx}>{line}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-neutral-600">
                              No ingredients saved.
                            </p>
                          )}
                        </div>
                        <div>
                          <h4 className="mb-2 text-sm font-semibold">
                            Method
                          </h4>
                          {u.instructions ? (
                            <p className="text-sm whitespace-pre-wrap">
                              {u.instructions}
                            </p>
                          ) : (
                            <p className="text-sm text-neutral-600">
                              No method saved. You can edit this recipe
                              in a future version.
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="space-y-3 text-sm">
                        <div className="flex items-center justify-between">
                          <h4 className="text-sm font-semibold">
                            AI + USDA breakdown
                          </h4>
                          {!!est.warn?.length && (
                            <div className="text-xs text-amber-700">
                              {est.warn.join(" ")}
                            </div>
                          )}
                        </div>

                        {(() => {
                          const mainP = macros.protein_g ?? 0;
                          const mainC = macros.carbs_g ?? 0;
                          const mainF = macros.fat_g ?? 0;

                          const sideP = side?.macros?.protein_g ?? 0;
                          const sideC = side?.macros?.carbs_g ?? 0;
                          const sideF = side?.macros?.fat_g ?? 0;

                          const chosenP = mainP + sideP;
                          const chosenC = mainC + sideC;
                          const chosenF = mainF + sideF;
                          const chosenKcal = kcalFromMacros(
                            chosenP,
                            chosenC,
                            chosenF
                          );

                          const fiberTotal =
                            (macros.fiber_g ?? 0) +
                            (side?.macros?.fiber_g ?? 0);
                          const sodiumTotal =
                            (macros.sodium_mg ?? 0) +
                            (side?.macros?.sodium_mg ?? 0);
                          const calciumTotal =
                            (macros.calcium_mg ?? 0) +
                            (side?.macros?.calcium_mg ?? 0);
                          const ironTotal =
                            (macros.iron_mg ?? 0) +
                            (side?.macros?.iron_mg ?? 0);
                          const vitCTotal =
                            (macros.vitamin_c_mg ?? 0) +
                            (side?.macros?.vitamin_c_mg ?? 0);

                          return (
                            <div className="grid gap-3 md:grid-cols-3">
                              <div className="rounded-md border bg-white p-3">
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
                              <div className="rounded-md border bg-white p-3">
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
                              <div className="rounded-md border bg-white p-3">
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
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}

        {/* Empty states */}
        {showingAshoka && !ashokaFiltered.length && (
          <div className="py-10 text-center text-sm text-neutral-500">
            No recipes match your filters yet.
          </div>
        )}
        {!showingAshoka && !userFiltered.length && (
          <div className="py-10 text-center text-sm text-neutral-500">
            You do not have any saved recipes yet. Create one with{" "}
            <span className="font-medium">
              “Create your own recipe”
            </span>{" "}
            above.
          </div>
        )}
      </div>
    </div>
  );
}

export default function RecipesPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-3xl p-6 text-sm text-neutral-600">
          Loading recipes…
        </div>
      }
    >
      <RecipesPageInner />
    </Suspense>
  );
}
