"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { computeTargets, type Profile } from "@/lib/nutrition";
import { equalSplit, clampPercent, total, type Dist } from "@/lib/distribution";
import { getUserItem, setUserItem } from "@/lib/store";
import { getUser } from "@/lib/auth";
import { useEffect, useMemo, useState } from "react";
import {
  last7DayAvg,
  weeklyChange,
  getEntries,
  toDateKey,
  upsertMany,
  last7Stats,
  type WeightEntry,
} from "@/lib/weight";

/** ---------------- Calorie calibration helpers ---------------- */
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
  return { kcal: newKcal, proteinG: Math.round(base.proteinG), fatG: Math.round(fatG), carbG };
}

/** ---------------- Auto-adjust model ---------------- */
type AutoAdjState = {
  pct: number; // cumulative auto % applied (+/-)
  lastApplied?: string; // YYYY-MM-DD
  history?: {
    date: string;
    changePct: number;
    reason: string;
    deltaKg?: number | null;
    a1?: number | null;
    a0?: number | null;
    guards?: string[];
  }[];
};

function loadAuto(): AutoAdjState {
  return getUserItem<AutoAdjState>("autoAdj") || { pct: 0, history: [] };
}
function saveAuto(state: AutoAdjState) {
  setUserItem("autoAdj", state);
}
function daysSince(dateKey?: string): number | null {
  if (!dateKey) return null;
  const last = new Date(dateKey);
  const now = new Date();
  const diff = Math.floor((+now - +last) / (1000 * 60 * 60 * 24));
  return diff;
}

// Decide a ±5% / 0% suggestion based on goal & weekly delta
function suggestWeeklyChange(goal: Profile["goal"], deltaKg: number | null) {
  if (deltaKg == null) return { pct: 0, reason: "Not enough trend data." };

  // desired weekly ranges (kg/week)
  let lower = 0,
    upper = 0;
  if (goal === "lose_fast") {
    lower = -1.0;
    upper = -0.5;
  } else if (goal === "lose_keep_muscle") {
    lower = -0.75;
    upper = -0.25;
  } else if (goal === "recomp" || goal === "maintain") {
    lower = -0.1;
    upper = +0.1;
  } else if (goal === "lean_gain") {
    lower = +0.1;
    upper = +0.25;
  } else if (goal === "gain") {
    lower = +0.25;
    upper = +0.5;
  }

  if (deltaKg < lower) {
    return { pct: +5, reason: `Losing too fast (${deltaKg} kg/wk < ${lower}). Add +5% kcal.` };
  } else if (deltaKg > upper) {
    return { pct: -5, reason: `Too slow toward goal (${deltaKg} kg/wk > ${upper}). Cut −5% kcal.` };
  } else {
    return {
      pct: 0,
      reason: `Trend ${deltaKg} kg/wk within target range [${lower}, ${upper}].`,
    };
  }
}

/** ---------------- Meal plan summary normaliser ---------------- */

type NormalizedMeal = {
  label: string;
  recipeId?: string;
};

type NormalizedDay = {
  label: string;
  meals: NormalizedMeal[];
};

function loadRawMealPlan(): any | null {
  return (
    getUserItem("mealPlan.v1") ??
    getUserItem("mealPlan") ??
    getUserItem("plan.v1") ??
    null
  );
}

function normalizePlan(raw: any): NormalizedDay[] {
  if (!raw) return [];

  const rawDays = Array.isArray(raw)
    ? raw
    : Array.isArray(raw.days)
    ? raw.days
    : [];

  return rawDays.map((d: any, dayIdx: number) => {
    const label =
      d.label ??
      d.dateKey ??
      (typeof d.index === "number" ? `Day ${d.index + 1}` : `Day ${dayIdx + 1}`);

    const rawMeals = Array.isArray(d.meals) ? d.meals : [];

    const meals: NormalizedMeal[] = rawMeals.map((m: any, mealIdx: number) => ({
      label:
        m.slotLabel ??
        m.slotName ??
        m.label ??
        m.name ??
        `Meal ${mealIdx + 1}`,
      recipeId: m.selectedRecipeId ?? m.recipeId ?? m.id,
    }));

    return { label, meals };
  });
}

type BodyTab = "add" | "weight" | "sleep";
type BodyRange = "7d" | "30d";

