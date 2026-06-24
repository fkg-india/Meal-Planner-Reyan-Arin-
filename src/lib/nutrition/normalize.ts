// src/lib/nutrition/normalize.ts
// Server-only helper to convert freeform ingredient lines into {name, grams, notes}.
// Requires process.env.OPENAI_API_KEY. Keep this file server-side only.

export type NormalizedIngredient = {
    original: string;            // the original line
    name: string;                // standardized food name (USDA-friendly if possible)
    grams?: number;              // total grams for this line (if convertible)
    notes?: string;              // any useful metadata (e.g., "seeded", "low fat", "chopped")
    unitParsed?: string;         // unit that was parsed (e.g., "tbsp", "cup", "clove")
    quantityParsed?: number;     // numeric quantity parsed (e.g., 2)
  };
  
  type NormalizeRequest = {
    // A simple array of ingredient lines from the recipe JSONL (strings only is fine)
    ingredients: string[];
    // Optional hint: region/cuisine to prefer (e.g., "Indian")
    cuisineHint?: string;
    // Optional: default density approximations or lookups you might add later
  };
  
  const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
  // Pick a model you have access to; "gpt-4o-mini" is cheap+good at JSON; "gpt-4o" is stronger.
  const MODEL = process.env.OPENAI_INGEST_MODEL || "gpt-4o-mini";
  
  function ensureOpenAIKey() {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY is not set. Add it to your .env.local");
    }
  }
  
  const SYSTEM_PROMPT = `
  You are a meticulous nutrition prepper. You will convert ingredient lines into a strict JSON object.
  
  Return EXACTLY this JSON shape:
  {
    "items": [
      { "original": string, "name": string, "grams": number | null, "notes": string | null, "unitParsed": string | null, "quantityParsed": number | null }
    ],
    "warn": string[]
  }
  
  Rules:
  - "name" should be a standardized grocery term that will map well to USDA/FDC search. Prefer singular (e.g., "onion", "tomato", "cumin seed", "olive oil", "basmati rice, cooked", "chicken breast, cooked, roasted").
  - If the line has prep words (chopped, minced, peeled), put them into "notes".
  - Parse units and quantities (cup, tbsp, tsp, g, kg, ml, liter, whole, clove, leaves, sprig, slice, ring).
  - Convert to grams when obvious:
    • If the line already gives grams, use that.
    • If it gives common culinary units, estimate grams using typical kitchen conversions (reasonable defaults).
    • If ambiguous, set "grams": null and add a brief reason to "warn".
  - Keep spices/herbs as small gram values if line has teaspoons/tablespoons (e.g., 1 tsp cumin ~ 2.1 g; 1 tbsp oil ~ 14 g).
  - Do NOT invent ingredients that aren't present.
  - Prefer cooked/raw states if the text clearly implies it (e.g., "cooked rice", "raw onion").
  `;
  
  function jsonGuard(text: string) {
    // Very defensive: attempt to find the outermost JSON object
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) {
      throw new Error("LLM did not return JSON");
    }
    const sliced = text.slice(start, end + 1);
    return JSON.parse(sliced);
  }
  
  export async function normalizeIngredientsLLM(req: NormalizeRequest): Promise<{
    items: NormalizedIngredient[];
    warn: string[];
  }> {
    ensureOpenAIKey();
  
    // Basic guard
    const lines = (req.ingredients || []).map(s => String(s ?? "").trim()).filter(Boolean);
    if (!lines.length) return { items: [], warn: ["No ingredients provided"] };
  
    // Few-shot examples help consistency
    const examples = [
      {
        role: "user",
        content: JSON.stringify({
          ingredients: [
            "1 large onion, finely chopped",
            "2 tbsp olive oil",
            "1 tsp cumin seeds",
            "200 g chicken breast (cooked, shredded)",
            "1/2 cup basmati rice, cooked"
          ]
        })
      },
      {
        role: "assistant",
        content: JSON.stringify({
          items: [
            { original: "1 large onion, finely chopped", name: "onion, raw", grams: 150, notes: "finely chopped", unitParsed: "whole", quantityParsed: 1 },
            { original: "2 tbsp olive oil", name: "olive oil", grams: 28, notes: null, unitParsed: "tbsp", quantityParsed: 2 },
            { original: "1 tsp cumin seeds", name: "cumin seed", grams: 2.1, notes: null, unitParsed: "tsp", quantityParsed: 1 },
            { original: "200 g chicken breast (cooked, shredded)", name: "chicken breast, cooked, roasted", grams: 200, notes: "shredded", unitParsed: "g", quantityParsed: 200 },
            { original: "1/2 cup basmati rice, cooked", name: "basmati rice, cooked", grams: 80, notes: null, unitParsed: "cup", quantityParsed: 0.5 }
          ],
          warn: []
        })
      }
    ];
  
    const userPayload = {
      ingredients: lines,
      cuisineHint: req.cuisineHint ?? null
    };
  
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: MODEL,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...examples as any,
          { role: "user", content: JSON.stringify(userPayload) }
        ],
        temperature: 0.0
      })
    });
  
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      throw new Error(`OpenAI error ${res.status}: ${t || res.statusText}`);
    }
  
    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content ?? "";
    const obj = jsonGuard(raw);
  
    // Light validation
    const items: NormalizedIngredient[] = Array.isArray(obj.items) ? obj.items : [];
    const warn: string[] = Array.isArray(obj.warn) ? obj.warn : [];
  
    // Ensure keys exist + sanitize
    const clean: NormalizedIngredient[] = items.map((it: any) => ({
      original: String(it.original ?? ""),
      name: String(it.name ?? "").trim(),
      grams: typeof it.grams === "number" && isFinite(it.grams) ? it.grams : undefined,
      notes: it.notes ? String(it.notes) : undefined,
      unitParsed: it.unitParsed ? String(it.unitParsed) : undefined,
      quantityParsed: typeof it.quantityParsed === "number" && isFinite(it.quantityParsed) ? it.quantityParsed : undefined
    })).filter(x => x.original && x.name);
  
    return { items: clean, warn };
  }
  