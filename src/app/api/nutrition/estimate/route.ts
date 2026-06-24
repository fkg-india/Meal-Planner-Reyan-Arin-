// src/app/api/nutrition/estimate/route.ts
import { NextResponse } from "next/server";
import { getIngredientNutrition } from "@/lib/nutrition/usda";

type Ingr = { name: string; grams?: number };

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const name = String(body?.name ?? "").trim();
    const ingredients = Array.isArray(body?.ingredients) ? body.ingredients as Ingr[] : [];

    if (!ingredients.length) {
      return NextResponse.json({ error: "Provide { name, ingredients:[{name,grams}] }" }, { status: 400 });
    }

    // call USDA for each ingredient that has grams
    const parts = await Promise.all(ingredients.map(async (ing) => {
      const q = String(ing?.name ?? "").trim();
      const g = Number(ing?.grams ?? 0);
      if (!q || !Number.isFinite(g) || g <= 0) {
        return { name: q || "(blank)", grams: g || 0, skipped: true };
      }
      try {
        const r = await getIngredientNutrition(q, g);
        return { name: q, grams: g, ...r, source: "USDA-FDC" };
      } catch (e: any) {
        return { name: q, grams: g, error: e?.message || "lookup failed" };
      }
    }));

    // total
    const sum = parts.reduce(
      (acc: any, p: any) => {
        if (p && !p.error && !p.skipped) {
          acc.kcal += p.kcal || 0;
          acc.protein_g += p.protein_g || 0;
          acc.carbs_g += p.carbs_g || 0;
          acc.fat_g += p.fat_g || 0;
        }
        return acc;
      },
      { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
    );

    return NextResponse.json({
      ok: true,
      name,
      totals: {
        kcal: +sum.kcal.toFixed(1),
        protein_g: +sum.protein_g.toFixed(2),
        carbs_g: +sum.carbs_g.toFixed(2),
        fat_g: +sum.fat_g.toFixed(2),
      },
      breakdown: parts, // per-ingredient rows (with matchedDescription/fdcId when available)
      source: "USDA-FDC",
    });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || "estimate failed" }, { status: 500 });
  }
}
