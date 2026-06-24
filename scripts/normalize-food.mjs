/* eslint-disable no-console */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import crypto from "node:crypto";
import { parse } from "csv-parse/sync";

const RAWDIR = path.join(process.cwd(), "data", "raw");
const OUT = path.join(process.cwd(), "data", "compiled", "foods.json");

/* ---------------- small utils ---------------- */
const lc = (s) => s?.toString().trim().toLowerCase() ?? "";
const asNum = (v) => {
  if (v === null || v === undefined) return undefined;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : undefined;
};
const idFrom = (name, source) => {
  const slug = name.trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-");
  return (
    source +
    "_" +
    slug +
    "_" +
    crypto.createHash("md5").update(name + "|" + source).digest("hex").slice(0, 8)
  );
};

/* ---------------- header normalization for CSVs ---------------- */
function normalizeHeaderKey(k) {
  let key = lc(k);
  const halves = key.split(";").map((s) => s.trim());
  const cleaned = halves.map((h) => h.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim());
  const set = new Set([key, ...halves, ...cleaned]);
  return Array.from(set);
}
function buildHeaderTokenMap(row) {
  const map = {};
  for (const k of Object.keys(row)) map[k] = normalizeHeaderKey(k);
  return map;
}
const COL = {
  name: ["name", "dish", "recipe", "item", "food_name", "food item", "dish name", "menu item", "dish_name", "food name", "dish_name"],
  servingName: ["serving", "serving_name", "portion_name", "serving name"],
  servingGrams: ["serving_g","serving grams","serving_grams","portion_g","portion grams","grams_per_serving","g_per_serving","serving size g","dish weight","dish weight g","weight g"],
  kcal: ["kcal","calories","calories kcal","energy_kcal","energy kcal","energy","enerc"],
  kj: ["kj","energy_kj","energy kj","kilojoules"],
  protein_g: ["protein","protein_g","prot_g","protein g","prot"],
  fat_g: ["fat","fat_g","total_fat_g","fat g","total fat","fatce"],
  carbs_g: ["carb","carbs","carbohydrate","carbohydrates","carbs_g","carbohydrate_g","carbohydrates g","carbohydrate g","choavldf"],
  fiber_g: ["fiber","fibre","fiber_g","fibre_g","fibre g","fiber g"],
  sodium_mg: ["sodium","sodium_mg","na_mg","sodium mg","na"],
  calcium_mg: ["calcium","calcium_mg","calcium mg","ca"],
  iron_mg: ["iron","iron_mg","iron mg","fe"],
  vitamin_c_mg: ["vitamin_c","vitamin c","vitc_mg","vitamin_c_mg","vitamin c mg"],
  mealType: ["meal","meal_type","category"],
};
function pickSmart(row, headerTokenMap, aliases) {
  const want = new Set(aliases.map(lc));
  for (const [origKey, tokens] of Object.entries(headerTokenMap)) {
    if (tokens.some((t) => want.has(t))) return row[origKey];
  }
  return undefined;
}

