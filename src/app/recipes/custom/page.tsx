
"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sparkles } from "lucide-react";

import { getUserItem, setUserItem } from "@/lib/store";
import {
  estimateRecipeNutrition,
  type RecipeEstimate,
  type IngredientBreakdown,
} from "@/lib/recipes";

type UserRecipe = {
  id: string;
  name: string;
  servings: number;
  ingredientsLines: string[];
  instructions: string;
  estimate: RecipeEstimate;
  createdAt: string; // YYYY-MM-DD
};

const fmt = (n?: number, d = 0) =>
  typeof n === "number" ? n.toFixed(d) : (0).toFixed(d);

// kcal always derived from macros
function kcalFromMacros(p?: number, c?: number, f?: number) {
  const P = p ?? 0;
  const C = c ?? 0;
  const F = f ?? 0;
  return Math.round(4 * P + 4 * C + 9 * F);
}

// Heuristic: does this line already contain grams like "100 g", "120g", "90 grams"?
function lineHasGrams(line: string): boolean {
  const lc = line.toLowerCase();
  return /\b\d+(\.\d+)?\s*(g|gram|grams)\b/.test(lc);
}

/** ----- Types for per-ingredient UI ----- */
type IngredientMacros = {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
};

type IngredientRow = {
  idx: number; // index in ingredientsBreakdown
  name: string;
  original: string;
  grams?: number;
  base: IngredientMacros; // from USDA (perGiven)
};

// User is allowed to edit ONLY macros, not kcal
type IngredientOverride = Partial<
  Pick<IngredientMacros, "protein_g" | "carbs_g" | "fat_g">
>;

type OverrideTotals = {
  perRecipe: IngredientMacros;
  perServing: IngredientMacros;
};

type MacroField = "protein_g" | "carbs_g" | "fat_g";

/**
 * Inner client component that uses useSearchParams.
 * This MUST be rendered inside a <Suspense> boundary.
 */
function CustomRecipeInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get("editId");
  const isEditMode = !!editId;

  const [name, setName] = useState("");
  const [servings, setServings] = useState<number | "">("");
  const [ingredientsText, setIngredientsText] = useState("");
  const [instructions, setInstructions] = useState("");

  const [estimating, setEstimating] = useState(false);
  const [estimate, setEstimate] = useState<
    RecipeEstimate | { error: string } | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  // grams override per ingredient line (index-based)
  const [gramsByLine, setGramsByLine] = useState<Record<number, number>>({});

  // Per-ingredient manual overrides (by index in ingredientsBreakdown)
  const [overrides, setOverrides] = useState<Record<number, IngredientOverride>>(
    {}
  );
  const [overrideTotals, setOverrideTotals] = useState<OverrideTotals | null>(
    null
  );
  const [usingUserMacros, setUsingUserMacros] = useState(false);
  const [overrideMessage, setOverrideMessage] = useState<string | null>(null);

  // Load existing recipe when in edit mode
  useEffect(() => {
    if (!editId) return;
    const existing = getUserItem<UserRecipe[]>("userRecipes.v1") ?? [];
    const found = existing.find((r) => r.id === editId);
    if (!found) return;

    setName(found.name);
    setServings(found.servings);
    setIngredientsText((found.ingredientsLines || []).join("\n"));
    setInstructions(found.instructions || "");
    setEstimate(found.estimate || null);
    setError(null);
    setOverrides({});
    setOverrideTotals(null);
    setUsingUserMacros(false);
    setOverrideMessage(
      "Loaded your saved recipe. If you change ingredients or servings, re-run AI + USDA for updated macros."
    );
  }, [editId]);

  const parsedServings =
    typeof servings === "number"
      ? servings
      : servings === ""
      ? undefined
      : Number(servings) || undefined;

  const ingredientLines = useMemo(
    () =>
      ingredientsText
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0),
    [ingredientsText]
  );

  const missingLines = useMemo(
    () =>
      ingredientLines
        .map((line, idx) => ({ line, idx }))
        .filter(({ line }) => !lineHasGrams(line)),
    [ingredientLines]
  );

  const canEstimate =
    name.trim().length > 0 && ingredientLines.length > 0 && !estimating;

  const canSave =
    !!estimate &&
    !("error" in estimate) &&
    name.trim().length > 0 &&
    parsedServings !== undefined &&
    parsedServings > 0;

  /** ----- Derive USDA ingredient rows from estimate.ingredientsBreakdown ----- */
  const ingredientRows: IngredientRow[] = useMemo(() => {
    if (!estimate || "error" in estimate) return [];
    const arr: IngredientBreakdown[] = Array.isArray(
      (estimate as RecipeEstimate).ingredientsBreakdown
    )
      ? (estimate as RecipeEstimate).ingredientsBreakdown
      : [];

    return arr
      .map((bk, idx): IngredientRow | null => {
        if (!bk || !bk.ok || !bk.perGiven) return null;

        const pg = bk.perGiven;
        const protein = Number(pg.protein_g ?? 0);
        const carbs = Number(pg.carbs_g ?? 0);
        const fat = Number(pg.fat_g ?? 0);
        const kcal =
          typeof pg.kcal === "number"
            ? Number(pg.kcal)
            : kcalFromMacros(protein, carbs, fat);

        const grams = typeof pg.grams === "number" ? pg.grams : undefined;

        const name =
          (bk.input && (bk.input as any).name) ||
          (bk.input && (bk.input as any).original) ||
          bk.description ||
          `Ingredient ${idx + 1}`;

        const original =
          (bk.input && (bk.input as any).original) ||
          (bk.input && (bk.input as any).name) ||
          "";

        return {
          idx,
          name,
          original,
          grams,
          base: {
            kcal,
            protein_g: protein,
            carbs_g: carbs,
            fat_g: fat,
          },
        };
      })
      .filter((x): x is IngredientRow => !!x);
  }, [estimate]);

  async function handleEstimate() {
    if (!canEstimate) return;
    setError(null);
    setEstimate(null);
    setEstimating(true);
    setOverrides({});
    setOverrideTotals(null);
    setUsingUserMacros(false);
    setOverrideMessage(null);

    // Apply grams overrides into the lines we send to AI
    const lines = ingredientLines.map((line, idx) => {
      const g = gramsByLine[idx];
      if (g && g > 0) {
        return `${line} (${g} g)`;
      }
      return line;
    });

    if (!lines.length) {
      setEstimating(false);
      setError("Please add at least one ingredient.");
      return;
    }

    try {
      const res = await estimateRecipeNutrition({
        name: name.trim(),
        servings: parsedServings,
        ingredients: lines,
      });
      setEstimate(res);
    } catch (e: any) {
      console.error(e);
      setEstimate({ error: e?.message || "Failed to estimate" });
      setError(e?.message || "Failed to estimate recipe");
    } finally {
      setEstimating(false);
    }
  }

  function todayKey() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  /** ----- Recalculate totals from per-ingredient overrides (macros only) ----- */
  function handleRecalcFromOverrides() {
    if (!estimate || "error" in estimate) return;
    if (!ingredientRows.length) return;

    const servingsOut =
      (estimate as RecipeEstimate).servings &&
      Number.isFinite((estimate as RecipeEstimate).servings)
        ? (estimate as RecipeEstimate).servings
        : parsedServings || 1;

    let totalKcal = 0;
    let totalP = 0;
    let totalC = 0;
    let totalF = 0;

    for (const row of ingredientRows) {
      const ov = overrides[row.idx] || {};
      const p =
        typeof ov.protein_g === "number" && isFinite(ov.protein_g)
          ? ov.protein_g
          : row.base.protein_g;
      const c =
        typeof ov.carbs_g === "number" && isFinite(ov.carbs_g)
          ? ov.carbs_g
          : row.base.carbs_g;
      const f =
        typeof ov.fat_g === "number" && isFinite(ov.fat_g)
          ? ov.fat_g
          : row.base.fat_g;

      const k = kcalFromMacros(p, c, f);

      totalP += p;
      totalC += c;
      totalF += f;
      totalKcal += k;
    }

    const perRecipe: IngredientMacros = {
      kcal: Math.round(totalKcal),
      protein_g: +totalP.toFixed(2),
      carbs_g: +totalC.toFixed(2),
      fat_g: +totalF.toFixed(2),
    };
    const perServing: IngredientMacros = {
      kcal: Math.round(totalKcal / servingsOut),
      protein_g: +(totalP / servingsOut).toFixed(2),
      carbs_g: +(totalC / servingsOut).toFixed(2),
      fat_g: +(totalF / servingsOut).toFixed(2),
    };

    setOverrideTotals({ perRecipe, perServing });
    setUsingUserMacros(true);
    setOverrideMessage(
      "Totals now use your edited protein / carbs / fat per ingredient. Calories are recalculated from those macros (4-4-9)."
    );
  }

  function handleRevertOverrides() {
    setOverrides({});
    setOverrideTotals(null);
    setUsingUserMacros(false);
    setOverrideMessage(
      "Reverted to pure AI + USDA macros. All ingredient rows are using USDA values again."
    );
  }

  /** ----- Save: create NEW recipe or UPDATE existing one ----- */
  function handleSave() {
    if (!canSave || !estimate || "error" in estimate) return;

    const lines = ingredientLines.map((line, idx) => {
      const g = gramsByLine[idx];
      if (g && g > 0) return `${line} (${g} g)`;
      return line;
    });

    const existing = getUserItem<UserRecipe[]>("userRecipes.v1") ?? [];

    // Decide which totals to store: original AI+USDA vs user-overridden
    let estimateToSave: RecipeEstimate = estimate as RecipeEstimate;

    if (usingUserMacros && overrideTotals) {
      const base = estimate as RecipeEstimate;
      estimateToSave = {
        ...base,
        perRecipe: {
          ...(base.perRecipe || {}),
          kcal: overrideTotals.perRecipe.kcal,
          protein_g: overrideTotals.perRecipe.protein_g,
          carbs_g: overrideTotals.perRecipe.carbs_g,
          fat_g: overrideTotals.perRecipe.fat_g,
        },
        perServing: {
          ...(base.perServing || {}),
          kcal: overrideTotals.perServing.kcal,
          protein_g: overrideTotals.perServing.protein_g,
          carbs_g: overrideTotals.perServing.carbs_g,
          fat_g: overrideTotals.perServing.fat_g,
        },
        warn: [
          ...(base.warn || []),
          "User-edited ingredient macros were applied; totals no longer strictly match original AI + USDA numbers.",
        ],
      } as RecipeEstimate;
    }

    const baseRecipe: Omit<UserRecipe, "id" | "createdAt"> = {
      name: name.trim(),
      servings: parsedServings!,
      ingredientsLines: lines,
      instructions: instructions.trim(),
      estimate: estimateToSave,
    };

    let next: UserRecipe[];

    if (isEditMode && editId) {
      // Update existing recipe
      const idx = existing.findIndex((r) => r.id === editId);
      if (idx >= 0) {
        const old = existing[idx];
        const updated: UserRecipe = {
          ...old,
          ...baseRecipe,
          // keep original id + createdAt
        };
        next = [...existing];
        next[idx] = updated;
      } else {
        // Fallback: if editId not found, treat as new
        const id = `user-${Date.now()}`;
        const userRecipe: UserRecipe = {
          id,
          createdAt: todayKey(),
          ...baseRecipe,
        };
        next = [...existing, userRecipe];
      }
    } else {
      // Create new recipe
      const id = `user-${Date.now()}`;
      const userRecipe: UserRecipe = {
        id,
        createdAt: todayKey(),
        ...baseRecipe,
      };
      next = [...existing, userRecipe];
    }

    setUserItem("userRecipes.v1", next);
    router.push("/recipes?source=user");
  }

  /** ----- Effective totals (AI+USDA vs user overrides) ----- */
  const effectivePerRecipeMacros: IngredientMacros | null = useMemo(() => {
    if (!estimate || "error" in estimate) return null;
    if (usingUserMacros && overrideTotals) return overrideTotals.perRecipe;

    const per = (estimate as RecipeEstimate).perRecipe || {};
    const p = Number(per.protein_g ?? 0);
    const c = Number(per.carbs_g ?? 0);
    const f = Number(per.fat_g ?? 0);
    const kcal =
      typeof per.kcal === "number"
        ? Number(per.kcal)
        : kcalFromMacros(p, c, f);
    return { kcal, protein_g: p, carbs_g: c, fat_g: f };
  }, [estimate, usingUserMacros, overrideTotals]);

  const effectivePerServingMacros: IngredientMacros | null = useMemo(() => {
    if (!estimate || "error" in estimate) return null;
    if (usingUserMacros && overrideTotals) return overrideTotals.perServing;

    const per = (estimate as RecipeEstimate).perServing || {};
    const p = Number(per.protein_g ?? 0);
    const c = Number(per.carbs_g ?? 0);
    const f = Number(per.fat_g ?? 0);
    const kcal =
      typeof per.kcal === "number"
        ? Number(per.kcal)
        : kcalFromMacros(p, c, f);
    return { kcal, protein_g: p, carbs_g: c, fat_g: f };
  }, [estimate, usingUserMacros, overrideTotals]);

  const headerTitle = isEditMode ? "Edit your recipe" : "Create your own recipe";
  const headerSubtitle = isEditMode
    ? "Loaded from your saved recipes. Adjust ingredients, per-ingredient macros, and save to update."
    : "Paste your exact ingredients and servings, get an AI + USDA estimate, then optionally fine-tune macros per ingredient and save this as a reusable recipe in your account.";

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <Card className="border-none shadow-sm">
        <CardContent className="space-y-3 p-6">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold">{headerTitle}</h1>
            {isEditMode && (
              <span className="rounded-full bg-violet-50 px-2 py-1 text-xs font-medium text-violet-800">
                Editing saved recipe
              </span>
            )}
          </div>
          <p className="text-sm text-neutral-600">{headerSubtitle}</p>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => router.push("/recipes?source=user")}
            >
              ← Back to your recipes
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-none shadow-sm">
        <CardContent className="space-y-5 p-6">
          {/* Name + servings */}
          <div className="grid gap-4 sm:grid-cols-[2fr,1fr]">
            <div className="grid gap-2">
              <Label htmlFor="name">Recipe name</Label>
              <Input
                id="name"
                placeholder="e.g. High-protein paneer bhurji"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="servings">
                Number of servings{" "}
                <span className="text-[11px] text-neutral-500">
                  (for this whole recipe)
                </span>
              </Label>
              <Input
                id="servings"
                type="number"
                min={1}
                value={servings}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "") {
                    setServings("");
                  } else {
                    const num = Number(raw);
                    setServings(
                      Number.isFinite(num) && num > 0 ? num : ""
                    );
                  }
                }}
              />
            </div>
          </div>

          {/* Ingredients */}
          <div className="grid gap-2">
            <Label htmlFor="ingredients">
              Ingredients{" "}
              <span className="text-[11px] text-neutral-500">
                one per line. Be as specific as possible (cooked vs uncooked,
                raw vs fried, boneless vs with bone, full-fat vs low-fat, etc.)
              </span>
            </Label>
            <Textarea
              id="ingredients"
              rows={8}
              placeholder={`e.g.\n200 g chicken breast (cooked, skinless)\n1 tbsp olive oil\n80 g basmati rice (uncooked)\n100 g capsicum (raw)\nSalt to taste`}
              value={ingredientsText}
              onChange={(e) => {
                setIngredientsText(e.target.value);
                setGramsByLine({});
              }}
            />
          </div>

          {/* Yellow helper: only if at least one line does NOT already have grams */}
          {missingLines.length > 0 && (
            <div className="mt-1 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="mb-1 font-medium">
                Optional grams for ingredients without a clear serving size
              </div>
              <p className="mb-2 text-[11px]">
                For lines that do not already mention grams (g), you can add an
                approximate weight here. We include these in the AI + USDA
                estimate for more accurate macros.
              </p>
              <ul className="space-y-1 pl-1">
                {missingLines.map(({ line, idx }) => {
                  const override = gramsByLine[idx];
                  return (
                    <li key={idx}>
                      <div className="flex flex-col gap-1">
                        <div className="text-[11px] font-medium">
                          {line}
                        </div>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            className="h-6 w-16 rounded border border-amber-300 bg-amber-50 px-1 text-[11px] text-amber-900 outline-none"
                            value={
                              override === undefined ? "" : String(override)
                            }
                            onChange={(e) => {
                              const v = e.target.value;
                              const num = Number(v);
                              setGramsByLine((prev) => {
                                const next = { ...prev };
                                if (
                                  v === "" ||
                                  Number.isNaN(num) ||
                                  num <= 0
                                ) {
                                  delete next[idx];
                                } else {
                                  next[idx] = num;
                                }
                                return next;
                              });
                            }}
                          />
                          <span className="text-[11px]">g</span>
                          {override !== undefined && override > 0 && (
                            <span className="ml-1 text-[11px] text-emerald-700">
                              will use {override} g in estimate
                            </span>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Instructions (optional but stored) */}
          <div className="grid gap-2">
            <Label htmlFor="instructions">
              Method (optional, for your own reference)
            </Label>
            <Textarea
              id="instructions"
              rows={5}
              placeholder="Short steps for how you cook it..."
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={handleEstimate}
              disabled={!canEstimate}
            >
              <Sparkles className="mr-2 h-4 w-4" />
              {estimating ? "Estimating…" : "AI + USDA estimate"}
            </Button>

            {error && (
              <span className="text-xs text-red-700">{error}</span>
            )}
          </div>

          {/* Estimate display */}
          {estimate && "error" in estimate && (
            <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
              {estimate.error}
            </div>
          )}

          {estimate &&
            !("error" in estimate) &&
            effectivePerRecipeMacros &&
            effectivePerServingMacros && (
              (() => {
                const servingsLabel = (estimate as RecipeEstimate).servings;

                const perRecipeMacros = effectivePerRecipeMacros;
                const perServingMacros = effectivePerServingMacros;

                const perRecipeKcal = perRecipeMacros.kcal;
                const perServingKcal = perServingMacros.kcal;

                return (
                  <div className="space-y-4 rounded-md border bg-neutral-50 p-4">
                    <h2 className="text-sm font-semibold">
                      {usingUserMacros
                        ? "Totals (using your edited ingredient macros)"
                        : "AI + USDA estimate for this recipe"}
                    </h2>

                    <div className="grid gap-3 text-sm md:grid-cols-2">
                      <div className="rounded-md border bg-white p-3">
                        <div className="text-xs text-neutral-500">
                          Per recipe (total)
                        </div>
                        <div className="mt-1 text-base font-semibold">
                          {perRecipeKcal} kcal
                        </div>
                        <div className="text-xs">
                          P {fmt(perRecipeMacros.protein_g, 1)} g · C{" "}
                          {fmt(perRecipeMacros.carbs_g, 1)} g · F{" "}
                          {fmt(perRecipeMacros.fat_g, 1)} g
                        </div>
                      </div>

                      <div className="rounded-md border bg-white p-3">
                        <div className="text-xs text-neutral-500">
                          Per serving ({servingsLabel})
                        </div>
                        <div className="mt-1 text-base font-semibold">
                          {perServingKcal} kcal
                        </div>
                        <div className="text-xs">
                          P {fmt(perServingMacros.protein_g, 1)} g · C{" "}
                          {fmt(perServingMacros.carbs_g, 1)} g · F{" "}
                          {fmt(perServingMacros.fat_g, 1)} g
                        </div>
                      </div>
                    </div>

                    {!!(estimate as RecipeEstimate).warn?.length && (
                      <div className="text-xs text-amber-700">
                        {(estimate as RecipeEstimate).warn.join(" ")}
                      </div>
                    )}

                    {/* Per-ingredient breakdown + manual overrides */}
                    <div className="mt-3 rounded-md border border-dashed bg-white/60 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-700">
                          Per-ingredient breakdown
                        </div>
                        <div className="text-[11px] text-neutral-500">
                          {usingUserMacros ? (
                            <span className="text-red-700">
                              Using <b>user-edited</b> macros for totals
                            </span>
                          ) : (
                            <span>
                              Totals use pure <b>AI + USDA</b> macros
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="mt-1 text-[10px] text-neutral-500">
                        Edit <b>Protein / Carbs / Fat</b> for any ingredient.
                        Calories for that ingredient are automatically
                        recalculated from macros (4 kcal/g protein &amp; carbs,
                        9 kcal/g fat). Rows marked{" "}
                        <span className="rounded-full bg-emerald-50 px-2 py-[1px] text-[9px] font-medium text-emerald-700">
                          Edited
                        </span>{" "}
                        are using your macros instead of USDA defaults.
                      </p>

                      {ingredientRows.length === 0 ? (
                        <p className="mt-2 text-[11px] text-neutral-500">
                          No per-ingredient USDA data available for this recipe.
                        </p>
                      ) : (
                        <>
                          <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
                            {ingredientRows.map((row) => {
                              const ov = overrides[row.idx] || {};
                              const isEdited =
                                Object.keys(ov).length > 0;

                              const proteinVal =
                                ov.protein_g ?? row.base.protein_g;
                              const carbsVal =
                                ov.carbs_g ?? row.base.carbs_g;
                              const fatVal = ov.fat_g ?? row.base.fat_g;
                              const kcalVal = kcalFromMacros(
                                proteinVal,
                                carbsVal,
                                fatVal
                              );

                              const handleFieldChange = (
                                field: MacroField,
                                raw: string
                              ) => {
                                const num = Number(raw);
                                setOverrides((prev) => {
                                  const next = { ...prev };
                                  const current = {
                                    ...(next[row.idx] || {}),
                                  };
                                  if (
                                    raw === "" ||
                                    Number.isNaN(num)
                                  ) {
                                    delete (current as any)[field];
                                  } else {
                                    (current as any)[field] = num;
                                  }
                                  if (
                                    Object.keys(current).length === 0
                                  ) {
                                    delete next[row.idx];
                                  } else {
                                    next[row.idx] = current;
                                  }
                                  return next;
                                });
                              };

                              return (
                                <div
                                  key={row.idx}
                                  className="rounded border bg-neutral-50 px-3 py-2 text-[11px]"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <span className="font-medium text-neutral-800">
                                          {row.name}
                                        </span>
                                        {isEdited && (
                                          <span className="rounded-full bg-emerald-50 px-2 py-[1px] text-[9px] font-medium text-emerald-700">
                                            Edited
                                          </span>
                                        )}
                                      </div>
                                      {row.original && (
                                        <div className="text-[10px] text-neutral-500">
                                          "{row.original}"
                                        </div>
                                      )}
                                    </div>
                                    {row.grams != null && (
                                      <div className="text-[10px] text-neutral-500">
                                        {row.grams} g
                                      </div>
                                    )}
                                  </div>

                                  <div className="mt-2 grid grid-cols-4 gap-2">
                                    <div className="grid gap-1">
                                      <span className="text-[10px] text-neutral-500">
                                        kcal (auto)
                                      </span>
                                      <div className="flex h-7 items-center rounded border border-neutral-200 bg-neutral-50 px-2 text-[11px] text-neutral-800">
                                        {kcalVal}
                                      </div>
                                    </div>
                                    <div className="grid gap-1">
                                      <span className="text-[10px] text-neutral-500">
                                        Protein (g)
                                      </span>
                                      <Input
                                        type="number"
                                        className="h-7 px-1 text-[11px]"
                                        value={proteinVal}
                                        onChange={(e) =>
                                          handleFieldChange(
                                            "protein_g",
                                            e.target.value
                                          )
                                        }
                                      />
                                    </div>
                                    <div className="grid gap-1">
                                      <span className="text-[10px] text-neutral-500">
                                        Carbs (g)
                                      </span>
                                      <Input
                                        type="number"
                                        className="h-7 px-1 text-[11px]"
                                        value={carbsVal}
                                        onChange={(e) =>
                                          handleFieldChange(
                                            "carbs_g",
                                            e.target.value
                                          )
                                        }
                                      />
                                    </div>
                                    <div className="grid gap-1">
                                      <span className="text-[10px] text-neutral-500">
                                        Fat (g)
                                      </span>
                                      <Input
                                        type="number"
                                        className="h-7 px-1 text-[11px]"
                                        value={fatVal}
                                        onChange={(e) =>
                                          handleFieldChange(
                                            "fat_g",
                                            e.target.value
                                          )
                                        }
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={handleRecalcFromOverrides}
                            >
                              Recalculate totals with edited macros
                            </Button>
                            {usingUserMacros && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={handleRevertOverrides}
                              >
                                Revert to AI + USDA
                              </Button>
                            )}
                            {overrideMessage && (
                              <span className="text-[11px] text-amber-700">
                                {overrideMessage}
                              </span>
                            )}
                          </div>

                          <p className="mt-2 text-[10px] text-neutral-500">
                            Per-ingredient values are pulled from USDA via FDC
                            and then optionally adjusted by you. Once you edit
                            protein / carbs / fat for any ingredient, we flag
                            totals as “user macros” so you always know what is
                            coming from labels vs USDA.
                          </p>
                        </>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-2">
                      <p className="text-xs text-neutral-600">
                        Once you save, this recipe will appear under{" "}
                        <span className="font-semibold">“User recipes”</span> on
                        the main recipes page and can be added to your meal plan.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!canSave}
                        onClick={handleSave}
                      >
                        {isEditMode
                          ? "Save changes & go to recipes"
                          : "Save recipe & go to recipes"}
                      </Button>
                    </div>
                  </div>
                );
              })()
            )}
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Default export: wraps the inner component in Suspense.
 * This satisfies Next.js’ requirement for components using useSearchParams.
 */
export default function CustomRecipePage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-3xl p-6 text-sm text-neutral-600">
          Loading recipe editor…
        </div>
      }
    >
      <CustomRecipeInner />
    </Suspense>
  );
}

