"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getUserItem, setUserItem } from "@/lib/store";
import { computeTargets, type Profile } from "@/lib/nutrition";
import { equalSplit, total, type Dist } from "@/lib/distribution";
import { toDateKey } from "@/lib/weight";

/** -------- Types from recipes.json (we only use a few fields) -------- */
type Recipe = {
  id: string;
  name: string;
  perRecipe?: {
    kcal?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  };
  perServing?: {
    kcal?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  };
};

type MealSource = "ashoka" | "user" | "custom";

type PlannedMeal = {
  mealIndex: number;
  recipeId: string | null;
  recipeName: string | null;
  source?: MealSource;
};

type DayPlan = {
  dayIndex: number; // 0,1,2
  label: string; // "Day 1" etc.
  meals: PlannedMeal[];
};

type StoredPlan = {
  createdAt: string; // YYYY-MM-DD
  mealsPerDay: number;
  days: DayPlan[];
};

/** User recipes saved in localStorage (same source as /recipes/custom) */
type UserRecipe = {
  id: string;
  name: string;
  servings: number;
};

/** ---- Helper: same calorie calibration as dashboard ---- */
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

/** Slot key helper */
function slotKey(dayIndex: number, mealIndex: number) {
  return `${dayIndex}-${mealIndex}`;
}

/** Pick up to n recipes from pool that are not in exclude, fallback if needed */
function pickCandidates(pool: Recipe[], exclude: Set<string>, n: number): Recipe[] {
  const fresh = pool.filter((r) => !exclude.has(r.id));
  const source = fresh.length >= n ? fresh : pool; // if we run out, allow repeats

  const result: Recipe[] = [];
  const usedLocal = new Set<string>();

  const maxTries = source.length * 2;
  let tries = 0;

  while (result.length < n && tries < maxTries) {
    const idx = Math.floor(Math.random() * source.length);
    const r = source[idx];
    tries++;
    if (!r) continue;
    if (usedLocal.has(r.id)) continue;
    usedLocal.add(r.id);
    result.push(r);
  }

  return result;
}

