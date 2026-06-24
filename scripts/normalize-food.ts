/* eslint-disable no-console */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { parse } from "csv-parse/sync";
import crypto from "node:crypto";
import type { CanonicalFood, CanonicalDB, MicroMap } from "@/lib/food/types";

// ---------- paths ----------
const RAW = (p: string) => path.join(process.cwd(), "data", "raw", p);
const OUT = path.join(process.cwd(), "data", "compiled", "foods.json");

// ---------- small helpers ----------
function idFrom(name: string, source: string) {
  const slug = name.trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-");
  return source + "_" + slug + "_" + crypto.createHash("md5").update(name + "|" + source).digest("hex").slice(0,8);
}
function lc(s: string) { return s.trim().toLowerCase(); }
function asNum(v: any): number | undefined {
  if (v === null || v === undefined) return undefined;
  const n = Number(String(v).replace(/,/g,"").trim());
  return Number.isFinite(n) ? n : undefined;
}

// Column aliases we’ll try to detect (case-insensitive)
const COL = {
  name: ["name","dish","recipe","item","food_name"],
  servingName: ["serving","serving_name","portion_name"],
  servingGrams: ["serving_g","serving_grams","portion_g","portion_grams","grams_per_serving","g_per_serving"],
  kcal: ["kcal","calories","energy_kcal","energy"],
  protein_g: ["protein","protein_g","prot_g"],
  fat_g: ["fat","fat_g","total_fat_g"],
  carbs_g: ["carb","carbs","carbohydrate","carbohydrates","carbs_g","carbohydrate_g"],
  fiber_g: ["fiber","fibre","fiber_g","fibre_g"],
  sodium_mg: ["sodium","sodium_mg","na_mg"],
  calcium_mg: ["calcium","calcium_mg"],
  iron_mg: ["iron","iron_mg","fe_mg"],
  vitamin_c_mg: ["vitamin_c","vitamin c","vitc_mg","vitamin_c_mg"],
  mealType: ["meal","meal_type","category"],
  diet: ["diet","veg_flag","vegetarian"],
  allergens: ["allergens","allergen","contains"],
};

function pick(row: any, aliases: string[]) {
  const keys = Object.keys(row);
  const found = keys.find(k => aliases.some(a => lc(k) === lc(a)));
  return found ? row[found] : undefined;
}

function inferMealTypes(name: string): CanonicalFood["mealTypes"] {
  const n = name.toLowerCase();
  if (/(idli|dosa|sambar|rasam|upma|oats|paratha|omelette|chilla|sandwich)/.test(n)) return ["breakfast","dinner"];
  if (/(chaas|buttermilk|fruit|yogurt|peanut|nuts|salad|chaat|whey)/.test(n)) return ["snack"];
  return ["lunch","dinner"];
}
function inferDietFlags(name: string): CanonicalFood["dietFlags"] {
  const n = name.toLowerCase();
  if (/(chicken|mutton|fish|prawn|egg curry)/.test(n)) return ["nonveg"];
  if (/egg|omelette|anda/.test(n)) return ["eggs"];
  if (/paneer|milk|curd|dahi|butter|cheese|ghee|yogurt/.test(n)) return ["veg"];
  return ["veg"];
}
function inferAllergens(name: string): string[] {
  const n = name.toLowerCase();
  const a: string[] = [];
  if (/paneer|milk|curd|dahi|butter|cheese|ghee|yogurt|lassi/.test(n)) a.push("milk");
  if (/atta|wheat|roti|chapati|paratha|bread/.test(n)) a.push("gluten");
  if (/peanut|groundnut|moongfali/.test(n)) a.push("peanut");
  if (/soy|soya/.test(n)) a.push("soy");
  if (/egg|omelette/.test(n)) a.push("egg");
  if (/fish|prawn|shrimp/.test(n)) a.push("fish");
  return a;
}
function inferCuisine(name: string): string[] {
  const n = name.toLowerCase();
  if (/idli|dosa|sambar|rasam|upma/.test(n)) return ["south_indian"];
  if (/rajma|chole|paneer|naan|paratha|dal makhani/.test(n)) return ["north_indian"];
  return ["indian"];
}
function inferOil(name: string) {
  const n = name.toLowerCase();
  if (/fried|bhaji|poori|pakora|bhatura|paratha/.test(n)) return { regularExtraOil_g: 12, lightExtraOil_g: 6 };
  if (/sabzi|stir|tadka|masala|bhurji|curry|dal/.test(n)) return { regularExtraOil_g: 10, lightExtraOil_g: 5 };
  return {};
}
function inferReheat(name: string) {
  const n = name.toLowerCase();
  if (/dal|rajma|chole|paneer|sabzi|grilled chicken|curry|khichdi/.test(n)) return true;
  return false;
}

