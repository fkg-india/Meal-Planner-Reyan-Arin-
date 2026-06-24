// src/app/api/nutrition/recipe/route.ts
import { NextResponse } from "next/server";
import { normalizeIngredientsLLM } from "@/lib/nutrition/normalize";
import { getIngredientNutrition } from "@/lib/nutrition/usda";

// Which micros to aggregate
const MICRO_KEYS = [
  "fiber_g",
  "sodium_mg",
  "calcium_mg",
  "iron_mg",
  "vitamin_c_mg",
] as const;

type MicroKey = typeof MICRO_KEYS[number];

type Totals = {
  grams?: number;       // sum of ingredient grams when known
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
} & Partial<Record<MicroKey, number>>;

function emptyTotals(): Totals {
  return {
    grams: 0,
    kcal: 0,
    protein_g: 0,
    carbs_g: 0,
    fat_g: 0,
    fiber_g: 0,
    sodium_mg: 0,
    calcium_mg: 0,
    iron_mg: 0,
    vitamin_c_mg: 0,
  };
}

function addTotals(dst: Totals, src: Partial<Totals> | undefined) {
  if (!src) return;
  if (typeof src.grams === "number" && isFinite(src.grams)) {
    dst.grams = (dst.grams ?? 0) + src.grams;
  }
  dst.kcal += Number(src.kcal ?? 0);
  dst.protein_g += Number(src.protein_g ?? 0);
  dst.carbs_g += Number(src.carbs_g ?? 0);
  dst.fat_g += Number(src.fat_g ?? 0);
  for (const k of MICRO_KEYS) (dst as any)[k] += Number((src as any)?.[k] ?? 0);
}

function atwaterDeltaPct(t: Totals) {
  const est = 4 * t.protein_g + 4 * t.carbs_g + 9 * t.fat_g;
  const denom = Math.max(1, t.kcal, est);
  return Math.abs(t.kcal - est) / denom; // 0..1
}

