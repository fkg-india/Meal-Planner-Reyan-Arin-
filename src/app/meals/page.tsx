"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { Plus, Minus, ExternalLink } from "lucide-react";

type RecipeEstimated = {
  id: string;
  name: string;
  url?: string;
  perRecipe?: { kcal?: number; protein_g?: number; fat_g?: number; carbs_g?: number };
  perServing?: { kcal?: number; protein_g?: number; fat_g?: number; carbs_g?: number } | null;
  // other fields exist, but we’re intentionally ignoring confidence here
};

type RecipeBrief = {
  id: string;
  ingredients?: string[];           // optional (present if you publish recipes-brief.json)
  instructions?: string;            // optional (present if you publish recipes-brief.json)
};

type RecipeRow = RecipeEstimated & RecipeBrief;

export default function MealsPage() {
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setErr(null);
      try {
        // 1) required: compiled estimates
        const estRes = await fetch("/data/recipes.json", { cache: "no-store" });
        if (!estRes.ok) throw new Error("Failed to load /data/recipes.json");
        const estJson = await estRes.json();
        const estItems: RecipeEstimated[] = Array.isArray(estJson.items) ? estJson.items : estJson;

        // 2) optional: brief file with ingredients/instructions (if you publish it later)
        let briefMap = new Map<string, RecipeBrief>();
        try {
          const briefRes = await fetch("/data/recipes-brief.json", { cache: "no-store" });
          if (briefRes.ok) {
            const briefJson = await briefRes.json();
            const briefItems: RecipeBrief[] = Array.isArray(briefJson.items) ? briefJson.items : briefJson;
            for (const b of briefItems) {
              if (b?.id) briefMap.set(b.id, b);
            }
          }
        } catch {
          // silently ignore — brief file is optional
        }

        const merged: RecipeRow[] = estItems.map((r) => {
          const b = briefMap.get(r.id);
          return { ...r, ...(b || {}) };
        });

        if (!cancelled) setRecipes(merged);
      } catch (e: any) {
        if (!cancelled) setErr(e?.message || "Failed to load recipes");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recipes.slice(0, 50); // show first 50 for snappy UI
    return recipes.filter((r) => r.name.toLowerCase().includes(q)).slice(0, 100);
  }, [recipes, query]);

  const toggle = (id: string) => setOpen((m) => ({ ...m, [id]: !m[id] }));

  return (
    <div className="mx-auto max-w-3xl p-4">
      <h1 className="mb-2 text-2xl font-semibold">Meal ideas (from recipes)</h1>
      <p className="mb-4 text-sm text-neutral-600">
        Auto-estimated macros from ingredients. Click the <span className="inline-flex items-center gap-1 align-middle"><Plus className="h-3 w-3" />plus</span> to view Ingredients and Instructions.
      </p>

      <div className="mb-4 flex items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor="q">Search</Label>
          <Input
            id="q"
            placeholder="e.g., chicken, paneer, dal…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-80"
          />
        </div>
      </div>

      {loading && <div className="text-sm text-neutral-500">Loading recipes…</div>}
      {err && <div className="text-sm text-red-600">{err}</div>}

      <div className="grid gap-3">
        {filtered.map((r) => (
          <Card key={r.id} className="border border-neutral-200">
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-lg font-semibold">{r.name}</h2>
                    {r.url && (
                      <Link
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-blue-700 underline underline-offset-2"
                      >
                        source <ExternalLink className="ml-1 inline h-3 w-3" />
                      </Link>
                    )}
                  </div>

                  {/* Macro panel */}
                  <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    <MacroBox label="kcal (recipe)" value={r.perRecipe?.kcal} unit="kcal" />
                    <MacroBox label="P" value={r.perRecipe?.protein_g} unit="g" />
                    <MacroBox label="C" value={r.perRecipe?.carbs_g} unit="g" />
                    <MacroBox label="F" value={r.perRecipe?.fat_g} unit="g" />
                  </div>

                  {/* Per-serving, if present */}
                  {r.perServing && (
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-neutral-600 sm:grid-cols-4">
                      <MacroBox small label="kcal (serving)" value={r.perServing?.kcal} unit="kcal" />
                      <MacroBox small label="P/serv" value={r.perServing?.protein_g} unit="g" />
                      <MacroBox small label="C/serv" value={r.perServing?.carbs_g} unit="g" />
                      <MacroBox small label="F/serv" value={r.perServing?.fat_g} unit="g" />
                    </div>
                  )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => toggle(r.id)}
                  aria-label={open[r.id] ? "Hide details" : "Show details"}
                >
                  {open[r.id] ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                </Button>
              </div>

              {/* Details */}
              {open[r.id] && (
                <div className="mt-4 grid gap-4 rounded-lg bg-neutral-50 p-4 text-sm">
                  <div>
                    <div className="mb-1 font-medium">Ingredients</div>
                    {Array.isArray(r.ingredients) && r.ingredients.length > 0 ? (
                      <ul className="list-inside list-disc space-y-0.5">
                        {r.ingredients.map((ing, i) => (
                          <li key={i}>{ing}</li>
                        ))}
                      </ul>
                    ) : (
                      <div className="text-neutral-600">
                        Not available yet for this recipe. (If you publish <code>public/data/recipes-brief.json</code>, they’ll appear here automatically.)
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="mb-1 font-medium">Instructions</div>
                    {r.instructions ? (
                      <p className="whitespace-pre-wrap leading-6">{r.instructions}</p>
                    ) : (
                      <div className="text-neutral-600">
                        Not available yet for this recipe. (Add <code>instructions</code> to <code>recipes-brief.json</code> to show them.)
                      </div>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {!loading && filtered.length === 0 && (
        <div className="mt-6 text-sm text-neutral-500">No recipes matched your search.</div>
      )}
    </div>
  );
}

function MacroBox({
  label,
  value,
  unit,
  small = false,
}: {
  label: string;
  value: number | undefined;
  unit: string;
  small?: boolean;
}) {
  const v =
    value === null || value === undefined || Number.isNaN(value)
      ? "—"
      : Math.round((value + Number.EPSILON) * 10) / 10;
  return (
    <div className={`rounded-md border bg-white px-3 py-2 ${small ? "text-xs" : "text-sm"}`}>
      <div className="text-neutral-500">{label}</div>
      <div className="font-medium">
        {v} {typeof v === "number" ? unit : ""}
      </div>
    </div>
  );
}