export default function DashboardPage() {
  const user = getUser();

  // Redirect admins away from user dashboard (no hooks from next/navigation)
  useEffect(() => {
    if (user?.role === "admin" && typeof window !== "undefined") {
      window.location.replace("/admin");
    }
  }, [user]);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Personal ±10%
  const [calAdjPct, setCalAdjPct] = useState<number>(0);

  // Auto-adjust
  const [auto, setAuto] = useState<AutoAdjState>({ pct: 0, history: [] });

  // Body data & AI logging
  const [entries, setEntries] = useState<WeightEntry[]>([]);
  const [bodyTab, setBodyTab] = useState<BodyTab>("add");
  const [bodyRange, setBodyRange] = useState<BodyRange>("7d");
  const [aiLogText, setAiLogText] = useState("");
  const [aiLogLoading, setAiLogLoading] = useState(false);
  const [aiLogError, setAiLogError] = useState<string | null>(null);
  const [aiLogSuccess, setAiLogSuccess] = useState<string | null>(null);
  const [showBodyLog, setShowBodyLog] = useState(false);

  // Meal plan summary
  const [planDays, setPlanDays] = useState<NormalizedDay[]>([]);

  // Load stored stuff
  useEffect(() => {
    try {
      const p = getUserItem<Profile>("profile");
      if (!p) {
        setError("No profile found. Please complete onboarding first.");
        return;
      }
      setProfile(p);

      // Load personal calibration (tolerant to number or string)
      const rawCal = getUserItem<any>("calAdjPct");
      if (typeof rawCal === "number") {
        setCalAdjPct(rawCal);
      } else if (typeof rawCal === "string") {
        const n = Number(rawCal);
        if (!Number.isNaN(n)) setCalAdjPct(n);
      }

      setAuto(loadAuto());

      setEntries(getEntries());

      // Load meal plan summary
      const rawPlan = loadRawMealPlan();
      setPlanDays(normalizePlan(rawPlan));

      // Body database preferences
      const savedTab = getUserItem<string>("dashboard.bodyTab");
      if (savedTab === "add" || savedTab === "weight" || savedTab === "sleep") {
        setBodyTab(savedTab as BodyTab);
      }
      const savedRange = getUserItem<string>("dashboard.bodyRange");
      if (savedRange === "7d" || savedRange === "30d") {
        setBodyRange(savedRange as BodyRange);
      }
    } catch {
      setError("Could not read your saved profile. Please redo onboarding.");
    }
  }, []);

  // Persist personal calibration
  useEffect(() => {
    setUserItem("calAdjPct", calAdjPct);
  }, [calAdjPct]);

  // Persist body database prefs
  useEffect(() => {
    setUserItem("dashboard.bodyTab", bodyTab);
  }, [bodyTab]);

  useEffect(() => {
    setUserItem("dashboard.bodyRange", bodyRange);
  }, [bodyRange]);

  if (error) {
    return (
      <div className="grid gap-6">
        <Card className="border-none shadow-sm">
          <CardContent className="p-6">
            <h2 className="mb-2 text-2xl font-semibold">Setup needed</h2>
            <p className="mb-2 text-neutral-600">{error}</p>
            <a className="text-emerald-700 underline" href="/onboarding">
              Go to Onboarding
            </a>
          </CardContent>
        </Card>
      </div>
    );
  }
  if (!profile) return null;

  // Targets
  const t = computeTargets(profile);

  // Total calibration = personal ±10 + auto
  const totalAdjPct = Math.max(
    -20,
    Math.min(20, (calAdjPct ?? 0) + (auto.pct ?? 0))
  ); // clamp ±20% overall

  const adjusted = recalcWithCalAdj(
    { kcal: t.goalKcal, proteinG: t.proteinG, fatG: t.fatG, carbG: t.carbG },
    profile,
    totalAdjPct
  );

  // Calibration kcal deltas (so user sees actual change)
  const baseKcal = t.goalKcal;
  const personalDeltaKcal = Math.round(((calAdjPct ?? 0) / 100) * baseKcal);
  const autoDeltaKcal = Math.round(((auto.pct ?? 0) / 100) * baseKcal);
  const totalDeltaKcal = personalDeltaKcal + autoDeltaKcal;

  // Macro kcal split for pie chart
  const proteinKcal = adjusted.proteinG * 4;
  const carbKcal = adjusted.carbG * 4;
  const fatKcal = adjusted.fatG * 9;
  const macroTotalKcal = proteinKcal + carbKcal + fatKcal || 1;
  const proteinPct = Math.round((proteinKcal / macroTotalKcal) * 100);
  const carbPct = Math.round((carbKcal / macroTotalKcal) * 100);
  const fatPct = 100 - proteinPct - carbPct;

  // Trend & guards (these still use the global entries store)
  const avg7 = last7DayAvg();
  const trend = weeklyChange(); // delta between last 7 vs prev 7
  const { count, sodiumDays, avgSleep } = last7Stats();

  // Decide suggestion (if eligible this week)
  const since = daysSince(auto.lastApplied);
  const canApplyThisWeek = since == null || since >= 7;
  const guards: string[] = [];
  if (count < 4) guards.push("Need at least 4 weigh-ins in the last 7 days.");
  if (sodiumDays >= 3) guards.push("High-sodium flagged on ≥3 of last 7 days.");
  if (avgSleep != null && avgSleep < 6) guards.push("Average sleep < 6h in last 7 days.");

  const noisyWeek = guards.length > 0;
  const suggestion = suggestWeeklyChange(profile.goal, trend.deltaKg);
  const suggestedPct = !canApplyThisWeek || noisyWeek ? 0 : suggestion.pct;
  const suggestionReason = !canApplyThisWeek
    ? "Already adjusted within the last 7 days."
    : noisyWeek
    ? "Week considered noisy. Skipping auto-adjust."
    : suggestion.reason;

  // Actions
  const applySuggestion = () => {
    if (!canApplyThisWeek) {
      alert("You can only apply one adjustment every 7 days.");
      return;
    }
    if (suggestedPct === 0) {
      alert("No change suggested this week.");
      return;
    }
    const today = toDateKey();
    const next: AutoAdjState = {
      pct: Math.max(-20, Math.min(20, (auto.pct ?? 0) + suggestedPct)),
      lastApplied: today,
      history: [
        ...(auto.history || []),
        {
          date: today,
          changePct: suggestedPct,
          reason: suggestion.reason,
          deltaKg: trend.deltaKg,
          a1: trend.a1,
          a0: trend.a0,
          guards,
        },
      ],
    };
    setAuto(next);
    saveAuto(next);
    alert(`Applied ${suggestedPct > 0 ? "+" : ""}${suggestedPct}% for this week.`);
  };

  const snoozeWeek = () => {
    const today = toDateKey();
    const next: AutoAdjState = {
      ...auto,
      lastApplied: today,
      history: [
        ...(auto.history || []),
        {
          date: today,
          changePct: 0,
          reason: "Snoozed (no change applied).",
          deltaKg: trend.deltaKg,
          a1: trend.a1,
          a0: trend.a0,
          guards,
        },
      ],
    };
    setAuto(next);
    saveAuto(next);
    alert("Snoozed auto-adjust for a week.");
  };

  // AI logging: body data
  const handleAiLogSubmit = async () => {
    if (!aiLogText.trim()) {
      setAiLogError("Please add at least one line to log.");
      setAiLogSuccess(null);
      return;
    }

    setAiLogLoading(true);
    setAiLogError(null);
    setAiLogSuccess(null);

    try {
      const res = await fetch("/api/body-log/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: aiLogText }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || "Failed to log data with AI.");
      }

      const data = await res.json();
      if (!data?.ok || !Array.isArray(data.entries)) {
        throw new Error(data?.error || "AI logger returned an unexpected response.");
      }

      // entries should be WeightEntry-like: { date, weightKg?, sleepHours?, note? }
      upsertMany(data.entries as WeightEntry[]);
      const updated = getEntries();
      setEntries(updated);
      setAiLogText("");
      setAiLogSuccess(
        `Saved ${data.entries.length} day${data.entries.length === 1 ? "" : "s"} from your log.`
      );
    } catch (e: any) {
      setAiLogError(e?.message || "Something went wrong while logging with AI.");
    } finally {
      setAiLogLoading(false);
    }
  };

  return (
    <div className="grid gap-6">
      {/* Header + Edit */}
      <Card className="border-none shadow-sm">
        <CardContent className="flex items-center justify-between p-6">
          <div>
            <h2 className="text-2xl font-semibold">Your Daily Targets</h2>
            <p className="text-sm text-neutral-600">
              {user ? `Signed in as ${user.email}` : "Not signed in"}
            </p>
          </div>
          <div className="flex gap-2">
            <a href="/account">
              <Button variant="secondary">Edit information</Button>
            </a>
            <a href="/onboarding">
              <Button>Go through onboarding</Button>
            </a>
          </div>
        </CardContent>
      </Card>

      {/* Calibration breakdown */}
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h3 className="mb-2 text-xl font-semibold">Personal calibration</h3>
          <p className="mb-4 text-sm text-neutral-600">
            Fine-tune calories (±10%) without lowering protein.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={calAdjPct === -10 ? "default" : "secondary"}
              onClick={() => setCalAdjPct(-10)}
            >
              –10%
            </Button>
            <Button
              variant={calAdjPct === 0 ? "default" : "secondary"}
              onClick={() => setCalAdjPct(0)}
            >
              0% (start)
            </Button>
            <Button
              variant={calAdjPct === 10 ? "default" : "secondary"}
              onClick={() => setCalAdjPct(10)}
            >
              +10%
            </Button>
          </div>

          {/* Manual input for personal calibration */}
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-neutral-700">
            <label className="flex items-center gap-2">
              Personal calibration:
              <Input
                type="number"
                className="h-8 w-20"
                value={calAdjPct}
                onChange={(e) => {
                  const num = Number(e.target.value);
                  if (Number.isNaN(num)) {
                    setCalAdjPct(0);
                    return;
                  }
                  const clamped = Math.max(-10, Math.min(10, Math.round(num)));
                  setCalAdjPct(clamped);
                }}
              />
              <span className="text-neutral-500">%</span>
            </label>
            <span className="text-xs text-neutral-500">
              Range −10% to +10%. Only calories adjust, protein stays fixed.
            </span>
          </div>

          {/* Show calibration effect in kcal */}
          <div className="mt-2 text-xs text-neutral-600 md:text-sm">
            Personal:{" "}
            <b>
              {calAdjPct > 0 ? `+${calAdjPct}%` : `${calAdjPct}%`}
            </b>{" "}
            ({personalDeltaKcal >= 0 ? "+" : ""}
            {personalDeltaKcal} kcal) · Auto:{" "}
            <b>{auto.pct > 0 ? `+${auto.pct}%` : `${auto.pct}%`}</b>{" "}
            ({autoDeltaKcal >= 0 ? "+" : ""}
            {autoDeltaKcal} kcal) · Total:{" "}
            <b>
              {totalAdjPct > 0 ? `+${totalAdjPct}%` : `${totalAdjPct}%`}
            </b>{" "}
            ({totalDeltaKcal >= 0 ? "+" : ""}
            {totalDeltaKcal} kcal)
          </div>
        </CardContent>
      </Card>

      {/* Adjusted Targets + Macro pie */}
      <Card className="border-none shadow-sm">
        <CardContent className="space-y-4 p-6">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="flex-1">
              <h3 className="mb-2 text-xl font-semibold">Adjusted daily targets</h3>
              <p className="mb-3 text-sm text-neutral-600">
                Protein stays fixed; carbs/fats adapt to your total calibration.
              </p>
              <div className="grid gap-2 text-neutral-800">
                <Row label="Calories">{adjusted.kcal} kcal</Row>
                <Row label="Protein (fixed)">{adjusted.proteinG} g</Row>
                <Row label="Carbs">{adjusted.carbG} g</Row>
                <Row label="Fat">{adjusted.fatG} g</Row>
              </div>
              <div className="mt-3 text-xs text-neutral-500">
                Base before calibration: {t.goalKcal} kcal · Total adj:{" "}
                {totalAdjPct > 0 ? `+${totalAdjPct}%` : `${totalAdjPct}%`} (
                {totalDeltaKcal >= 0 ? "+" : ""}
                {totalDeltaKcal} kcal)
              </div>
            </div>

            <div className="flex flex-col items-center gap-2 md:w-64">
              <div className="text-sm font-medium text-neutral-800">
                Macro calorie split
              </div>
              <MacroPie proteinKcal={proteinKcal} carbKcal={carbKcal} fatKcal={fatKcal} />
              <div className="mt-2 space-y-1 text-xs text-neutral-700">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                  Protein: {adjusted.proteinG} g · {proteinPct}%
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full bg-blue-500" />
                  Carbs: {adjusted.carbG} g · {carbPct}%
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full bg-orange-400" />
                  Fat: {adjusted.fatG} g · {fatPct}%
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Explain my numbers */}
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h3 className="mb-2 text-xl font-semibold">Explain my numbers</h3>
          <ul className="list-disc space-y-1 pl-5 text-neutral-700">
            <li>
              <b>BMR (Mifflin–St Jeor):</b> {t.bmr} kcal/day
            </li>
            <li>
              <b>Lifestyle Activity (PAL):</b> {t.pal} → <b>Baseline TDEE:</b>{" "}
              {t.tdeeBase} kcal/day
            </li>
            <li>
              <b>+ Training:</b> {t.exerciseKcalDaily} kcal/day
            </li>
            <li>
              <b>Metabolism modifier:</b>{" "}
              {t.metabAdjPct >= 0
                ? `+${t.metabAdjPct}%`
                : `${t.metabAdjPct}%`}{" "}
              → <b>TDEE:</b> {t.tdee} kcal/day
            </li>
            {t.goalRateNote && <li>{t.goalRateNote}</li>}
            <li>
              <b>Target Calories (before calibration):</b> {t.goalKcal} kcal/day
            </li>
            <li>
              <b>Total calibration:</b> Personal {calAdjPct}%, Auto {auto.pct}%,
              → <b>Adjusted:</b> {adjusted.kcal} kcal/day
            </li>
          </ul>
        </CardContent>
      </Card>

      {/* Weekly Auto-Adjust */}
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h3 className="mb-2 text-xl font-semibold">Weekly Auto-Adjust</h3>
          <p className="mb-3 text-sm text-neutral-600">
            We check your 7-day average vs the previous week and suggest a small
            change. We ignore noisy weeks (too few logs, salty meals, low
            sleep) and never adjust more than once per 7 days.
          </p>

          <div className="grid gap-3 md:grid-cols-3">
            <Stat label="7-day avg (kg)" value={avg7 ?? "—"} />
            <Stat
              label="Weekly change (kg)"
              value={
                trend.deltaKg == null
                  ? "—"
                  : trend.deltaKg > 0
                  ? `+${trend.deltaKg}`
                  : `${trend.deltaKg}`
              }
            />
            <Stat
              label="Eligibility"
              value={(() => {
                if (daysSince(auto.lastApplied) != null && daysSince(auto.lastApplied)! < 7)
                  return "Wait a week";
                if (count < 4) return "Need ≥4 logs";
                if (sodiumDays >= 3) return "Too many salty days";
                if (avgSleep != null && avgSleep < 6) return "Low sleep week";
                return "OK";
              })()}
            />
          </div>

          <div className="mt-3 text-sm text-neutral-700">
            Suggestion:{" "}
            <b>
              {suggestedPct > 0
                ? `+${suggestedPct}% kcal`
                : suggestedPct < 0
                ? `${suggestedPct}% kcal`
                : "no change"}
            </b>
            <span className="ml-2 text-neutral-500">({suggestionReason})</span>
          </div>

          {!!guards.length && (
            <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
              We’re cautious this week:
              <ul className="list-disc pl-5">
                {guards.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 flex gap-3">
            <Button onClick={applySuggestion} disabled={suggestedPct === 0}>
              Apply suggested change
            </Button>
            <Button variant="secondary" onClick={snoozeWeek}>
              Snooze a week
            </Button>
          </div>

          {!!(auto.history && auto.history.length) && (
            <div className="mt-6">
              <div className="mb-2 text-sm font-medium text-neutral-700">
                Adjustment history
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-neutral-600">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Change</th>
                      <th className="py-2 pr-3">Reason</th>
                      <th className="py-2 pr-3">Δ kg/wk</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auto.history!
                      .slice()
                      .reverse()
                      .map((h, i) => (
                        <tr key={i} className="border-b last:border-b-0">
                          <td className="py-2 pr-3">{h.date}</td>
                          <td className="py-2 pr-3">
                            {h.changePct > 0
                              ? `+${h.changePct}%`
                              : `${h.changePct}%`}
                          </td>
                          <td className="py-2 pr-3">{h.reason}</td>
                          <td className="py-2 pr-3">
                            {h.deltaKg == null
                              ? "—"
                              : h.deltaKg > 0
                              ? `+${h.deltaKg}`
                              : `${h.deltaKg}`}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-neutral-500">
                Auto adjustment never exceeds ±20% total when combined with
                personal calibration.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Body database: AI logging + weight/sleep graphs + entries */}
      <Card className="border-none shadow-sm">
        <CardContent className="space-y-4 p-6">
          <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
            <div className="space-y-3">
              <h3 className="text-xl font-semibold">Body database</h3>
              <p className="text-sm text-neutral-600">
                A simple body log for weight, sleep, and notes. Type like a human, AI keeps it structured.
              </p>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-medium uppercase tracking-wide text-neutral-600">
                Body data view
              </div>
              <div className="inline-flex rounded-full border bg-neutral-50 p-1 text-sm shadow-sm">
                {(["add", "weight", "sleep"] as BodyTab[]).map((tab) => {
                  const label =
                    tab === "add" ? "Add data" : tab === "weight" ? "Weight data" : "Sleep data";
                  const active = bodyTab === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setBodyTab(tab)}
                      className={[
                        "rounded-full px-4 py-2 text-sm font-medium transition-colors",
                        active
                          ? "bg-neutral-900 text-white"
                          : "text-neutral-700 hover:bg-neutral-100",
                      ].join(" ")}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {bodyTab !== "add" && (
                <div className="inline-flex rounded-full border bg-neutral-50 p-1 text-xs shadow-sm">
                  {(["7d", "30d"] as BodyRange[]).map((range) => {
                    const label = range === "7d" ? "Last 7 days" : "Last 30 days";
                    const active = bodyRange === range;
                    return (
                      <button
                        key={range}
                        type="button"
                        onClick={() => setBodyRange(range)}
                        className={[
                          "rounded-full px-3 py-2 text-[11px] font-medium transition-colors",
                          active
                            ? "bg-neutral-900 text-white"
                            : "text-neutral-700 hover:bg-neutral-100",
                        ].join(" ")}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Toggleable entries table */}
          <div className="mt-2 flex items-center justify-between">
            <div className="text-sm font-medium text-neutral-800">
              Body data log
            </div>
            <button
              type="button"
              onClick={() => setShowBodyLog((v) => !v)}
              className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-900"
            >
              {showBodyLog ? "Hide log" : "Show log"}
            </button>
          </div>
          {showBodyLog && <BodyEntriesTable entries={entries} />}

          {bodyTab === "add" && (
            <div className="mt-4 space-y-3 rounded-lg border bg-neutral-50 p-4 text-sm">
              <div className="text-sm font-medium text-neutral-800">
                Add body data with AI
              </div>
              <p className="text-xs text-neutral-600">
                One day per line. Mention date, weight, sleep hours, and any
                notes. AI will detect{" "}
                <span className="font-medium">
                  date, weight, sleep time, and notes
                </span>{" "}
                automatically.
              </p>
              <div className="rounded-md border bg-white p-3 text-xs text-neutral-700">
                Examples:
                <br />
                2025-12-05 weight 76.5 kg, slept 6 hours, I was travelling
                <br />
                5 Dec 2025 75.9 kg, 7h sleep, heavy dinner
                <br />
                yesterday 76.2kg, 5.5 hours sleep, high stress
              </div>
              <textarea
                className="min-h-[120px] w-full rounded-md border bg-white p-3 text-sm outline-none"
                value={aiLogText}
                onChange={(e) => setAiLogText(e.target.value)}
                placeholder={
                  "Type one day per line, for example:\n2025-12-05 weight 76.5 kg slept 6 hours, I was travelling\n2025-12-06 76.1kg, 7h sleep, late dinner"
                }
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  onClick={handleAiLogSubmit}
                  disabled={aiLogLoading}
                >
                  {aiLogLoading ? "Logging with AI…" : "Use AI to log data"}
                </Button>
                <span className="text-xs text-neutral-500">
                  Multiple lines are allowed. Each line = one day.
                </span>
              </div>
              {aiLogError && (
                <p className="text-xs text-red-700">
                  {aiLogError}
                </p>
              )}
              {aiLogSuccess && (
                <p className="text-xs text-emerald-700">
                  {aiLogSuccess}
                </p>
              )}
            </div>
          )}

          {bodyTab === "weight" && (
            <WeightChartSection entries={entries} range={bodyRange} />
          )}

          {bodyTab === "sleep" && (
            <SleepChartSection entries={entries} range={bodyRange} />
          )}
        </CardContent>
      </Card>

      {/* Current 3-day meal plan summary */}
      {planDays.length > 0 && (
        <Card className="border-none shadow-sm">
          <CardContent className="flex items-center justify-between p-6">
            <div>
              <h3 className="text-lg font-semibold">Current 3-day meal plan</h3>
              <p className="text-sm text-neutral-600">
                A quick overview of what you picked in the planner.
              </p>
              <div className="mt-3 space-y-1 text-sm text-neutral-800">
                {planDays.map((day, idx) => (
                  <div key={idx}>
                    <span className="font-medium">{day.label}: </span>
                    {day.meals.length === 0 ? (
                      <span className="text-neutral-500">
                        No meals configured.
                      </span>
                    ) : (
                      <span className="text-neutral-700">
                        {day.meals
                          .map((m) =>
                            m.recipeId
                              ? `${m.label}: chosen`
                              : `${m.label}: not chosen`
                          )
                          .join(" · ")}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <a href="/plan">
                <Button variant="secondary">Edit plan</Button>
              </a>
              <a href="/cook">
                <Button>Cooking view</Button>
              </a>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Meal planner entry point */}
      <Card className="border-none shadow-sm">
        <CardContent className="flex items-center justify-between p-6">
          <div>
            <h3 className="text-lg font-semibold">Plan your meals</h3>
            <p className="text-sm text-neutral-600">
              Generate a 3-day meal plan with recipe options tailored to your
              daily targets.
            </p>
          </div>
          <div className="flex gap-2">
            <a href="/plan">
              <Button variant="secondary">Open meal planner</Button>
            </a>
            <a href="/cook">
              <Button>Cooking view</Button>
            </a>
          </div>
        </CardContent>
      </Card>

      {/* Meal Distribution Editor uses final ADJUSTED calories */}
      <DistributionEditor dailyKcal={adjusted.kcal} />
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between rounded-lg border bg-white px-4 py-2">
      <span className="text-neutral-600">{label}</span>
      <span className="font-medium">{children}</span>
    </div>
  );
}
function Stat({ label, value }: { label: string | number; value: string | number }) {
  return (
    <div className="rounded-lg border bg-white px-4 py-3">
      <div className="text-[11px] uppercase tracking-wide text-neutral-500">
        {label}
      </div>
      <div className="text-sm font-medium">{value}</div>
    </div>
  );
}

/** --- Distribution Editor --- */
function DistributionEditor({ dailyKcal }: { dailyKcal: number }) {
  const meals = getUserItem<number>("profile")?.mealsPerDay ?? 3;

  const initial = useMemo<Dist>(() => {
    const raw = getUserItem<Dist>("dist");
    if (
      raw &&
      Array.isArray(raw) &&
      raw.length >= 2 &&
      raw.length <= 6 &&
      total(raw) === 100
    ) {
      return raw;
    }
    return equalSplit(meals);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meals]);

  const [dist, setDist] = useState<Dist>(initial);

  useEffect(() => {
    if (dist.length !== meals) setDist(equalSplit(meals));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meals]);

  const handleChange = (idx: number, value: number) => {
    const next = [...dist];
    next[idx] = clampPercent(value);
    let sum = total(next);
    const last = next.length - 1;
    if (idx !== last) next[last] = clampPercent(next[last] + (100 - sum));
    else next[0] = clampPercent(next[0] + (100 - sum));
    sum = total(next);
    if (sum !== 100) next[0] = clampPercent(next[0] + (100 - sum));
    setDist(next);
  };

  const save = () => {
    setUserItem("dist", dist);
  };

  const perMeal = dist.map((pct) => Math.round((pct / 100) * dailyKcal));

  return (
    <Card className="border-none shadow-sm">
      <CardContent className="p-6">
        <h3 className="mb-2 text-xl font-semibold">Meal Distribution</h3>
        <p className="mb-4 text-neutral-600">
          Set what % of your daily calories each meal should have. Totals must
          equal 100%.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-neutral-600">
                <th className="py-2 pr-3">Meal</th>
                <th className="py-2 pr-3">% of daily kcal</th>
                <th className="py-2 pr-3">kcal</th>
              </tr>
            </thead>
            <tbody>
              {dist.map((pct, i) => (
                <tr key={i} className="border-b last:border-b-0">
                  <td className="py-2 pr-3">Meal {i + 1}</td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        value={pct}
                        onChange={(e) =>
                          handleChange(i, Number(e.target.value))
                        }
                        className="w-24"
                      />
                      <span className="text-neutral-500">%</span>
                    </div>
                  </td>
                  <td className="py-2 pr-3">{perMeal[i]} kcal</td>
                </tr>
              ))}
              <tr>
                <td className="py-2 pr-3 font-medium">Total</td>
                <td className="py-2 pr-3 font-medium">{total(dist)}%</td>
                <td className="py-2 pr-3 font-medium">
                  {perMeal.reduce((a, b) => a + b, 0)} kcal
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex gap-3">
          <Button
            variant="secondary"
            onClick={() => setDist(equalSplit(meals))}
          >
            Even split
          </Button>
          <Button onClick={save}>Save distribution</Button>
        </div>
        <p className="mt-3 text-xs text-neutral-500">
          These kcal reflect your total calibration (personal + auto).
        </p>
      </CardContent>
    </Card>
  );
}

/** --- Macro Pie (simple conic gradient) --- */
function MacroPie({
  proteinKcal,
  carbKcal,
  fatKcal,
}: {
  proteinKcal: number;
  carbKcal: number;
  fatKcal: number;
}) {
  const total = proteinKcal + carbKcal + fatKcal || 1;
  const pAngle = (proteinKcal / total) * 360;
  const cAngle = (carbKcal / total) * 360;
  const pEnd = pAngle;
  const cEnd = pAngle + cAngle;

  const backgroundImage = `conic-gradient(
    #22c55e 0deg ${pEnd}deg,
    #3b82f6 ${pEnd}deg ${cEnd}deg,
    #f97316 ${cEnd}deg 360deg
  )`;

  return (
    <div
      className="flex h-32 w-32 items-center justify-center rounded-full border border-neutral-200 bg-white shadow-sm"
      style={{ backgroundImage }}
    >
      <div className="h-16 w-16 rounded-full bg-white" />
    </div>
  );
}

/** ----- Date helpers for body charts ----- */

// Convert any date string from the logger into a timestamp.
function entryToTimestamp(dateStr: string | undefined): number | null {
  if (!dateStr) return null;

  // Try as-is first
  let d = new Date(dateStr);
  if (!Number.isNaN(+d)) return d.getTime();

  // Try first 10 characters (ISO core)
  const core = dateStr.slice(0, 10);
  if (core) {
    d = new Date(core);
    if (!Number.isNaN(+d)) return d.getTime();
  }

  return null;
}

// For table sorting: newest first
function compareEntriesByDateDesc(a: WeightEntry, b: WeightEntry): number {
  const ta = entryToTimestamp(a.date) ?? 0;
  const tb = entryToTimestamp(b.date) ?? 0;
  return tb - ta;
}

function shortDate(dateStr: string) {
  const ts = entryToTimestamp(dateStr);
  if (!ts) return dateStr;
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}-${dd}`;
}

/** --- Helpers for body charts --- */
function filterEntriesByRange(entries: WeightEntry[], range: BodyRange): WeightEntry[] {
  if (!entries.length) return [];

  const days = range === "7d" ? 7 : 30;
  const now = new Date();
  const cutoff = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const nowMs = now.getTime();
  const cutoffMs = cutoff.getTime();

  return entries
    .map((e) => {
      const ts = entryToTimestamp(e.date);
      if (ts == null) return null;
      return { ...e, _ts: ts };
    })
    .filter(
      (e): e is WeightEntry & { _ts: number } =>
        !!e && e._ts >= cutoffMs && e._ts <= nowMs
    )
    .sort((a, b) => a._ts - b._ts) // oldest → newest for charts
    .map(({ _ts, ...rest }) => rest);
}

function WeightChartSection({
  entries,
  range,
}: {
  entries: WeightEntry[];
  range: BodyRange;
}) {
  const data = filterEntriesByRange(entries, range).filter(
    (e) => typeof e.weightKg === "number"
  );

  if (!data.length) {
    return (
      <div className="mt-4 rounded-lg border bg-neutral-50 p-4 text-sm text-neutral-600">
        No weight data for this range yet. Log a few days with the AI logger above to see your trend.
      </div>
    );
  }

  const values = data.map((e) => e.weightKg!) as number[];
  const maxVal = Math.max(...values);
  const minVal = Math.min(...values);
  const span = maxVal - minVal || 1;

  return (
    <div className="mt-4 space-y-2 rounded-lg border bg-white p-4 text-sm">
      <div className="mb-1 flex items-center justify-between">
        <div className="font-medium text-neutral-800">Weight trend</div>
        <div className="text-xs text-neutral-500">
          {data[0].date} → {data[data.length - 1].date}
        </div>
      </div>
      <div className="flex h-40 items-end gap-2 border-y py-3">
        {data.map((e) => {
          const v = e.weightKg!;
          const heightPct = 25 + ((v - minVal) / span) * 75; // 25–100%
          return (
            <div
              key={`${e.date}-${v}`}
              className="flex flex-1 flex-col items-center text-[10px] text-neutral-600"
            >
              <div className="flex h-28 w-full flex-col items-center justify-end gap-1">
                <div
                  className="w-4 rounded-t-full bg-neutral-900/80"
                  style={{ height: `${heightPct}%` }}
                  title={e.note || ""}
                />
                <div className="text-[10px] font-medium">
                  {v.toFixed(1)}
                </div>
              </div>
              <div className="mt-1 text-[10px] text-neutral-500">
                {shortDate(e.date)}
              </div>
              {e.note && (
                <div
                  className="mt-0.5 max-w-[4.5rem] truncate text-[9px] text-neutral-500"
                  title={e.note}
                >
                  {e.note}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="text-[11px] text-neutral-500">
        Notes are shown under each day so you can connect bumps and drops to
        travel, sleep, stress, etc.
      </div>
    </div>
  );
}

function SleepChartSection({
  entries,
  range,
}: {
  entries: WeightEntry[];
  range: BodyRange;
}) {
  const data = filterEntriesByRange(entries, range).filter(
    (e) => typeof e.sleepHours === "number"
  );

  if (!data.length) {
    return (
      <div className="mt-4 rounded-lg border bg-neutral-50 p-4 text-sm text-neutral-600">
        No sleep data for this range yet. Include sleep hours when you log with the AI logger.
      </div>
    );
  }

  const values = data.map((e) => e.sleepHours!) as number[];
  const maxVal = Math.max(...values);
  const minVal = Math.min(...values);
  const span = maxVal - minVal || 1;

  return (
    <div className="mt-4 space-y-2 rounded-lg border bg-white p-4 text-sm">
      <div className="mb-1 flex items-center justify-between">
        <div className="font-medium text-neutral-800">Sleep hours</div>
        <div className="text-xs text-neutral-500">
          {data[0].date} → {data[data.length - 1].date}
        </div>
      </div>
      <div className="flex h-40 items-end gap-2 border-y py-3">
        {data.map((e) => {
          const v = e.sleepHours!;
          const heightPct = 25 + ((v - minVal) / span) * 75; // 25–100%
          return (
            <div
              key={`${e.date}-${v}`}
              className="flex flex-1 flex-col items-center text-[10px] text-neutral-600"
            >
              <div className="flex h-28 w-full flex-col items-center justify-end gap-1">
                <div
                  className="w-4 rounded-t-full bg-sky-500"
                  style={{ height: `${heightPct}%` }}
                  title={e.note || ""}
                />
                <div className="text-[10px] font-medium">
                  {v.toFixed(1)}h
                </div>
              </div>
              <div className="mt-1 text-[10px] text-neutral-500">
                {shortDate(e.date)}
              </div>
              {e.note && (
                <div
                  className="mt-0.5 max-w-[4.5rem] truncate text-[9px] text-neutral-500"
                  title={e.note}
                >
                  {e.note}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="text-[11px] text-neutral-500">
        This uses the same notes as your weight logs, so you can see “bad sleep”
        weeks at a glance.
      </div>
    </div>
  );
}

/** --- Body entries table --- */
function BodyEntriesTable({ entries }: { entries: WeightEntry[] }) {
  const sorted = [...entries].sort(compareEntriesByDateDesc); // newest first

  return (
    <div className="mt-2">
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-neutral-50 text-left text-neutral-600">
              <th className="py-2 pr-3 pl-3">Date</th>
              <th className="py-2 pr-3">Weight (kg)</th>
              <th className="py-2 pr-3">Sleep (h)</th>
              <th className="py-2 pr-3">Sodium?</th>
              <th className="py-2 pr-3">Note</th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, 20).map((e, i) => (
              <tr key={`${e.date}-${i}`} className="border-b last:border-b-0">
                <td className="py-2 pr-3 pl-3">{e.date}</td>
                <td className="py-2 pr-3">{e.weightKg ?? "—"}</td>
                <td className="py-2 pr-3">{e.sleepHours ?? "—"}</td>
                <td className="py-2 pr-3">
                  {e.sodiumHigh == null ? "—" : e.sodiumHigh ? "Yes" : "No"}
                </td>
                <td className="py-2 pr-3">{e.note ?? "—"}</td>
              </tr>
            ))}
            {!sorted.length && (
              <tr>
                <td
                  className="py-3 pr-3 pl-3 text-neutral-500"
                  colSpan={5}
                >
                  No entries yet. Log a few days above to start building your body database.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {sorted.length > 20 && (
        <div className="mt-1 text-xs text-neutral-500">
          Showing first 20 of {sorted.length} entries.
        </div>
      )}
    </div>
  );
}