/* ---------------- basic inference helpers ---------------- */
function inferMealTypes(name) {
  const n = name.toLowerCase();
  if (/(idli|dosa|sambar|rasam|upma|oats|paratha|omelette|chilla|sandwich)/.test(n)) return ["breakfast", "dinner"];
  if (/(chaas|buttermilk|fruit|yogurt|peanut|nuts|salad|chaat|whey)/.test(n)) return ["snack"];
  return ["lunch", "dinner"];
}
function inferDietFlags(name) {
  const n = name.toLowerCase();
  if (/(chicken|mutton|fish|prawn|egg curry)/.test(n)) return ["nonveg"];
  if (/egg|omelette|anda/.test(n)) return ["eggs"];
  if (/paneer|milk|curd|dahi|butter|cheese|ghee|yogurt/.test(n)) return ["veg"];
  return ["veg"];
}
function inferAllergens(name) {
  const n = name.toLowerCase();
  const a = [];
  if (/paneer|milk|curd|dahi|butter|cheese|ghee|yogurt|lassi/.test(n)) a.push("milk");
  if (/atta|wheat|roti|chapati|paratha|bread/.test(n)) a.push("gluten");
  if (/peanut|groundnut|moongfali/.test(n)) a.push("peanut");
  if (/soy|soya/.test(n)) a.push("soy");
  if (/egg|omelette/.test(n)) a.push("egg");
  if (/fish|prawn|shrimp/.test(n)) a.push("fish");
  return a;
}
function inferCuisine(name) {
  const n = name.toLowerCase();
  if (/idli|dosa|sambar|rasam|upma/.test(n)) return ["south_indian"];
  if (/rajma|chole|paneer|naan|paratha|dal makhani/.test(n)) return ["north_indian"];
  return ["indian"];
}
function inferOil(name) {
  const n = name.toLowerCase();
  if (/fried|bhaji|poori|pakora|bhatura|paratha/.test(n)) return { regularExtraOil_g: 12, lightExtraOil_g: 6 };
  if (/sabzi|stir|tadka|masala|bhurji|curry|dal/.test(n)) return { regularExtraOil_g: 10, lightExtraOil_g: 5 };
  return {};
}
function inferReheat(name) {
  const n = name.toLowerCase();
  if (/dal|rajma|chole|paneer|sabzi|grilled chicken|curry|khichdi/.test(n)) return true;
  return false;
}

/* ---------------- nutrition math ---------------- */
function deriveKcal(p, c, f, kcal, kj) {
  let out = asNum(kcal);
  if (!out && kj != null) {
    const eKj = asNum(kj);
    if (eKj != null) out = eKj / 4.184;
  }
  if (!out) {
    const P = asNum(p) ?? 0;
    const C = asNum(c) ?? 0;
    const F = asNum(f) ?? 0;
    const est = 4 * P + 4 * C + 9 * F;
    if (est > 0) out = est;
  }
  return out ?? 0;
}
function atwaterDeltaPct(per100g) {
  const p = per100g.protein_g ?? 0;
  const c = per100g.carbs_g ?? 0;
  const f = per100g.fat_g ?? 0;
  const kcal = per100g.kcal ?? 0;
  if (kcal <= 0) return 1;
  const est = 4 * p + 4 * c + 9 * f;
  const denom = Math.max(kcal, est, 1);
  return Math.abs(kcal - est) / denom; // 0..1
}
function scoreConfidence(per100g, perServing, servingG) {
  const kcal100 = per100g?.kcal ?? 0;
  if (kcal100 <= 0) return { level: "low", score: 0.0, reasons: ["no energy present"] };
  if (kcal100 < 5 || kcal100 > 1000) return { level: "low", score: 0.1, reasons: [`implausible kcal/100g (${kcal100})`] };

  const delta = atwaterDeltaPct(per100g); // 0..1
  let level = "high";
  const reasons = [];
  if (delta <= 0.12) { level = "high"; }
  else if (delta <= 0.25) { level = "medium"; reasons.push(`Atwater mismatch ${(delta*100).toFixed(0)}%`); }
  else { level = "low"; reasons.push(`Atwater mismatch ${(delta*100).toFixed(0)}%`); }

  let score = level === "high" ? 0.95 : level === "medium" ? 0.65 : 0.3;
  if (servingG != null) {
    if (servingG < 20) { score -= 0.2; reasons.push(`tiny serving ${servingG} g`); }
    if (servingG > 1000) { score -= 0.2; reasons.push(`huge serving ${servingG} g`); }
  }
  if (score < 0.3) level = "low";
  else if (score < 0.75) level = "medium";
  else level = "high";
  return { level, score: Number(score.toFixed(2)), reasons };
}

