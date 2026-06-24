// src/lib/nutrition/usda.ts
// USDA lookup with IPv4-only fetch, retries, and robust nutrient-number mapping
import { Agent, fetch as undiciFetch } from "undici";

const USDA_BASE = "https://api.nal.usda.gov";
const agentIPv4 = new Agent({ connect: { family: 4 } }); // force IPv4

type Per100 = {
  kcal?: number;
  protein_g?: number;
  fat_g?: number;
  carbs_g?: number;
  fiber_g?: number;
  sodium_mg?: number;
  calcium_mg?: number;
  iron_mg?: number;
  vitamin_c_mg?: number;
};
type PerGiven = Per100 & { grams?: number };

export type IngredientResult = {
  ok: boolean;
  query: string;
  grams?: number;
  fdcId?: number;
  description?: string;
  dataType?: string;
  per100g?: Per100;
  perGiven?: PerGiven;
  warn?: string[];
  rawFirstHit?: any;
};

function qs(params: Record<string, string | number | undefined>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  return sp.toString();
}

async function fetchWithRetry(url: string, init: RequestInit = {}, tries = 3, delayMs = 400) {
  let lastErr: any;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await undiciFetch(url, { ...init, dispatcher: agentIPv4 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw lastErr;
}

/** Nutrient numbers: support BOTH classic (203/204/205/208…) and 100x set (1003/1004/1005/1008…). */
const NUMS = {
  kcal: ["208", "1008"],       // Energy (kcal)
  protein: ["203", "1003"],    // Protein
  fat: ["204", "1004"],        // Total fat
  carbs: ["205", "1005"],      // Carbohydrate
  fiber: ["291", "1079"],      // Fiber
  sodium: ["307", "1093"],     // Sodium
  calcium: ["301", "1087"],    // Calcium
  iron: ["303", "1089"],       // Iron
  vitC: ["401", "1162"],       // Vitamin C
} as const;

function pickNutrients(food: any): Per100 {
  const out: Per100 = {};
  const list: any[] = Array.isArray(food?.foodNutrients) ? food.foodNutrients : [];

  const amountByNumbers = (numbers: string[]): number | undefined => {
    for (const no of numbers) {
      const hit = list.find((x) => x?.nutrient?.number === no);
      if (hit && Number.isFinite(hit.amount)) return Number(hit.amount);
    }
    return undefined;
  };
  const byName = (re: RegExp): number | undefined => {
    const hit = list.find((x) => re.test(String(x?.nutrient?.name ?? "").toLowerCase()));
    if (hit && Number.isFinite(hit.amount)) return Number(hit.amount);
    return undefined;
  };

  out.kcal = amountByNumbers(NUMS.kcal) ?? byName(/energy.*kcal|calories?/);
  out.protein_g = amountByNumbers(NUMS.protein) ?? byName(/\bprotein\b/);
  out.fat_g = amountByNumbers(NUMS.fat) ?? byName(/total lipid|total fat/);
  out.carbs_g = amountByNumbers(NUMS.carbs) ?? byName(/carbohydrate/);

  out.fiber_g = amountByNumbers(NUMS.fiber) ?? byName(/fiber|fibre/);
  out.sodium_mg = amountByNumbers(NUMS.sodium) ?? byName(/sodium/);
  out.calcium_mg = amountByNumbers(NUMS.calcium) ?? byName(/calcium/);
  out.iron_mg = amountByNumbers(NUMS.iron) ?? byName(/iron/);
  out.vitamin_c_mg = amountByNumbers(NUMS.vitC) ?? byName(/vitamin c|ascorbic/);

  return out;
}

function hasMacros(p: Per100) {
  return [p.kcal, p.protein_g, p.fat_g, p.carbs_g].some((x) => Number.isFinite(x as number));
}

function scaleToGrams(per100: Per100, grams: number): PerGiven {
  const s = grams / 100;
  const out: PerGiven = { grams };
  if (per100.kcal != null) out.kcal = +(per100.kcal * s).toFixed(2);
  if (per100.protein_g != null) out.protein_g = +(per100.protein_g * s).toFixed(2);
  if (per100.fat_g != null) out.fat_g = +(per100.fat_g * s).toFixed(2);
  if (per100.carbs_g != null) out.carbs_g = +(per100.carbs_g * s).toFixed(2);
  if (per100.fiber_g != null) out.fiber_g = +(per100.fiber_g * s).toFixed(2);
  if (per100.sodium_mg != null) out.sodium_mg = +(per100.sodium_mg * s).toFixed(0);
  if (per100.calcium_mg != null) out.calcium_mg = +(per100.calcium_mg * s).toFixed(0);
  if (per100.iron_mg != null) out.iron_mg = +(per100.iron_mg * s).toFixed(2);
  if (per100.vitamin_c_mg != null) out.vitamin_c_mg = +(per100.vitamin_c_mg * s).toFixed(2);
  return out;
}

async function usdaSearchFirst(query: string, apiKey: string) {
  const url = `${USDA_BASE}/fdc/v1/foods/search?${qs({
    query,
    pageSize: 8,
    dataType: "Foundation,SR Legacy,Survey (FNDDS)",
    api_key: apiKey,
  })}`;

  const res = await fetchWithRetry(url, { method: "GET" });
  const json = await res.json();

  const foods: any[] = Array.isArray(json?.foods) ? json.foods : [];
  for (const f of foods) {
    const per100 = pickNutrients(f);
    if (hasMacros(per100)) {
      return {
        fdcId: Number(f?.fdcId),
        description: f?.description,
        dataType: f?.dataType,
        preview: per100,
        raw: f,
      };
    }
  }
  const first = foods[0];
  if (first?.fdcId) {
    return {
      fdcId: Number(first.fdcId),
      description: first?.description,
      dataType: first?.dataType,
      preview: undefined,
      raw: first,
    };
  }
  return null;
}

async function fetchFoodById(fdcId: number, apiKey: string) {
  const url = `${USDA_BASE}/fdc/v1/food/${fdcId}?${qs({ api_key: apiKey })}`;
  const res = await fetchWithRetry(url, { method: "GET" });
  const json = await res.json();
  return {
    per100: pickNutrients(json),
    dataType: json?.dataType,
    description: json?.description,
    raw: json,
  };
}

export async function getIngredientNutrition(query: string, grams = 100): Promise<IngredientResult> {
  const apiKey = process.env.USDA_API_KEY;
  const warn: string[] = [];
  if (!apiKey) return { ok: false, query, grams, warn: ["USDA_API_KEY missing"] };

  const hit = await usdaSearchFirst(query, apiKey);
  if (!hit) return { ok: false, query, grams, warn: ["No USDA search results"] };

  let per100 = hit.preview;
  let dataType = hit.raw?.dataType;
  let description = hit.raw?.description;

  if (!per100 || !hasMacros(per100)) {
    const byId = await fetchFoodById(hit.fdcId!, apiKey);
    per100 = byId.per100;
    dataType = byId.dataType ?? dataType;
    description = byId.description ?? description;
  }
  if (!per100 || !hasMacros(per100)) {
    warn.push("Nutrients not available for this record.");
    return {
      ok: false, query, grams,
      fdcId: hit.fdcId, description, dataType,
      per100g: undefined, perGiven: undefined, warn, rawFirstHit: hit.raw,
    };
  }

  const perGiven = scaleToGrams(per100, grams);
  return {
    ok: true,
    query,
    grams,
    fdcId: hit.fdcId,
    description,
    dataType,
    per100g: per100,
    perGiven,
    warn,
    rawFirstHit: hit.raw,
  };
}
