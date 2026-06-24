"use client";

import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { RecipeEstimated } from "@/lib/recipes";

type Props = {
  recipe: RecipeEstimated;
};

type RecipeDetail = {
  id: string;
  name: string;
  url?: string;
  servings?: number | null;
  steps?: string[]; // flattened steps
  ingredients?: Array<{ name: string; grams?: number | null; unit?: string | null }>;
};

function MacroPill({ label, value, unit = "g" }: { label: string; value?: number | null; unit?: string }) {
  const v = typeof value === "number" ? value : 0;
  return (
    <div className="rounded-md border px-3 py-2 text-center">
      <div className="text-[10px] uppercase tracking-wide text-neutral-500">{label}</div>
      <div className="text-sm font-semibold">
        {Math.round(v)}
        {unit}
      </div>
    </div>
  );
}

export default function RecipeCard({ recipe }: Props) {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [details, setDetails] = React.useState<RecipeDetail | null>(null);
  const [err, setErr] = React.useState<string | null>(null);

  // lazy-load details when user expands the card
  React.useEffect(() => {
    if (!open || details || loading) return;
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setErr(null);
        const res = await fetch(`/api/recipes/details?id=${encodeURIComponent(recipe.id)}`);
        if (!res.ok) throw new Error("Failed to load recipe details");
        const data = await res.json();
        if (!cancelled) setDetails(data);
      } catch (e: any) {
        if (!cancelled) setErr(e?.message || "Error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, details, loading, recipe.id]);

  // choose what to show on the tiles (perServing if present, else perRecipe)
  const macro = recipe.perServing ?? recipe.perRecipe ?? {};
  const kcal = macro.kcal ?? 0;
  const p = macro.protein_g ?? 0;
  const c = macro.carbs_g ?? 0;
  const f = macro.fat_g ?? 0;

  return (
    <Card className="border-none shadow-sm">
      <CardContent className="p-5">
        {/* Title + tag row */}
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-lg font-semibold">{recipe.name}</h3>
            {recipe.url ? (
              <a
                href={recipe.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-blue-600 underline"
              >
                View source
              </a>
            ) : null}
          </div>
        </div>

        {/* Macro strip */}
        <div className="mb-4 grid grid-cols-4 gap-2">
          <MacroPill label="Kcal" value={kcal} unit="" />
          <MacroPill label="P" value={p} />
          <MacroPill label="C" value={c} />
          <MacroPill label="F" value={f} />
        </div>

        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Hide recipe & ingredients" : "View recipe & ingredients"}
          </Button>
        </div>

        {open && (
          <div className="mt-4">
            <Separator className="mb-4" />

            {loading && <div className="text-sm text-neutral-600">Loading…</div>}
            {err && <div className="text-sm text-red-600">{err}</div>}

            {!loading && !err && (
              <>
                {/* Ingredients */}
                <div className="mb-4">
                  <div className="mb-2 text-sm font-medium">Ingredients</div>
                  {details?.ingredients && details.ingredients.length ? (
                    <ul className="list-disc pl-5 text-sm text-neutral-800">
                      {details.ingredients.map((ing, i) => (
                        <li key={i}>
                          {ing.name}
                          {typeof ing.grams === "number" ? ` — ${Math.round(ing.grams)} g` : ""}
                          {ing.unit && !ing.grams ? ` — ${ing.unit}` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-sm text-neutral-500">No structured ingredients found for this recipe.</div>
                  )}
                </div>

                {/* Steps */}
                <div>
                  <div className="mb-2 text-sm font-medium">Method</div>
                  {details?.steps && details.steps.length ? (
                    <ol className="list-decimal pl-5 text-sm text-neutral-800">
                      {details.steps.map((s, i) => (
                        <li key={i} className="mb-1">{s}</li>
                      ))}
                    </ol>
                  ) : (
                    <div className="text-sm text-neutral-500">No step-by-step method available.</div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