function rowToCanonical(row: any, source: CanonicalFood["source"]): CanonicalFood | null {
  const name = String(pick(row, COL.name) ?? "").trim();
  if (!name) return null;

  const kcal = asNum(pick(row, COL.kcal)) ?? 0;
  const p = asNum(pick(row, COL.protein_g)) ?? 0;
  const f = asNum(pick(row, COL.fat_g)) ?? 0;
  const c = asNum(pick(row, COL.carbs_g)) ?? 0;

  const servingG = asNum(pick(row, COL.servingGrams));
  const servingName = pick(row, COL.servingName)?.toString().trim() || undefined;

  const micro: MicroMap = {};
  const fiber = asNum(pick(row, COL.fiber_g)); if (fiber != null) micro.fiber_g = fiber;
  const sodium = asNum(pick(row, COL.sodium_mg)); if (sodium != null) micro.sodium_mg = sodium;
  const calcium = asNum(pick(row, COL.calcium_mg)); if (calcium != null) micro.calcium_mg = calcium;
  const iron = asNum(pick(row, COL.iron_mg)); if (iron != null) micro.iron_mg = iron;
  const vitc = asNum(pick(row, COL.vitamin_c_mg)); if (vitc != null) micro.vitamin_c_mg = vitc;

  // derive per-100g; if serving grams exist, assume row is per-serving
  let per100g: CanonicalFood["per100g"];
  let perServing: CanonicalFood["perServing"] | undefined;

  if (servingG && servingG > 0) {
    perServing = { grams: servingG, kcal, protein_g: p, fat_g: f, carbs_g: c, ...micro };
    const scale = 100 / servingG;
    per100g = {
      kcal: +(kcal * scale).toFixed(2),
      protein_g: +(p * scale).toFixed(2),
      fat_g: +(f * scale).toFixed(2),
      carbs_g: +(c * scale).toFixed(2),
      ...Object.fromEntries(Object.entries(micro).map(([k,v]) => [k, +((v ?? 0) * scale).toFixed(2)])) as MicroMap,
    };
  } else {
    per100g = { kcal, protein_g: p, fat_g: f, carbs_g: c, ...micro };
  }

  const mtRaw = pick(row, COL.mealType)?.toString().toLowerCase() ?? "";
  const mealTypes: CanonicalFood["mealTypes"] =
    mtRaw.includes("break") ? ["breakfast"] :
    mtRaw.includes("snack") ? ["snack"] :
    mtRaw ? (["lunch","dinner"] as any) :
    inferMealTypes(name);

  const dietFlags = inferDietFlags(name);
  const allergens = inferAllergens(name);

  return {
    id: idFrom(name, source),
    name,
    source,
    mealTypes,
    dietFlags,
    allergens,
    cuisineTags: inferCuisine(name),
    typicalServingName: servingName,
    typicalServingGrams: servingG,
    per100g,
    perServing,
    oilProfile: inferOil(name),
    reheatsWell: inferReheat(name),
  };
}