/* ---------------- CSV row → canonical ---------------- */
function rowToCanonical(row, headerTokenMap, source) {
  const name = String(pickSmart(row, headerTokenMap, COL.name) ?? "").trim();
  if (!name) return null;

  const p = asNum(pickSmart(row, headerTokenMap, COL.protein_g)) ?? 0;
  const f = asNum(pickSmart(row, headerTokenMap, COL.fat_g)) ?? 0;
  const c = asNum(pickSmart(row, headerTokenMap, COL.carbs_g)) ?? 0;

  const kcalRaw = pickSmart(row, headerTokenMap, COL.kcal);
  const kjRaw = pickSmart(row, headerTokenMap, COL.kj);
  const kcal = deriveKcal(p, c, f, kcalRaw, kjRaw);

  let servingG = asNum(pickSmart(row, headerTokenMap, COL.servingGrams));
  const servingName = pickSmart(row, headerTokenMap, COL.servingName)?.toString().trim() || undefined;
  if (servingG != null) {
    if (servingG < 10) servingG = 10;
    if (servingG > 1500) servingG = 1500;
  }

  const micro = {};
  const pushMicro = (k, v) => { if (v != null) micro[k] = v; };
  pushMicro("fiber_g", asNum(pickSmart(row, headerTokenMap, COL.fiber_g)));
  pushMicro("sodium_mg", asNum(pickSmart(row, headerTokenMap, COL.sodium_mg)));
  pushMicro("calcium_mg", asNum(pickSmart(row, headerTokenMap, COL.calcium_mg)));
  pushMicro("iron_mg", asNum(pickSmart(row, headerTokenMap, COL.iron_mg)));
  pushMicro("vitamin_c_mg", asNum(pickSmart(row, headerTokenMap, COL.vitamin_c_mg)));

  let per100g, perServing;
  if (servingG && servingG > 0) {
    perServing = { grams: servingG, kcal, protein_g: p, fat_g: f, carbs_g: c, ...micro };
    const s = 100 / servingG;
    per100g = {
      kcal: +(kcal * s).toFixed(2),
      protein_g: +(p * s).toFixed(2),
      fat_g: +(f * s).toFixed(2),
      carbs_g: +(c * s).toFixed(2),
      ...Object.fromEntries(Object.entries(micro).map(([k, v]) => [k, +((v ?? 0) * s).toFixed(2)])),
    };
  } else {
    per100g = { kcal, protein_g: p, fat_g: f, carbs_g: c, ...micro };
  }

  const conf = scoreConfidence(per100g, perServing, servingG);

  const mtRaw = lc(pickSmart(row, headerTokenMap, COL.mealType));
  const mealTypes = mtRaw.includes("break") ? ["breakfast"]
                   : mtRaw.includes("snack") ? ["snack"]
                   : mtRaw ? ["lunch", "dinner"]
                   : inferMealTypes(name);

  const src = (source || "other").toLowerCase();
  return {
    id: idFrom(name, src),
    name,
    source: src,                          // "ashoka" | "fkg" | "jsonl" | "csv" | "other"
    sourceBadge: src.toUpperCase(),
    mealTypes,
    dietFlags: inferDietFlags(name),
    allergens: inferAllergens(name),
    cuisineTags: inferCuisine(name),
    typicalServingName: servingName,
    typicalServingGrams: servingG,
    per100g,
    perServing,
    oilProfile: inferOil(name),
    reheatsWell: inferReheat(name),
    confidence: conf.level,
    confidenceScore: conf.score,
    confidenceReasons: conf.reasons,
  };
}

