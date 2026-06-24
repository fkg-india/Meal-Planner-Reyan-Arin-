// src/lib/nutrition-tool/estimate-heuristics.ts
import type {
    RecipeIngredient,
    IngredientResolution,
    PerAmount,
  } from "@/lib/nutrition-tool/types";
  
  // --- unit helpers (very rough defaults) ---
  const UNIT_TO_G: Record<string, number> = {
    g: 1,
    gram: 1,
    grams: 1,
    kg: 1000,
    ml: 1,       // assume water-like by default
    l: 1000,
    tsp: 5,
    tbsp: 15,
    cup: 240,    // water-like default
    clove: 3,
    slice: 30,
    piece: 50,
    sprig: 1,
    count: 50,   // fallback for “1 count”
  };
  
  // crude densities for a few common ingredients
  const DENSITY_HINTS_G_PER_ML: Record<string, number> = {
    oil: 0.92,
    ghee: 0.91,
    butter: 0.91,
    milk: 1.03,
    curd: 1.02,
    yogurt: 1.02,
  };
  
  // very small macro table per 100g for demo (will be replaced by USDA later)
  const PER100G_TABLE: { test: RegExp; kcal: number; p: number; f: number; c: number }[] = [
    { test: /oil|ghee|butter/i, kcal: 900, p: 0,   f: 100, c: 0 },
    { test: /milk|doodh|curd|yogurt|dahi/i, kcal: 60, p: 3.2, f: 3.3, c: 4.8 },     // ~cow milk 3.3% fat
    { test: /paneer|cheese/i, kcal: 290, p: 18, f: 22, c: 2 },
    { test: /chicken/i, kcal: 165, p: 31, f: 3.6, c: 0 },                            // breast cooked
    { test: /mutton|lamb/i, kcal: 250, p: 25, f: 17, c: 0 },                         // cooked avg
    { test: /rice/i, kcal: 130, p: 2.7, f: 0.3, c: 28 },                             // cooked white
    { test: /wheat|atta|roti|chapati|paratha/i, kcal: 270, p: 9, f: 3, c: 54 },      // dry flour basis
    { test: /potato/i, kcal: 87, p: 1.9, f: 0.1, c: 20 },
    { test: /onion/i, kcal: 40, p: 1.1, f: 0.1, c: 9.3 },
    { test: /tomato/i, kcal: 18, p: 0.9, f: 0.2, c: 3.9 },
    { test: /garlic/i, kcal: 149, p: 6.4, f: 0.5, c: 33 },
    { test: /coconut/i, kcal: 354, p: 3.3, f: 33, c: 15 },
    // generic veg fallback
    { test: /.*/, kcal: 50, p: 2, f: 1, c: 8 },
  ];
  
  function toGrams(qty: number | "NA", unit: string, name: string): number | null {
    if (qty === "NA" || qty == null) return null;
    const u = (unit || "").toLowerCase().trim();
  
    // direct map
    if (UNIT_TO_G[u] != null) return +(qty * UNIT_TO_G[u]).toFixed(2);
  
    // “tablespoon oil” etc: try density hint for liquids
    if (u === "tablespoon" || u === "tbsp") {
      const dens = densityFor(name) ?? 1;
      return +(qty * 15 * dens).toFixed(2);
    }
    if (u === "teaspoon" || u === "tsp") {
      const dens = densityFor(name) ?? 1;
      return +(qty * 5 * dens).toFixed(2);
    }
    if (u === "cup") {
      const dens = densityFor(name) ?? 1;
      return +(qty * 240 * dens).toFixed(2);
    }
    if (u === "liter" || u === "l") {
      const dens = densityFor(name) ?? 1;
      return +(qty * 1000 * dens).toFixed(2);
    }
  
    // unknown unit: soft fallback
    return +(qty * 50).toFixed(2);
  }
  
  function densityFor(name: string): number | undefined {
    const n = name.toLowerCase();
    for (const [k, v] of Object.entries(DENSITY_HINTS_G_PER_ML)) {
      if (n.includes(k)) return v;
    }
    return undefined;
  }
  
  function per100gFor(name: string) {
    for (const row of PER100G_TABLE) {
      if (row.test.test(name)) return row;
    }
    return PER100G_TABLE[PER100G_TABLE.length - 1];
  }
  
  function scale(per100: { kcal: number; p: number; f: number; c: number }, grams: number): PerAmount {
    const s = grams / 100;
    return {
      grams,
      kcal: +(per100.kcal * s).toFixed(2),
      protein_g: +(per100.p * s).toFixed(2),
      fat_g: +(per100.f * s).toFixed(2),
      carbs_g: +(per100.c * s).toFixed(2),
    };
  }
  
  export function estimateIngredient(original: RecipeIngredient): IngredientResolution {
    const grams =
      original.grams != null && original.grams > 0
        ? +original.grams
        : toGrams(original.quantity, String(original.unit || ""), original.name) ?? 0;
  
    const per100 = per100gFor(original.name);
    const perIngredient = grams > 0 ? scale(per100, grams) : { grams: 0, kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0 };
  
    const matchQuality: "high" | "medium" | "low" =
      /oil|butter|ghee|milk|curd|yogurt|chicken|paneer|rice|onion|garlic/i.test(original.name)
        ? "high"
        : grams > 0
        ? "medium"
        : "low";
  
    return {
      original,
      normalizedName: per100.test.source, // the RegExp source we matched (just a hint)
      matchQuality,
      source: {
        source: "heuristic",
        label: "Heuristic (temp)",
      },
      perIngredient,
      comments: [
        grams ? `amount≈${grams} g` : "amount unknown; assumed 0 g",
        `per100g profile: kcal=${per100.kcal}, P=${per100.p}, F=${per100.f}, C=${per100.c}`,
      ],
    };
  }
  