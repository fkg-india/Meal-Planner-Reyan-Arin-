/* eslint-disable no-console */
import fs from "node:fs";
import path from "node:path";

const LEX = path.join(process.cwd(), "data", "ref", "ingredient-lexicon.json");
const OUT = path.join(process.cwd(), "data", "ref", "ingredient-map.csv");

// a tiny starter dictionary with sensible per-100g values
// (you can tweak these later right in the CSV)
const PRESET = [
  // basics
  ["oil",               "vegetable oil (avg)", 884, 0,   100, 0,   "neutral oil"],
  ["mustard oil",       "mustard oil",         884, 0,   100, 0,   ""],
  ["ghee",              "ghee",                900, 0.3, 100, 0,   ""],
  ["butter",            "butter",              717, 0.9, 81,  0.1, ""],
  ["sugar",             "white sugar",         387, 0,   0,   100, ""],
  ["salt",              "salt (no kcal)",      0,   0,   0,   0,   ""],

  // grains / staples
  ["rice",              "rice, raw (white)",   365, 7.1, 0.7, 80,  "raw"],
  ["cooked rice",       "rice, cooked (white)",130, 2.7, 0.3, 28,  ""],
  ["wheat flour",       "atta (whole wheat)",  340, 13,  2.5, 72,  ""],
  ["bread",             "bread (avg)",         265, 9,   3.2, 49,  ""],
  ["corn",              "sweet corn, kernels", 86,  3.4, 1.2, 19,  "boiled"],

  // dairy / protein
  ["milk",              "milk, low-fat (2%)",  50,  3.4, 1.9, 5,   ""],
  ["curd",              "yogurt, plain",       61,  3.5, 3.3, 4.7, ""],
  ["paneer",            "paneer",              296, 18,  22,  3.6, ""],
  ["egg",               "egg, whole",          155, 13,  11,  1.1, ""],
  ["chicken breasts",   "chicken breast, raw", 120, 22,  2.6, 0,   ""],
  ["mutton",            "mutton/lamb (avg)",   250, 25,  17,  0,   ""],
  ["fish",              "fish (avg)",          140, 20,  6,   0,   ""],

  // veg / herbs
  ["onion",             "onion, raw",          40,  1.1, 0.1, 9.3, ""],
  ["tomato",            "tomato, raw",         18,  0.9, 0.2, 3.9, ""],
  ["potato",            "potato, raw",         77,  2,   0.1, 17,  ""],
  ["brinjal",           "eggplant (brinjal)",  25,  1,   0.2, 6,   ""],
  ["amaranth greens",   "amaranth leaves",     23,  2.5, 0.3, 4.1, ""],
  ["garlic",            "garlic, raw",         149, 6.4, 0.5, 33,  ""],
  ["ginger",            "ginger, raw",         80,  1.8, 0.8, 18,  ""],
  ["coconut",           "coconut, fresh",      354, 3.3, 33,  15,  ""],
  ["coconut oil",       "coconut oil",         892, 0,   100, 0,   ""],
  ["green beans",       "green beans",         31,  1.8, 0.1, 7,   ""],

  // spices/condiments (mostly negligible macros per 100 g; we’ll downscale by grams)
  ["turmeric powder",   "turmeric powder",     354, 7.8, 9.9, 65,  ""],
  ["cumin seeds",       "cumin seed",          375, 18,  22,  44,  ""],
  ["mustard seeds",     "mustard seed",        508, 26,  36,  28,  ""],
  ["red chilli",        "red chilli (dried)",  282, 12,  14,  50,  ""],
  ["black pepper",      "black pepper",        255, 10,  3.3, 64,  ""],
  ["curry leaves",      "curry leaves",        108, 6.1, 1,   18,  ""],
  ["soy sauce",         "soy sauce",           53,  8.1, 0.6, 4.9, ""],
  ["date syrup",        "date syrup",          315, 1.4, 0.2, 75,  ""],
  ["lemon juice",       "lemon juice",         22,  0.4, 0.2, 6.9, ""],
];

function csvEscape(s) {
  const t = String(s ?? "");
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function writeCSV(rows) {
  const header = ["key","canonical_food","kcal_100g","protein_g_100g","fat_g_100g","carbs_g_100g","notes"];
  return [header.join(","), ...rows.map(r => r.map(csvEscape).join(","))].join("\n");
}

function main() {
  if (!fs.existsSync(LEX)) {
    console.error(`Missing ${LEX}. Run "npm run food:ingredients" first.`);
    process.exit(1);
  }
  const { items } = JSON.parse(fs.readFileSync(LEX, "utf8"));

  // start with presets
  const rows = new Map();
  for (const p of PRESET) rows.set(p[0], p);

  // add blanks for every other ingredient key so you can fill later
  for (const it of items) {
    const key = it.key;
    if (!rows.has(key)) {
      rows.set(key, [key, "", "", "", "", "", ""]);
    }
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, writeCSV(Array.from(rows.values())), "utf8");
  console.log(`✓ Wrote starter map with ${rows.size} rows → ${path.relative(process.cwd(), OUT)}`);
}

main();