/* ---------------- IO & CSV parsing ---------------- */
function readTextSmart(fullPath) {
  const buf = fs.readFileSync(fullPath);
  if (buf.length >= 2) {
    const b0 = buf[0], b1 = buf[1];
    if (b0 === 0xFF && b1 === 0xFE) return buf.toString("utf16le");
    if (b0 === 0xFE && b1 === 0xFF) return buf.toString("utf16be");
  }
  return buf.toString("utf8");
}
function parseAuto(raw) {
  const delims = [",", ";", "\t", "|"];
  for (const d of delims) {
    try {
      const rows = parse(raw, { columns: true, skip_empty_lines: true, delimiter: d, bom: true, relax_column_count: true, trim: true });
      if (rows && rows.length) return { rows, delimiter: d };
    } catch { /* try next */ }
  }
  return { rows: [], delimiter: "," };
}
function sourceFromName(name) {
  const L = name.toLowerCase();
  if (L.includes("ashoka")) return "ashoka";
  if (L.includes("fkg")) return "fkg";
  return "csv";
}
function loadOneCSV(full) {
  const raw = readTextSmart(full);
  const { rows, delimiter } = parseAuto(raw);
  const base = path.basename(full);
  if (!rows.length) {
    console.log(`  • ${base}: 0 rows (check encoding / delimiter)`);
    return [];
  }
  const tokenMap = buildHeaderTokenMap(rows[0]);
  console.log(`  • ${base}: ${rows.length} rows [delimiter="${delimiter}"]`);
  console.log("    headers:", Object.keys(rows[0]).slice(0, 8).join(" | "));

  const out = [];
  const source = sourceFromName(base);
  for (const row of rows) {
    const c = rowToCanonical(row, tokenMap, source);
    if (c) out.push(c);
  }
  const withEnergy = out.filter((x) => (x.perServing?.kcal ?? x.per100g.kcal) > 0).length;
  console.log(`    → canonical: ${out.length} items, ${withEnergy} with kcal`);
  return out;
}

/* ---------------- JSONL heuristic nutrition ---------------- */
function estimatePer100gFromName(name) {
  const n = name.toLowerCase();

  // light base (greens/veg salads, raita, clear soups)
  if (/(salad|raita|koshimbir|cucumber|greens|lettuce|clear soup|broth)/.test(n))
    return { kcal: 60, protein_g: 2, carbs_g: 8, fat_g: 2, reason: "heuristic: light salad/soup" };

  // dal / lentils / legumes
  if (/(dal|dhal|lentil|moong|masoor|toor|urad|rajma|chole|chana)/.test(n))
    return { kcal: 110, protein_g: 6, carbs_g: 16, fat_g: 2, reason: "heuristic: dal/legume curry" };

  // vegetable sabzi / curry (non-fried)
  if (/(sabzi|bhaji|tarkari|curry|masala|palya|poriyal|subzi)/.test(n) && !/paneer|butter|korma/.test(n))
    return { kcal: 90, protein_g: 2, carbs_g: 10, fat_g: 4, reason: "heuristic: veg curry" };

  // paneer dishes
  if (/(paneer|mutter paneer|shahi|kadai paneer|palak paneer)/.test(n))
    return { kcal: 220, protein_g: 12, carbs_g: 6, fat_g: 16, reason: "heuristic: paneer curry" };

  // chicken/mutton curries (without “butter”/“fried”)
  if (/(chicken|mutton|goat|lamb)/.test(n) && !/(butter|fried|biryani)/.test(n))
    return { kcal: 150, protein_g: 16, carbs_g: 4, fat_g: 8, reason: "heuristic: meat curry" };

  // biryani / pulao / fried rice
  if (/(biryani|pulao|pulav|fried rice)/.test(n))
    return { kcal: 170, protein_g: 5, carbs_g: 28, fat_g: 4, reason: "heuristic: rice mixed dish" };

  // plain rice / jeera rice
  if (/(plain rice|steamed rice|jeera rice|boiled rice)/.test(n))
    return { kcal: 130, protein_g: 2, carbs_g: 28, fat_g: 0.5, reason: "heuristic: plain rice" };

  // roti/chapati/naan/paratha
  if (/(roti|chapati|phulka)/.test(n))
    return { kcal: 260, protein_g: 8, carbs_g: 50, fat_g: 3, reason: "heuristic: roti (100g flour basis)" };
  if (/(naan)/.test(n))
    return { kcal: 290, protein_g: 9, carbs_g: 53, fat_g: 5, reason: "heuristic: naan" };
  if (/(paratha|parantha)/.test(n))
    return { kcal: 320, protein_g: 7, carbs_g: 45, fat_g: 12, reason: "heuristic: paratha (oily)" };

  // dosa/idli/upma/poha
  if (/(idli)/.test(n))
    return { kcal: 160, protein_g: 5, carbs_g: 32, fat_g: 1, reason: "heuristic: idli" };
  if (/(dosa)/.test(n))
    return { kcal: 230, protein_g: 5, carbs_g: 35, fat_g: 7, reason: "heuristic: dosa" };
  if (/(upma)/.test(n))
    return { kcal: 180, protein_g: 5, carbs_g: 28, fat_g: 5, reason: "heuristic: upma" };
  if (/(poha|aval)/.test(n))
    return { kcal: 170, protein_g: 4, carbs_g: 30, fat_g: 4, reason: "heuristic: poha" };

  // fried snacks
  if (/(pakora|bhajiya|vada|puri|poori|samosa|kachori|bhatura|fries|cutlet|tikki)/.test(n))
    return { kcal: 320, protein_g: 6, carbs_g: 34, fat_g: 18, reason: "heuristic: deep-fried snack" };

  // sweets
  if (/(halwa|laddu|ladoo|barfi|burfi|gulab jamun|jalebi|kheer|payasam)/.test(n))
    return { kcal: 380, protein_g: 6, carbs_g: 60, fat_g: 12, reason: "heuristic: indian sweet" };

  // sandwiches/rolls
  if (/(sandwich|roll|frankie|wrap|kathi)/.test(n))
    return { kcal: 240, protein_g: 10, carbs_g: 30, fat_g: 8, reason: "heuristic: sandwich/roll" };

  // default: generic curry-ish
  return { kcal: 140, protein_g: 5, carbs_g: 14, fat_g: 7, reason: "heuristic: generic curry default" };
}