// Helper to limit concurrent USDA calls a bit (protects you from spikes)
async function pMapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (t: T, i: number) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let idx = 0;
  const run = async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  };
  const workers = Array(Math.min(limit, Math.max(1, items.length))).fill(0).map(run);
  await Promise.all(workers);
  return out;
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const name: string = String(body.name ?? "").trim();
    const servings: number | undefined = Number.isFinite(body.servings) ? Number(body.servings) : undefined;
    const cuisineHint: string | undefined = body.cuisineHint ? String(body.cuisineHint) : undefined;

    // Accept ingredients in either raw string[] or mixed objects; we only need strings for normalization
    let rawIngredients: string[] = [];
    if (Array.isArray(body.ingredients)) {
      rawIngredients = body.ingredients.map((it: any) =>
        typeof it === "string" ? it : (it?.original ?? it?.name ?? "")
      ).map((s: any) => String(s ?? "").trim()).filter(Boolean);
    }

    if (!rawIngredients.length) {
      return NextResponse.json(
        { ok: false, error: "No ingredients provided" },
        { status: 400 }
      );
    }

    // 1) Normalize with OpenAI
    const normalized = await normalizeIngredientsLLM({
      ingredients: rawIngredients,
      cuisineHint,
    });

    // Split into resolvable and unresolved (no grams or no name)
    const resolvable = normalized.items.filter(it => it.name && typeof it.grams === "number" && isFinite(it.grams as number) && (it.grams as number) > 0);
    const unresolved = normalized.items.filter(it => !resolvable.includes(it));

    // 2) USDA lookups for each resolvable item (limit concurrency to 4)
    const lookups = await pMapLimit(resolvable, 4, async (it) => {
      try {
        const res = await getIngredientNutrition(it.name, it.grams!);
        if (!res?.ok) {
          return {
            ok: false,
            input: it,
            error: res?.error || "lookup failed",
          };
        }
        // shape expected from your /api/nutrition/ingredient implementation
        const perGiven = res.perGiven || {};
        const per100g = res.per100g || {};
        const picked: Totals = {
          grams: Number(perGiven.grams ?? it.grams) || undefined,
          kcal: Number(perGiven.kcal ?? 0),
          protein_g: Number(perGiven.protein_g ?? 0),
          carbs_g: Number(perGiven.carbs_g ?? 0),
          fat_g: Number(perGiven.fat_g ?? 0),
          fiber_g: Number(perGiven.fiber_g ?? 0),
          sodium_mg: Number(perGiven.sodium_mg ?? 0),
          calcium_mg: Number(perGiven.calcium_mg ?? 0),
          iron_mg: Number(perGiven.iron_mg ?? 0),
          vitamin_c_mg: Number(perGiven.vitamin_c_mg ?? 0),
        };
        return {
          ok: true,
          input: it,
          fdcId: res.fdcId,
          description: res.description,
          dataType: res.dataType,
          per100g,
          perGiven: picked,
          warn: res.warn ?? [],
        };
      } catch (e: any) {
        return { ok: false, input: it, error: e?.message || "lookup error" };
      }
    });

    // 3) Aggregate totals
    const totals = emptyTotals();
    for (const lk of lookups) {
      if ((lk as any).ok) {
        addTotals(totals, (lk as any).perGiven);
      }
    }

    const servingsOut = Math.max(1, Math.floor(servings || 1));
    const perServing: Totals = {
      grams: typeof totals.grams === "number" ? totals.grams / servingsOut : undefined,
      kcal: totals.kcal / servingsOut,
      protein_g: totals.protein_g / servingsOut,
      carbs_g: totals.carbs_g / servingsOut,
      fat_g: totals.fat_g / servingsOut,
      fiber_g: (totals.fiber_g ?? 0) / servingsOut,
      sodium_mg: (totals.sodium_mg ?? 0) / servingsOut,
      calcium_mg: (totals.calcium_mg ?? 0) / servingsOut,
      iron_mg: (totals.iron_mg ?? 0) / servingsOut,
      vitamin_c_mg: (totals.vitamin_c_mg ?? 0) / servingsOut,
    };

    // 4) Atwater sanity
    const delta = atwaterDeltaPct(totals);
    const atwater = {
      estimated_kcal_from_macros: +(4 * totals.protein_g + 4 * totals.carbs_g + 9 * totals.fat_g).toFixed(2),
      reported_kcal: +totals.kcal.toFixed(2),
      mismatch_pct: +(delta * 100).toFixed(1),
      level: delta <= 0.12 ? "high" : delta <= 0.25 ? "medium" : "low",
    };

    // Gather warnings
    const warn: string[] = [];
    if (normalized.warn?.length) warn.push(...normalized.warn);
    if (unresolved.length) warn.push(`${unresolved.length} ingredient(s) missing grams or name; excluded from totals.`);
    if (atwater.level !== "high") warn.push(`Atwater mismatch ${atwater.mismatch_pct}% (level: ${atwater.level}).`);
    
    // 5) Build response
    return NextResponse.json({
      ok: true,
      name: name || null,
      servings: servingsOut,
      normalized: normalized.items,                 // all normalized items (even unresolved)
      unresolved,                                   // ones we couldn’t use in totals
      perRecipe: Object.fromEntries(
        Object.entries(totals).map(([k, v]) => [k, typeof v === "number" ? +v.toFixed(k.includes("_mg") ? 0 : 2) : v])
      ),
      perServing: Object.fromEntries(
        Object.entries(perServing).map(([k, v]) => [k, typeof v === "number" ? +v.toFixed(k.includes("_mg") ? 0 : 2) : v])
      ),
      ingredientsBreakdown: lookups,                // per-ingredient USDA hits
      atwater,
      warn,
    });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "server error" },
      { status: 500 }
    );
  }
}
