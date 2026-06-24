/* eslint-disable no-console */
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

const RAW_JSONL = path.join(process.cwd(), "data", "raw", "recipes.jsonl");
const OUT_DIR = path.join(process.cwd(), "data", "ref");
const OUT_JSON = path.join(OUT_DIR, "ingredient-lexicon.json");

// small helpers
const lc = (s) => s?.toString().trim().toLowerCase() ?? "";
const stripQuotes = (s) => s.replace(/^['"]|['"]$/g, "");

// very tolerant JSON parser for single-quoted pseudo-JSON blobs
function parseLoose(text) {
  if (!text || typeof text !== "string") return null;
  let t = text.trim();

  // convert python-ish list/dict with single quotes into JSON
  t = t
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, g1) => String.fromCharCode(parseInt(g1, 16)))
    .replace(/'/g, '"');

  try {
    return JSON.parse(t);
  } catch {
    try {
      // remove dangling commas before ] or }
      t = t.replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(t);
    } catch {
      return null;
    }
  }
}

function normalizeName(raw) {
  if (!raw) return null;
  let s = String(raw);
  s = s.replace(/\([^)]*\)/g, "");         // drop bracketed aliases
  s = s.replace(/\s+/g, " ").trim();       // collapse spaces
  const key = lc(s);
  const prettyName = s
    .toLowerCase()
    .split(" ")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
  return { key, prettyName };
}

function collectFromItems(itemsObj, bag) {
  if (!itemsObj || typeof itemsObj !== "object") return;
  for (const rawName of Object.keys(itemsObj)) {
    const nm = normalizeName(stripQuotes(rawName));
    if (!nm || !nm.key) continue;

    const category = itemsObj[rawName]?.category ?? null;
    const prev = bag.get(nm.key);
    bag.set(nm.key, {
      key: nm.key,
      prettyName: nm.prettyName,
      examples: (prev?.examples ?? 0) + 1,
      seenCategories: Array.from(
        new Set([...(prev?.seenCategories ?? []), ...(category ? [String(category)] : [])])
      ),
    });
  }
}

function extractOneLine(obj, bag) {
  // prefer ingredient_description → [{ heading, items: { <name>: {...} } }, ...]
  const desc = obj.ingredient_description;
  if (desc && typeof desc === "string") {
    const parsed = parseLoose(desc);
    if (Array.isArray(parsed)) {
      for (const blk of parsed) {
        if (blk && blk.items && typeof blk.items === "object") {
          collectFromItems(blk.items, bag);
        }
      }
    }
  }

  // fallback: simple “ingredients” string array
  if (Array.isArray(obj.ingredients)) {
    for (let raw of obj.ingredients) {
      raw = stripQuotes(String(raw ?? ""));
      if (!raw) continue;
      const nm = normalizeName(raw);
      if (!nm || !nm.key) continue;

      const prev = bag.get(nm.key);
      bag.set(nm.key, {
        key: nm.key,
        prettyName: nm.prettyName,
        examples: (prev?.examples ?? 0) + 1,
        seenCategories: prev?.seenCategories ?? [],
      });
    }
  }
}

async function main() {
  if (!fs.existsSync(RAW_JSONL)) {
    console.error(`recipes.jsonl not found at: ${RAW_JSONL}`);
    process.exit(1);
  }

  // ensure output dir
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const bag = new Map();
  let total = 0;

  const rl = createInterface({
    input: fs.createReadStream(RAW_JSONL, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const s = line.trim();
    if (!s) continue;
    try {
      const obj = JSON.parse(s);
      total++;
      extractOneLine(obj, bag);
    } catch {
      // skip malformed json lines
    }
  }

  const all = Array.from(bag.values()).sort((a, b) => a.key.localeCompare(b.key));
  fs.writeFileSync(OUT_JSON, JSON.stringify({ count: all.length, items: all }, null, 2), "utf8");
  console.log(`✓ Extracted ${all.length} unique ingredients from ${total} recipes → ${path.relative(process.cwd(), OUT_JSON)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