/* ---------------- JSONL loader (tolerant + heuristic) ---------------- */
async function loadJSONL(full) {
  if (!fs.existsSync(full)) {
    console.log(`  • recipes.jsonl not found at ${full}`);
    return [];
  }
  const base = path.basename(full);
  const rl = readline.createInterface({ input: fs.createReadStream(full, "utf8"), crlfDelay: Infinity });

  const out = [];
  let lines = 0, parsed = 0, kept = 0;

  const num = (v) => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
    const m = String(v).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : undefined;
  };

  const get = (obj, pathStr) => {
    if (!obj) return undefined;
    const parts = pathStr.split(".");
    let cur = obj;
    for (const p of parts) {
      if (cur && Object.prototype.hasOwnProperty.call(cur, p)) cur = cur[p];
      else return undefined;
    }
    return cur;
  };
  const pick = (obj, paths) => {
    for (const p of paths) {
      const v = get(obj, p);
      if (v !== undefined) return v;
    }
    return undefined;
  };

  const KCAL_PATHS = [
    "per100g.kcal","per_100g.kcal","nutrition.per100g.kcal","nutrition.per_100g.kcal",
    "nutrients.kcal","nutrients.energy_kcal","energy_kcal_per_100g","energy_per_100g_kcal",
    "kcal_per_100g","calories_per_100g","energy_per_100g","energy.100g.kcal",
    "kcal","calories","energy_kcal","energy"
  ];
  const P_PATHS = [
    "per100g.protein_g","per_100g.protein_g","nutrition.per100g.protein_g","nutrition.per_100g.protein_g",
    "per100g.protein","per_100g.protein","nutrition.per100g.protein","protein_g","protein"
  ];
  const C_PATHS = [
    "per100g.carbs_g","per_100g.carbs_g","nutrition.per100g.carbs_g","nutrition.per_100g.carbs_g",
    "per100g.carb_g","per_100g.carb_g","per100g.carbohydrates","carbs_g","carbohydrates","carbs"
  ];
  const F_PATHS = [
    "per100g.fat_g","per_100g.fat_g","nutrition.per100g.fat_g","nutrition.per_100g.fat_g",
    "per100g.total_fat_g","fat_g","fat","total_fat_g"
  ];
  const SERVING_G_PATHS = [
    "perServing.grams","per_serving.grams","serving.grams","serving_g","servingGrams",
    "typicalServingGrams","serving_size_g","serving_size.grams","portion_g","portion.grams",
    "servingWeightGrams","serving_weight_g"
  ];
  const NAME_PATHS = ["name","title","dish","recipe_name","food_name"];

  const sampleRejected = [];

  for await (const line of rl) {
    lines++;
    const s = line.trim();
    if (!s) continue;

    let obj;
    try { obj = JSON.parse(s); } catch { continue; }
    const rawName = pick(obj, NAME_PATHS);
    if (!rawName) continue;
    parsed++;
    const name = String(rawName).trim();

    // pull macros if present
    let kcal = num(pick(obj, KCAL_PATHS));
    let p = num(pick(obj, P_PATHS));
    let c = num(pick(obj, C_PATHS));
    let f = num(pick(obj, F_PATHS));

    // If nothing present, estimate from the title
    let reason = null;
    if (kcal == null && p == null && c == null && f == null) {
      const est = estimatePer100gFromName(name);
      kcal = est.kcal; p = est.protein_g; c = est.carbs_g; f = est.fat_g;
      reason = est.reason;
    }

    // If only kcal is missing but macros exist, derive kcal using Atwater
    if ((kcal == null || !Number.isFinite(kcal)) && (p != null || c != null || f != null)) {
      const P = p ?? 0, C = c ?? 0, F = f ?? 0;
      const est = 4 * P + 4 * C + 9 * F;
      kcal = est > 0 ? est : 0;
      if (!reason) reason = "derived kcal from macros";
    }

    const per100g = {
      kcal: +(kcal || 0),
      protein_g: +(p || 0),
      carbs_g: +(c || 0),
      fat_g: +(f || 0),
    };

    // serving grams (optional)
    let servingG = num(pick(obj, SERVING_G_PATHS));
    if (servingG == null) {
      const anyServing = pick(obj, ["perServing","per_serving","serving","portion","serving_size"]);
      if (anyServing) {
        const txt = JSON.stringify(anyServing);
        const m = txt && txt.match(/(\d+(?:\.\d+)?)\s*g/gi);
        if (m && m.length) servingG = num(m[0]);
      }
    }
    let perServing = null;
    if (servingG && servingG > 0) {
      const s100 = servingG / 100;
      perServing = {
        grams: servingG,
        kcal: +(per100g.kcal * s100).toFixed(2),
        protein_g: +((per100g.protein_g ?? 0) * s100).toFixed(2),
        carbs_g: +((per100g.carbs_g ?? 0) * s100).toFixed(2),
        fat_g: +((per100g.fat_g ?? 0) * s100).toFixed(2),
      };
    }

    const conf = scoreConfidence(per100g, perServing, servingG);
    // If this was a heuristic only, clamp confidence to low and add reason.
    let level = conf.level, score = conf.score;
    const reasons = [...(conf.reasons || [])];
    if (reason && reason.startsWith("heuristic")) {
      level = "low";
      score = Math.min(score, 0.35);
      reasons.unshift(reason);
    } else if (reason) {
      reasons.unshift(reason);
    }

    const item = {
      id: idFrom(name, "jsonl"),
      name,
      source: "jsonl",
      sourceBadge: "JSONL",
      mealTypes: obj.mealTypes ?? inferMealTypes(name),
      dietFlags: obj.dietFlags ?? inferDietFlags(name),
      allergens: obj.allergens ?? inferAllergens(name),
      cuisineTags: obj.cuisineTags ?? inferCuisine(name),
      typicalServingName: obj.typicalServingName,
      typicalServingGrams: servingG,
      per100g,
      perServing,
      oilProfile: obj.oilProfile ?? inferOil(name),
      prepTimeMin: obj.prepTimeMin,
      reheatsWell: obj.reheatsWell ?? inferReheat(name),
      synonyms: obj.synonyms ?? [],
      confidence: level,
      confidenceScore: Number(score.toFixed(2)),
      confidenceReasons: ["jsonl normalized"].concat(reasons),
    };

    if (item.per100g.kcal > 0) {
      out.push(item);
      kept++;
    } else if (sampleRejected.length < 3) {
      sampleRejected.push({
        name: item.name, sawKcal: kcal, sawP: p, sawC: c, sawF: f, servingG
      });
    }
  }

  console.log(`  • ${base}: ${lines} lines, ${parsed} parsed, ${kept} kept`);
  if (kept === 0 && sampleRejected.length) {
    console.log("    e.g. first rejects:", sampleRejected);
  }
  return out;
}

