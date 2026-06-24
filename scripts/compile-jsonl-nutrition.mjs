/* eslint-disable no-console */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

// ---------- paths ----------
const RAW = path.join(process.cwd(), "data", "raw", "recipes.jsonl");
const MAPCSV = path.join(process.cwd(), "data", "ref", "ingredient-map.csv");
const OUT = path.join(process.cwd(), "data", "compiled", "recipes-estimated.json");

// ---------- tiny utils ----------
const lc = (s) => (s ?? "").toString().trim().toLowerCase();
const asNum = (v) => {
  if (v === null || v === undefined) return undefined;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : undefined;
};

// ---------- load mapping (ingredient → grams per “unit”) + per-100g nutrition ----------
function loadMapCsv(full) {
    if (!fs.existsSync(full)) {
      console.error("ingredient-map.csv not found at", full);
      process.exit(1);
    }
  
    const raw = fs.readFileSync(full, "utf8");
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const hdr = lines.shift().split(",");
  
    // Map header name (lowercased) -> column index
    const col = Object.fromEntries(hdr.map((h, i) => [lc(h), i]));
  
    const get = (arr, key) => {
      const idx = col[lc(key)];
      return idx == null ? "" : (arr[idx] ?? "");
    };
  
    const map = new Map();
  
    for (const line of lines) {
      const parts = line.split(",");
  
      // In your CSV the first column is "key", e.g. "rice", "ghee", "cooked rice"
      const name =
        lc(get(parts, "key")) ||        // our actual column
        lc(get(parts, "name"));         // fallback for old format
  
      if (!name) continue;
  
      // grams_per_unit is optional; fine if it's missing
      const gramsPerUnit = asNum(get(parts, "grams_per_unit"));
  
      // Your CSV uses kcal_100g / protein_g_100g / fat_g_100g / carbs_g_100g
      const kcal100 =
        asNum(get(parts, "kcal_100g")) ??
        asNum(get(parts, "kcal_per_100g")) ??
        0;
  
      const p100 =
        asNum(get(parts, "protein_g_100g")) ??
        asNum(get(parts, "protein_g_per_100g")) ??
        0;
  
      const c100 =
        asNum(get(parts, "carbs_g_100g")) ??
        asNum(get(parts, "carbs_g_per_100g")) ??
        0;
  
      const f100 =
        asNum(get(parts, "fat_g_100g")) ??
        asNum(get(parts, "fat_g_per_100g")) ??
        0;
  
      map.set(name, {
        gramsPerUnit: gramsPerUnit ?? null,
        per100g: {
          kcal: kcal100,
          protein_g: p100,
          carbs_g: c100,
          fat_g: f100,
        },
      });
    }
  
    return map;
  }  

// ---------- parse the weird JSON-in-string fields safely ----------
function safeParsePythonishList(s) {
  if (!s || typeof s !== "string") return null;
  const jsonish = s
    .replace(/([{,]\s*)'([^']+)'\s*:/g, '$1"$2":') // keys
    .replace(/:\s*'([^']*)'/g, ':"$1"')             // values
    .replace(/'/g, '"');                            // leftovers
  try {
    return JSON.parse(jsonish);
  } catch {
    return null;
  }
}

function extractIngredientItems(ingredient_description) {
  const parsed = safeParsePythonishList(ingredient_description);
  if (!Array.isArray(parsed)) return { items: {}, flatList: [] };

  const items = {};
  const flatList = [];
  for (const block of parsed) {
    if (!block || typeof block !== "object") continue;
    const obj = block.items || {};
    for (const [nameRaw, meta] of Object.entries(obj)) {
      const name = lc(nameRaw);
      const grams = asNum(meta?.estimated_weight_in_grams);
      items[name] = { grams: grams ?? undefined, unit: meta?.unit ?? undefined, quantity: meta?.quantity ?? undefined };
      flatList.push(nameRaw);
    }
  }
  return { items, flatList };
}

function extractInstructions(instructions) {
  const parsed = safeParsePythonishList(instructions);
  if (!Array.isArray(parsed)) return "";
  const parts = [];
  for (const blk of parsed) {
    if (blk?.instructions) parts.push(String(blk.instructions));
  }
  return parts.join("\n\n");
}

// ---------- estimate nutrition ----------
function estimateFromItems(items, map) {
  let totalMappedG = 0, kcal = 0, p = 0, c = 0, f = 0;
  let mapped = 0, missing = 0;

  for (const [rawName, meta] of Object.entries(items)) {
    const name = lc(rawName);
    const grams = asNum(meta?.grams);
    if (!grams || grams <= 0) { missing++; continue; }

    const m = map.get(name);
    if (!m) { missing++; continue; }

    const factor = grams / 100;
    kcal += (m.per100g.kcal ?? 0) * factor;
    p    += (m.per100g.protein_g ?? 0) * factor;
    c    += (m.per100g.carbs_g ?? 0) * factor;
    f    += (m.per100g.fat_g ?? 0) * factor;

    totalMappedG += grams;
    mapped++;
  }

  // coverage based on whether we mapped at least some grams
  const coverageGramsPct = totalMappedG > 0 ? 1 : 0;

  // numeric confidence (0..1) from mapped vs total named ingredients
  const ratio = mapped + missing > 0 ? mapped / (mapped + missing) : 0;
  const confidence = ratio >= 0.75 ? "high" : ratio >= 0.4 ? "medium" : "low";
  const confidenceScore = Number(ratio.toFixed(2));

  return {
    perRecipe: { kcal: +kcal.toFixed(2), protein_g: +p.toFixed(2), carbs_g: +c.toFixed(2), fat_g: +f.toFixed(2) },
    perServing: null,
    coverageGramsPct,
    confidence,
    confidenceScore,
    mappedCount: mapped,
    missingCount: missing,
  };
}

// ---------- main ----------
async function main() {
  if (!fs.existsSync(RAW)) {
    console.error("recipes.jsonl not found at", RAW);
    process.exit(1);
  }
  const map = loadMapCsv(MAPCSV);

  const rl = readline.createInterface({
    input: fs.createReadStream(RAW, "utf8"),
    crlfDelay: Infinity,
  });

  const out = [];
  let total = 0;

  for await (const line of rl) {
    const s = line.trim();
    if (!s) continue;
    total++;
    let obj;
    try { obj = JSON.parse(s); } catch { continue; }

    const name = obj.name || obj.slug || obj.url;
    if (!name) continue;

    const { items, flatList } = extractIngredientItems(obj.ingredient_description);
    const est = estimateFromItems(items, map);
    const instructions = extractInstructions(obj.instructions);

    out.push({
      id: obj.id || obj.slug || name,
      name,
      url: obj.url,
      ingredients: flatList,
      ingredientItems: items,
      instructions,
      perRecipe: est.perRecipe,
      perServing: est.perServing,
      coverageGramsPct: est.coverageGramsPct,
      confidence: est.confidence,
      confidenceScore: est.confidenceScore,
      mappedCount: est.mappedCount,
      missingCount: est.missingCount,
      missingKeys: Object.keys(items).filter(k => !map.has(lc(k))),
    });
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ items: out }, null, 2), "utf8");

  const counts = out.reduce((acc, r) => {
    acc[r.confidence] = (acc[r.confidence] || 0) + 1;
    return acc;
  }, {});
  console.log("• recipes parsed:  ", total);
  console.log("• recipes compiled:", out.length);
  console.log("• confidence split:", counts);
  console.log("✓ Wrote →", path.relative(process.cwd(), OUT));
}

main().catch((e) => { console.error(e); process.exit(1); });