export default function PlanPage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [dailyKcal, setDailyKcal] = useState<number | null>(null);
  const [mealDist, setMealDist] = useState<Dist | null>(null);

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [userRecipes, setUserRecipes] = useState<UserRecipe[] | null>(null);

  const [loadingRecipes, setLoadingRecipes] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // candidates per slot (Ashoka recipes only): key -> Recipe[]
  const [candidatesBySlot, setCandidatesBySlot] = useState<Record<string, Recipe[]>>({});
  // user selection per slot: key -> recipeId | null
  const [selectedBySlot, setSelectedBySlot] = useState<Record<string, string | null>>({});
  // meal source per slot: key -> "ashoka" | "user" | "custom"
  const [sourceBySlot, setSourceBySlot] = useState<Record<string, MealSource>>({});

  // flag so we only run the initial seeding once
  const [initialisedSlots, setInitialisedSlots] = useState(false);

  /** --------- Load profile + daily kcal + distribution --------- */
  useEffect(() => {
    try {
      const p = getUserItem<Profile>("profile");
      if (!p) {
        setError("No profile found. Please complete onboarding first.");
        return;
      }
      setProfile(p);

      // Base targets
      const t = computeTargets(p);

      // Personal ±10% calibration from dashboard
      const calAdj = getUserItem<number>("calAdjPct") ?? 0;
      // Auto-adjust from dashboard (if any)
      const autoAdj =
        (getUserItem<{ pct?: number }>("autoAdj")?.pct ?? 0) as number;
      const totalAdjPct = Math.max(-20, Math.min(20, calAdj + autoAdj));

      const adjusted = recalcWithCalAdj(
        { kcal: t.goalKcal, proteinG: t.proteinG, fatG: t.fatG, carbG: t.carbG },
        p,
        totalAdjPct
      );
      setDailyKcal(adjusted.kcal);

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
      setMealDist(dist);
    } catch (e) {
      console.error(e);
      setError("Could not read your saved profile. Please redo onboarding.");
    }
  }, []);

  /** --------- Load Ashoka recipes from public/data/recipes.json --------- */
  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/data/recipes.json");
        if (!res.ok) throw new Error("Failed to load recipes.json");
        const data = await res.json();
        const items: Recipe[] = data.items || [];

        // keep only recipes with some kcal estimate
        const withKcal = items.filter((r) => {
          const pr = r.perRecipe;
          const ps = r.perServing;
          const kcal = (pr?.kcal ?? 0) || (ps?.kcal ?? 0);
          return typeof kcal === "number" && kcal > 0;
        });

        setRecipes(withKcal);
      } catch (e) {
        console.error(e);
        setError("Could not load recipes. Make sure recipes.json is published.");
      } finally {
        setLoadingRecipes(false);
      }
    }
    load();
  }, []);

  /** --------- Load user recipes from localStorage (your recipes) --------- */
  useEffect(() => {
    try {
      const saved = getUserItem<UserRecipe[]>("userRecipes.v1") ?? [];
      setUserRecipes(saved);
    } catch {
      setUserRecipes([]);
    }
  }, []);

  const mealsPerDay = profile?.mealsPerDay ?? 3;

  const perMealKcal = useMemo(() => {
    if (!dailyKcal || !mealDist) return [];
    return mealDist.map((pct) => Math.round((pct / 100) * dailyKcal));
  }, [dailyKcal, mealDist]);

  /**
   * --------- Initialise sources + candidates + selections once we have data ---------
   * - Rehydrate any saved plan from mealPlan.v1 (including sources if present).
   * - Seed Ashoka candidates for Ashoka-sourced slots.
   * - If /recipes has sent us a specific choice via planner.fromRecipes,
   *   plug it into the right slot and auto-select it (Ashoka or Your recipe).
   */
  useEffect(() => {
    if (!profile || !mealDist) return;
    if (!recipes.length) return;
    if (userRecipes === null) return;
    if (initialisedSlots) return;

    const savedPlan = getUserItem<StoredPlan>("mealPlan.v1") || null;

    const usedAshoka = new Set<string>();
    const nextCandidates: Record<string, Recipe[]> = {};
    const nextSelected: Record<string, string | null> = {};
    const nextSource: Record<string, MealSource> = {};

    for (let dayIndex = 0; dayIndex < 3; dayIndex++) {
      for (let mealIndex = 0; mealIndex < mealsPerDay; mealIndex++) {
        const key = slotKey(dayIndex, mealIndex);

        let selectedId: string | null = null;
        let source: MealSource = "ashoka";

        if (
          savedPlan &&
          savedPlan.mealsPerDay === mealsPerDay &&
          Array.isArray(savedPlan.days) &&
          savedPlan.days[dayIndex]
        ) {
          const pm = savedPlan.days[dayIndex].meals?.find(
            (m) => m.mealIndex === mealIndex
          );
          if (pm) {
            selectedId = pm.recipeId ?? null;
            if (pm.source) {
              source = pm.source;
            }
          }
        }

        if (source === "ashoka") {
          let picks = pickCandidates(recipes, usedAshoka, 3);

          if (selectedId) {
            const selectedRecipe = recipes.find((r) => r.id === selectedId);
            if (selectedRecipe) {
              usedAshoka.add(selectedId);
              const filtered = picks.filter((r) => r.id !== selectedId);
              picks = [selectedRecipe, ...filtered].slice(0, 3);
            } else {
              picks.forEach((r) => usedAshoka.add(r.id));
            }
          } else {
            picks.forEach((r) => usedAshoka.add(r.id));
          }

          nextCandidates[key] = picks;
        } else {
          // For user/custom sources, we don't use Ashoka candidates.
          nextCandidates[key] = [];
        }

        nextSelected[key] = selectedId;
        nextSource[key] = source;
      }
    }

    // Check if recipes page handed us a specific recipe to plug in
    const fromRecipes = getUserItem<{
      dayIndex: number;
      mealIndex: number;
      recipeId: string;
      recipeName: string;
    }>("planner.fromRecipes");

    if (
      fromRecipes &&
      typeof fromRecipes.dayIndex === "number" &&
      typeof fromRecipes.mealIndex === "number"
    ) {
      const { dayIndex, mealIndex, recipeId } = fromRecipes;

      if (
        dayIndex >= 0 &&
        dayIndex < 3 &&
        mealIndex >= 0 &&
        mealIndex < mealsPerDay
      ) {
        const key = slotKey(dayIndex, mealIndex);

        const ashokaRecipe = recipes.find((r) => r.id === recipeId);
        const userRecipe = userRecipes.find((r) => r.id === recipeId);

        let source: MealSource = "ashoka";
        if (userRecipe) {
          source = "user";
        } else if (!ashokaRecipe) {
          // Fallback if neither list knows the id
          source = "user";
        }

        // Update source + selection for this slot
        nextSource[key] = source;
        nextSelected[key] = recipeId;

        if (source === "ashoka") {
          const existing = nextCandidates[key] || [];
          const alreadyIn = existing.some((r) => r.id === recipeId);
          let updatedForKey = existing;

          if (!alreadyIn && ashokaRecipe) {
            updatedForKey = [ashokaRecipe, ...existing];
          }

          nextCandidates[key] = updatedForKey;
        } else {
          // user source → candidates stay empty, UI will use userRecipes
          nextCandidates[key] = [];
        }

        setCandidatesBySlot(nextCandidates);
        setSelectedBySlot(nextSelected);
        setSourceBySlot(nextSource);

        // Clear the hand-off so it doesn't apply again
        setUserItem("planner.fromRecipes", null as any);
        setInitialisedSlots(true);
        return;
      }
    }

    // No special hand-off → normal behaviour
    setCandidatesBySlot(nextCandidates);
    setSelectedBySlot(nextSelected);
    setSourceBySlot(nextSource);
    setInitialisedSlots(true);
  }, [profile, recipes, mealDist, mealsPerDay, userRecipes, initialisedSlots]);

  /** --------- Auto-save current selections into mealPlan.v1 --------- */
  useEffect(() => {
    if (!profile) return;
    if (!Object.keys(selectedBySlot).length) return;

    const existing = getUserItem<StoredPlan>("mealPlan.v1");
    const createdAt = existing?.createdAt || toDateKey();

    const days: DayPlan[] = [];

    for (let dayIndex = 0; dayIndex < 3; dayIndex++) {
      const meals: PlannedMeal[] = [];
      for (let mealIndex = 0; mealIndex < mealsPerDay; mealIndex++) {
        const key = slotKey(dayIndex, mealIndex);
        const chosenId = selectedBySlot[key] ?? null;
        const source: MealSource = sourceBySlot[key] ?? "ashoka";

        let chosenName: string | null = null;

        if (chosenId) {
          if (source === "ashoka") {
            const fromCandidates = (candidatesBySlot[key] || []).find(
              (r) => r.id === chosenId
            );
            const fromRecipes = recipes.find((r) => r.id === chosenId);
            chosenName = fromCandidates?.name ?? fromRecipes?.name ?? null;
          } else if (source === "user") {
            const fromUser = userRecipes?.find((r) => r.id === chosenId);
            chosenName = fromUser?.name ?? null;
          } else {
            const fromUser = userRecipes?.find((r) => r.id === chosenId);
            const fromAshoka =
              recipes.find((r) => r.id === chosenId) ||
              (candidatesBySlot[key] || []).find((r) => r.id === chosenId);
            chosenName = fromUser?.name ?? fromAshoka?.name ?? null;
          }
        }

        meals.push({
          mealIndex,
          recipeId: chosenId,
          recipeName: chosenName,
          source,
        });
      }
      days.push({
        dayIndex,
        label: `Day ${dayIndex + 1}`,
        meals,
      });
    }

    const plan: StoredPlan = {
      createdAt,
      mealsPerDay,
      days,
    };

    setUserItem("mealPlan.v1", plan);
  }, [selectedBySlot, sourceBySlot, profile, recipes, candidatesBySlot, mealsPerDay, userRecipes]);

  if (error) {
    return (
      <div className="mx-auto max-w-4xl">
        <Card className="border-none shadow-sm">
          <CardContent className="p-6">
            <h1 className="mb-2 text-2xl font-semibold">Meal planner</h1>
            <p className="mb-4 text-neutral-600">{error}</p>
            <a href="/onboarding" className="text-emerald-700 underline text-sm">
              Go to onboarding
            </a>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!profile || dailyKcal == null || !mealDist || userRecipes === null) {
    return null;
  }

  const handleRefreshSlot = (dayIndex: number, mealIndex: number) => {
    if (!recipes.length) return;
    const key = slotKey(dayIndex, mealIndex);
    const source = sourceBySlot[key] ?? "ashoka";

    // Only makes sense for Ashoka slots
    if (source !== "ashoka") return;

    // Block: selected recipes anywhere + all candidates in other slots
    const blocked = new Set<string>();
    Object.entries(selectedBySlot).forEach(([k, id]) => {
      if (id && k !== key) blocked.add(id);
    });
    Object.entries(candidatesBySlot).forEach(([k, list]) => {
      if (k === key) return;
      list.forEach((r) => blocked.add(r.id));
    });

    const fresh = pickCandidates(recipes, blocked, 3);
    setCandidatesBySlot((prev) => ({ ...prev, [key]: fresh }));
  };

  const handleChoose = (dayIndex: number, mealIndex: number, recipeId: string) => {
    const key = slotKey(dayIndex, mealIndex);
    setSelectedBySlot((prev) => ({ ...prev, [key]: recipeId }));
  };

  const handleSavePlan = () => {
    const days: DayPlan[] = [];

    for (let dayIndex = 0; dayIndex < 3; dayIndex++) {
      const meals: PlannedMeal[] = [];
      for (let mealIndex = 0; mealIndex < mealsPerDay; mealIndex++) {
        const key = slotKey(dayIndex, mealIndex);
        const chosenId = selectedBySlot[key] ?? null;
        const source: MealSource = sourceBySlot[key] ?? "ashoka";

        let chosenName: string | null = null;

        if (chosenId) {
          if (source === "ashoka") {
            const fromCandidates = (candidatesBySlot[key] || []).find(
              (r) => r.id === chosenId
            );
            const fromRecipes = recipes.find((r) => r.id === chosenId);
            chosenName = fromCandidates?.name ?? fromRecipes?.name ?? null;
          } else if (source === "user") {
            const fromUser = userRecipes?.find((r) => r.id === chosenId);
            chosenName = fromUser?.name ?? null;
          } else {
            const fromUser = userRecipes?.find((r) => r.id === chosenId);
            const fromAshoka =
              recipes.find((r) => r.id === chosenId) ||
              (candidatesBySlot[key] || []).find((r) => r.id === chosenId);
            chosenName = fromUser?.name ?? fromAshoka?.name ?? null;
          }
        }

        meals.push({
          mealIndex,
          recipeId: chosenId,
          recipeName: chosenName,
          source,
        });
      }
      days.push({
        dayIndex,
        label: `Day ${dayIndex + 1}`,
        meals,
      });
    }

    const plan: StoredPlan = {
      createdAt: toDateKey(),
      mealsPerDay,
      days,
    };

    setUserItem("mealPlan.v1", plan);
    alert("3-day plan saved! Returning to your dashboard.");
    window.location.href = "/dashboard";
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h1 className="mb-2 text-2xl font-semibold">3-day meal planner</h1>
          <p className="text-sm text-neutral-600">
            Based on your adjusted daily target and meal distribution. For now
            we show recipe names only; we&apos;ll layer in exact portions and macros
            in the next step.
          </p>
          <div className="mt-4 grid gap-3 text-sm text-neutral-700">
            <div>
              <span className="font-medium">Daily calories:</span>{" "}
              {dailyKcal} kcal
            </div>
            <div>
              <span className="font-medium">Meals per day:</span>{" "}
              {mealsPerDay}
            </div>
            <div>
              <span className="font-medium">Per-meal targets:</span>{" "}
              {perMealKcal.length
                ? perMealKcal
                    .map((k, i) => `Meal ${i + 1}: ${k} kcal`)
                    .join(" · ")
                : "—"}
            </div>
          </div>
        </CardContent>
      </Card>

      {loadingRecipes && (
        <Card className="border-none shadow-sm">
          <CardContent className="p-6 text-sm text-neutral-600">
            Loading recipes…
          </CardContent>
        </Card>
      )}

      {!loadingRecipes && !recipes.length && (
        <Card className="border-none shadow-sm">
          <CardContent className="p-6 text-sm text-neutral-600">
            No recipes with calorie estimates found. Make sure your nutrition
            pipeline has filled <code>perRecipe.kcal</code> or{" "}
            <code>perServing.kcal</code>, and that{" "}
            <code>public/data/recipes.json</code> is up to date.
          </CardContent>
        </Card>
      )}

      {!loadingRecipes && recipes.length > 0 && (
        <>
          {/* 3 days grid */}
          <div className="grid gap-4 md:grid-cols-3">
            {[0, 1, 2].map((dayIndex) => (
              <Card key={dayIndex} className="border shadow-sm">
                <CardContent className="p-4">
                  <h2 className="mb-2 text-lg font-semibold">
                    Day {dayIndex + 1}
                  </h2>
                  <p className="mb-4 text-xs text-neutral-500">
                    Choose one recipe per meal. You can refresh options per
                    meal, search the full recipe list, or switch to your own
                    recipes or the custom recipe builder.
                  </p>

                  <div className="space-y-4">
                    {Array.from({ length: mealsPerDay }).map((_, mealIndex) => {
                      const key = slotKey(dayIndex, mealIndex);
                      const candidates = candidatesBySlot[key] || [];
                      const selectedId = selectedBySlot[key] ?? null;
                      const mealTarget = perMealKcal[mealIndex];
                      const source: MealSource = sourceBySlot[key] ?? "ashoka";

                      return (
                        <div
                          key={key}
                          className="rounded-md border bg-white p-3"
                        >
                          <div className="mb-1 flex items-center justify-between">
                            <div className="text-sm font-medium">
                              Meal {mealIndex + 1}
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              Target ~{mealTarget} kcal
                            </div>
                          </div>

                          {/* Source selector */}
                          <div className="mb-2 flex items-center justify-between">
                            <div className="text-[11px] text-neutral-600">
                              Source
                            </div>
                            <select
                              className="h-7 rounded border border-neutral-300 bg-white px-2 text-xs"
                              value={source}
                              onChange={(e) => {
                                const newSource = e.target
                                  .value as MealSource;

                                setSourceBySlot((prev) => ({
                                  ...prev,
                                  [key]: newSource,
                                }));

                                // reset selection when switching source
                                setSelectedBySlot((prev) => ({
                                  ...prev,
                                  [key]: null,
                                }));

                                // if switching to ashoka and no candidates yet, seed them
                                if (newSource === "ashoka") {
                                  setCandidatesBySlot((prev) => {
                                    if ((prev[key] ?? []).length) return prev;

                                    const blocked = new Set<string>();
                                    Object.entries(selectedBySlot).forEach(
                                      ([k, id]) => {
                                        if (id && k !== key) {
                                          blocked.add(id);
                                        }
                                      }
                                    );
                                    Object.entries(prev).forEach(
                                      ([k, list]) => {
                                        if (k === key) return;
                                        list.forEach((r) => blocked.add(r.id));
                                      }
                                    );

                                    const fresh = pickCandidates(
                                      recipes,
                                      blocked,
                                      3
                                    );
                                    return { ...prev, [key]: fresh };
                                  });
                                }
                              }}
                            >
                              <option value="ashoka">Recipes by Ashoka</option>
                              <option value="user">Your recipes</option>
                              <option value="custom">Custom recipe page</option>
                            </select>
                          </div>

                          {/* ASHOKA SOURCE */}
                          {source === "ashoka" && (
                            <>
                              <div className="space-y-2">
                                {candidates.map((r) => {
                                  const isSelected = selectedId === r.id;
                                  return (
                                    <div
                                      key={r.id}
                                      className={`flex items-center justify-between rounded-md border px-2 py-1 text-sm ${
                                        isSelected
                                          ? "border-emerald-600 bg-emerald-50"
                                          : "border-neutral-200 bg-white"
                                      }`}
                                    >
                                      <span className="line-clamp-2 pr-2">
                                        {r.name}
                                      </span>
                                      <Button
                                        size="sm"
                                        variant={
                                          isSelected ? "secondary" : "outline"
                                        }
                                        onClick={() =>
                                          handleChoose(
                                            dayIndex,
                                            mealIndex,
                                            r.id
                                          )
                                        }
                                      >
                                        {isSelected ? "Selected" : "Choose"}
                                      </Button>
                                    </div>
                                  );
                                })}
                                {!candidates.length && (
                                  <div className="text-xs text-neutral-500">
                                    No options yet. Try refreshing.
                                  </div>
                                )}
                              </div>

                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    handleRefreshSlot(dayIndex, mealIndex)
                                  }
                                >
                                  Refresh options
                                </Button>

                                {/* Search in full Ashoka recipes list for this slot */}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  asChild
                                >
                                  <a
                                    href={`/recipes?from=plan&source=ashoka&day=${dayIndex}&meal=${mealIndex}`}
                                  >
                                    Search recipes
                                  </a>
                                </Button>
                              </div>

                              {selectedId && (
                                <div className="mt-2 text-xs text-emerald-700">
                                  Chosen:{" "}
                                  {
                                    (candidates.find(
                                      (c) => c.id === selectedId
                                    ) ??
                                      recipes.find(
                                        (r) => r.id === selectedId
                                      ))?.name
                                  }
                                </div>
                              )}
                            </>
                          )}

                          {/* YOUR RECIPES SOURCE */}
                          {source === "user" && (
                            <div className="mt-1 space-y-2">
                              {userRecipes.length ? (
                                <>
                                  <select
                                    className="h-8 w-full rounded border border-neutral-300 bg-white px-2 text-xs"
                                    value={selectedId ?? ""}
                                    onChange={(e) => {
                                      const id = e.target.value || null;
                                      setSelectedBySlot((prev) => ({
                                        ...prev,
                                        [key]: id,
                                      }));
                                    }}
                                  >
                                    <option value="">
                                      Choose one of your recipes
                                    </option>
                                    {userRecipes.map((ur) => (
                                      <option key={ur.id} value={ur.id}>
                                        {ur.name}
                                      </option>
                                    ))}
                                  </select>
                                  {selectedId && (
                                    <div className="text-xs text-emerald-700">
                                      Chosen:{" "}
                                      {userRecipes.find(
                                        (r) => r.id === selectedId
                                      )?.name ?? "Your recipe"}
                                    </div>
                                  )}
                                </>
                              ) : (
                                <div className="text-xs text-neutral-500">
                                  You do not have any saved recipes yet. Create
                                  one in the Recipes view.
                                </div>
                              )}

                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  asChild
                                >
                                  <a
                                    href={`/recipes?from=plan&source=user&day=${dayIndex}&meal=${mealIndex}`}
                                  >
                                    Open your recipes
                                  </a>
                                </Button>
                              </div>
                            </div>
                          )}

                          {/* CUSTOM RECIPE PAGE SOURCE */}
                          {source === "custom" && (
                            <div className="mt-1 space-y-2">
                              <p className="text-xs text-neutral-600">
                                Go to the custom recipe builder for this meal.
                                After saving a recipe, you can pick it under
                                &quot;Your recipes&quot; or send it here
                                directly using &quot;Use for planner&quot; in
                                the recipes view.
                              </p>
                              <Button
                                type="button"
                                size="sm"
                                asChild
                              >
                                <a
                                  href={`/recipes/custom?from=plan&day=${dayIndex}&meal=${mealIndex}`}
                                >
                                  Go to custom recipe page
                                </a>
                              </Button>

                              {selectedId && (
                                <div className="mt-2 text-xs text-emerald-700">
                                  Chosen:{" "}
                                  {userRecipes.find(
                                    (r) => r.id === selectedId
                                  )?.name ??
                                    candidates.find(
                                      (c) => c.id === selectedId
                                    )?.name ??
                                    recipes.find(
                                      (r) => r.id === selectedId
                                    )?.name ??
                                    "Custom recipe"}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="border-none shadow-sm">
            <CardContent className="flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-lg font-semibold">
                  Save this 3-day plan
                </h3>
                <p className="text-sm text-neutral-600">
                  Your choices are already saved as you go. Clicking below will
                  confirm and take you to the dashboard.
                </p>
              </div>
              <Button type="button" onClick={handleSavePlan}>
                Save plan &amp; go to dashboard
              </Button>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