/* ---------------- main ---------------- */
async function main() {
  console.log("• Scanning data/raw …");
  if (!fs.existsSync(RAWDIR)) {
    console.error(" data/raw not found — create it and put your CSV/JSONL there.");
    process.exit(1);
  }
  const files = fs.readdirSync(RAWDIR).filter(f => f.toLowerCase().endsWith(".csv"));
  const jsonlPath = path.join(RAWDIR, "recipes.jsonl");

  const fromCSVs = files.flatMap(f => loadOneCSV(path.join(RAWDIR, f)));
  const fromJSONL = await loadJSONL(jsonlPath);
  let all = [...fromCSVs, ...fromJSONL];

  // prefer jsonl > ashoka > fkg > csv for duplicate names
  const prefScore = { jsonl: 4, ashoka: 3, fkg: 2, csv: 1, other: 0 };
  const map = new Map();
  for (const item of all) {
    const k = lc(item.name);
    const curr = map.get(k);
    if (!curr || (prefScore[item.source] ?? 0) > (prefScore[curr.source] ?? 0)) map.set(k, item);
  }
  all = Array.from(map.values());

  // keep almost everything; drop only hard-broken rows
  const before = all.length;
  const filtered = all.filter(x => {
    const k = x.per100g?.kcal ?? 0;
    if (!Number.isFinite(k) || k <= 0) return false;
    if (k < 5 || k > 1000) return false; // relaxed bounds
    return true;
  });
  const removed = before - filtered.length;

  // Micros: keep only those with broad coverage (≥90%)
  const microKeys = ["fiber_g","sodium_mg","calcium_mg","iron_mg","vitamin_c_mg"];
  const counts = Object.fromEntries(microKeys.map(k => [k, 0]));
  for (const it of filtered) for (const k of microKeys) if (it.per100g[k] != null) counts[k]++;
  const threshold = Math.ceil(filtered.length * 0.9);
  const keepMicros = microKeys.filter(k => counts[k] >= threshold);
  for (const it of filtered)
    for (const k of microKeys)
      if (!keepMicros.includes(k)) { delete it.per100g[k]; if (it.perServing) delete it.perServing[k]; }

  // write + summary
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(
    OUT,
    JSON.stringify({
      items: filtered,
      indexByName: Object.fromEntries(filtered.map(x => [lc(x.name), x.id])),
      microsIncluded: keepMicros,
      removedLowConfidence: removed
    }, null, 2),
    "utf8"
  );

  // log counts by source
  const srcCounts = {};
  for (const it of filtered) {
    const k = ((it.source || it.sourceBadge || "other") + "").toLowerCase();
    srcCounts[k] = (srcCounts[k] || 0) + 1;
  }
  console.log(`✓ Compiled ${filtered.length} foods → ${path.relative(process.cwd(), OUT)}`);
  console.log("By source:", srcCounts);
  console.log(`Micros kept: ${keepMicros.join(", ") || "(none)"}`);
}

main().catch(e => { console.error(e); process.exit(1); });