// ---------- loaders ----------
function loadCSV(file: string, source: CanonicalFood["source"]) {
  const raw = fs.readFileSync(RAW(file), "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true });
  const out: CanonicalFood[] = [];
  for (const row of rows) {
    const c = rowToCanonical(row, source);
    if (c) out.push(c);
  }
  return out;
}

async function loadJSONL(file: string) {
  const full = RAW(file);
  if (!fs.existsSync(full)) return [] as CanonicalFood[];
  const rl = readline.createInterface({ input: fs.createReadStream(full, "utf8"), crlfDelay: Infinity });
  const out: CanonicalFood[] = [];
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const obj = JSON.parse(trimmed);
    if (!obj.name) continue;
    const base: CanonicalFood = {
      id: idFrom(obj.name, "jsonl"),
      name: obj.name,
      source: "jsonl",
      mealTypes: obj.mealTypes ?? inferMealTypes(obj.name),
      dietFlags: obj.dietFlags ?? inferDietFlags(obj.name),
      allergens: obj.allergens ?? inferAllergens(obj.name),
      cuisineTags: obj.cuisineTags ?? inferCuisine(obj.name),
      typicalServingName: obj.typicalServingName,
      typicalServingGrams: obj.typicalServingGrams,
      per100g: obj.per100g ?? { kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0 },
      perServing: obj.perServing,
      oilProfile: obj.oilProfile ?? inferOil(obj.name),
      prepTimeMin: obj.prepTimeMin,
      reheatsWell: obj.reheatsWell ?? inferReheat(obj.name),
      synonyms: obj.synonyms ?? [],
    };
    if (!base.per100g?.kcal && base.perServing?.grams) {
      const g = base.perServing.grams;
      const s = 100 / g;
      base.per100g = {
        kcal: +(base.perServing.kcal * s).toFixed(2),
        protein_g: +(base.perServing.protein_g * s).toFixed(2),
        fat_g: +(base.perServing.fat_g * s).toFixed(2),
        carbs_g: +(base.perServing.carbs_g * s).toFixed(2),
        fiber_g: base.perServing.fiber_g != null ? +(base.perServing.fiber_g * s).toFixed(2) : undefined,
        sodium_mg: base.perServing.sodium_mg != null ? +(base.perServing.sodium_mg * s).toFixed(2) : undefined,
        calcium_mg: base.perServing.calcium_mg != null ? +(base.perServing.calcium_mg * s).toFixed(2) : undefined,
        iron_mg: base.perServing.iron_mg != null ? +(base.perServing.iron_mg * s).toFixed(2) : undefined,
        vitamin_c_mg: base.perServing.vitamin_c_mg != null ? +(base.perServing.vitamin_c_mg * s).toFixed(2) : undefined,
      };
    }
    out.push(base);
  }
  return out;
}

// ---------- main ----------
async function main() {
  console.log("• Loading CSVs & JSONL…");
  const ashoka = loadCSV("ashoka-mess-nutrition.csv", "ashoka");
  const fkg = loadCSV("FKG-nutrition.csv", "fkg");
  const jsonl = await loadJSONL("recipes.jsonl");
  let all: CanonicalFood[] = [...ashoka, ...fkg, ...jsonl];

  // de-dupe by lowercase name; prefer jsonl > ashoka > fkg
  const pref: Record<string, number> = { jsonl: 3, ashoka: 2, fkg: 1 };
  const byName = new Map<string, CanonicalFood>();
  for (const item of all) {
    const key = lc(item.name);
    const curr = byName.get(key);
    if (!curr || pref[item.source] > pref[curr.source]) byName.set(key, item);
  }
  all = Array.from(byName.values());

  // keep only micros present on ~90% of items
  const microKeys: (keyof MicroMap)[] = ["fiber_g","sodium_mg","calcium_mg","iron_mg","vitamin_c_mg"];
  const counts: Record<string, number> = Object.fromEntries(microKeys.map(k => [k, 0]));
  for (const it of all) for (const k of microKeys) if (it.per100g[k] != null) counts[k]++;
  const threshold = Math.ceil(all.length * 0.9);
  const keepMicros = microKeys.filter(k => counts[k] >= threshold);
  for (const it of all) for (const k of microKeys) if (!keepMicros.includes(k)) {
    delete (it.per100g as any)[k];
    if (it.perServing) delete (it.perServing as any)[k];
  }

  const db: CanonicalDB = {
    items: all,
    indexByName: Object.fromEntries(all.map(x => [lc(x.name), x.id])),
    microsIncluded: keepMicros,
  };

  fs.writeFileSync(OUT, JSON.stringify(db, null, 2), "utf8");
  console.log(`✓ Compiled ${all.length} foods → ${path.relative(process.cwd(), OUT)}`);
  console.log(`Micros kept: ${keepMicros.join(", ") || "(none)"}`);
}

main().catch(err => { console.error(err); process.exit(1); });
