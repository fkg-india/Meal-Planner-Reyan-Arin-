"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Plus, Minus } from "lucide-react";

type Per100 = { kcal?: number; protein_g?: number; carbs_g?: number; fat_g?: number };
type PerServing = Per100 & { grams?: number };
export type RecipeListItem = {
  id: string;
  name: string;
  url?: string;
  sourceDomain?: string;
  per100g?: Per100;                 // present if you also list csv-based dishes here
  perRecipe?: Per100;               // from recipes-estimated.json
  perServing?: (PerServing & { servings?: number }) | null;
};

type RecipeDetails = {
  ok: boolean;
  id: string;
  name: string;
  url?: string;
  ingredients: { name: string; grams?: number; unit?: string; note?: string }[];
  instructions: string[];
};

const fmt = (n?: number, d = 0) => (n ?? 0).toFixed(d);

export default function RecipeCard({ item }: { item: RecipeListItem }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [details, setDetails] = useState<RecipeDetails | null>(null);

  // prefer perServing if present, else fall back to perRecipe, else per100g
  const S = item.perServing;
  const R = item.perRecipe ?? item.per100g ?? {};
  const gramsLabel =
    S?.grams ? `${fmt(S.grams, S.grams >= 1 ? 0 : 1)} g` :
    S?.servings ? `${S.servings} serving${S.servings > 1 ? "s" : ""}` :
    "per recipe";

  async function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && !details && !loading) {
      setLoading(true);
      try {
        // Ask by id first; the API gracefully falls back if needed
        const res = await fetch(`/api/recipes/details?id=${encodeURIComponent(item.id)}`, { cache: "no-store" });
        const data: RecipeDetails = await res.json();
        setDetails(data ?? null);
      } catch {
        setDetails({
          ok: false,
          id: item.id,
          name: item.name,
          url: item.url,
          ingredients: [],
          instructions: [],
        });
      } finally {
        setLoading(false);
      }
    }
  }

  return (
    <Card className="border border-neutral-200">
      <CardContent className="p-4 space-y-3">
        {/* Header row */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-semibold">{item.name}</h3>
            </div>
            {item.url && (
              <a href={item.url} target="_blank" className="text-xs text-blue-600 underline">
                View source
              </a>
            )}
          </div>

          {/* Nutrition quick view + toggle */}
          <div className="flex items-center gap-4">
            <div className="grid grid-cols-5 gap-2 text-center">
              <div className="text-xs text-neutral-500">Serving</div>
              <div className="text-xs text-neutral-500">kcal</div>
              <div className="text-xs text-neutral-500">P</div>
              <div className="text-xs text-neutral-500">C</div>
              <div className="text-xs text-neutral-500">F</div>

              <div className="col-span-1 text-sm font-medium">{gramsLabel}</div>
              <div className="col-span-1 text-sm font-medium">{fmt(S?.kcal ?? R.kcal, 0)}</div>
              <div className="col-span-1 text-sm font-medium">{fmt(S?.protein_g ?? R.protein_g, 1)} g</div>
              <div className="col-span-1 text-sm font-medium">{fmt(S?.carbs_g ?? R.carbs_g, 1)} g</div>
              <div className="col-span-1 text-sm font-medium">{fmt(S?.fat_g ?? R.fat_g, 1)} g</div>
            </div>

            <Button
              type="button"
              variant="outline"
              className="h-8 w-8 p-0"
              onClick={toggleOpen}
              aria-label={open ? "Hide recipe" : "Show recipe"}
              title={open ? "Hide recipe" : "Show recipe"}
            >
              {open ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {/* Expandable details */}
        {open && (
          <div className="rounded-md border bg-neutral-50 p-4">
            {loading ? (
              <p className="text-sm text-neutral-600">Loading recipe…</p>
            ) : (
              <div className="grid gap-6 md:grid-cols-2">
                {/* Ingredients */}
                <div>
                  <h4 className="text-sm font-semibold mb-2">Ingredients</h4>
                  {details?.ingredients?.length ? (
                    <ul className="text-sm list-disc pl-5 space-y-1">
                      {details.ingredients.map((ing, i) => (
                        <li key={i}>
                          {ing.name}
                          {typeof ing.grams === "number" ? ` — ${fmt(ing.grams, ing.grams >= 1 ? 0 : 1)} g` : ""}
                          {ing.unit && !ing.grams ? ` — ${ing.unit}` : ""}
                          {ing.note ? ` (${ing.note})` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-neutral-600">No ingredient list available.</p>
                  )}
                </div>

                {/* Method */}
                <div>
                  <h4 className="text-sm font-semibold mb-2">Method</h4>
                  {details?.instructions?.length ? (
                    <ol className="text-sm list-decimal pl-5 space-y-1">
                      {details.instructions.map((step, i) => <li key={i}>{step}</li>)}
                    </ol>
                  ) : (
                    <p className="text-sm text-neutral-600">
                      Steps not available. Use the source link above for the method.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
