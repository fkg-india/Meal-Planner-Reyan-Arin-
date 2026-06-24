// Minimal helpers to read the compiled JSON once and query it,
// plus wrappers to call your nutrition estimator and recipe details API.

export type RecipeEstimated = {
    id: string;
    name: string;
    url?: string;
    perRecipe?: { kcal?: number; protein_g?: number; fat_g?: number; carbs_g?: number };
    perServing?: {
      servings?: number;
      grams?: number;
      kcal?: number;
      protein_g?: number;
      fat_g?: number;
      carbs_g?: number;
    } | null;
    coverageGramsPct?: number;
    confidence?: "high" | "medium" | "low";
    mappedCount?: number;
    missingCount?: number;
    missingKeys?: string[];
  };
  
  export type RecipeIngredient = {
    key: string;
    quantity: number | string | null;
    unit: string | null;
    grams?: number | null;
  };
  
  export type RecipeDetails = {
    id: string;
    name: string;
    url?: string;
    perRecipe?: { kcal?: number; protein_g?: number; fat_g?: number; carbs_g?: number };
    perServing?: { kcal?: number; protein_g?: number; fat_g?: number; carbs_g?: number } | null;
    ingredients: RecipeIngredient[];
    instructions: string[];
  };
  
  let _cache: RecipeEstimated[] | null = null;
  
  export async function loadRecipes(): Promise<RecipeEstimated[]> {
    if (_cache) return _cache;
    const res = await fetch("/data/recipes-estimated.json", { cache: "force-cache" });
    if (!res.ok) throw new Error("recipes-estimated.json not found in /public/data");
    const data = await res.json();
    // file may be {items:[...]} or just [...]
    _cache = Array.isArray(data) ? data : Array.isArray(data.items) ? data.items : [];
    return _cache;
  }
  
  export async function listRecipes(opts?: {
    q?: string; // simple name filter
    limit?: number; // cap results
    minConfidence?: "low" | "medium" | "high";
  }) {
    const all = await loadRecipes();
    const q = (opts?.q ?? "").toLowerCase().trim();
    const min = opts?.minConfidence ?? "low";
    const order = { low: 0, medium: 1, high: 2 } as const;
  
    let out = all.filter((r) => order[(r.confidence ?? "low")] >= order[min]);
    if (q) out = out.filter((r) => r.name.toLowerCase().includes(q));
    if (opts?.limit) out = out.slice(0, opts.limit);
    return out;
  }
  
  export async function getRecipeById(id: string) {
    const all = await loadRecipes();
    return all.find((r) => r.id === id) ?? null;
  }
  
  // Detailed fetch for a single recipe (ingredients + instructions)
  // served by /api/recipes/details?id=...
  export async function fetchRecipeDetails(id: string, opts?: { signal?: AbortSignal }): Promise<RecipeDetails> {
    const res = await fetch(`/api/recipes/details?id=${encodeURIComponent(id)}`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: opts?.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Recipe ${id} failed: ${res.status} ${res.statusText}`);
    }
    const data = await res.json();
    return data as RecipeDetails;
  }
  
  // Wrapper to call your estimator API (we'll pass ingredients later once we wire them).
  export async function estimateNutrition(input: {
    name: string;
    ingredients?: Array<{ name: string; grams?: number }>;
    servings?: number;
  }) {
    const res = await fetch("/api/nutrition/estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error("Failed to estimate nutrition");
    return res.json();
  }

  // --- AI + USDA recipe estimator (client wrapper) ---
export type NormalizedIngredient = {
    original: string;
    name?: string;
    grams?: number;
    unit?: string;
    notes?: string;
  };
  
  export type IngredientBreakdown = {
    ok: boolean;
    input: { name: string; grams?: number; unit?: string; original?: string };
    fdcId?: number | string;
    description?: string;
    dataType?: string;
    per100g?: Partial<{ kcal:number; protein_g:number; carbs_g:number; fat_g:number; fiber_g:number; sodium_mg:number; calcium_mg:number; iron_mg:number; vitamin_c_mg:number }>;
    perGiven?: Partial<{ grams:number; kcal:number; protein_g:number; carbs_g:number; fat_g:number; fiber_g:number; sodium_mg:number; calcium_mg:number; iron_mg:number; vitamin_c_mg:number }>;
    warn?: string[];
    error?: string;
  };
  
  export type RecipeEstimate = {
    ok: true;
    name: string | null;
    servings: number;
    normalized: NormalizedIngredient[];
    unresolved: NormalizedIngredient[];
    perRecipe: any;
    perServing: any;
    atwater: { estimated_kcal_from_macros:number; reported_kcal:number; mismatch_pct:number; level:"high"|"medium"|"low" };
    ingredientsBreakdown: IngredientBreakdown[];
    warn: string[];
  };
  
  export async function estimateRecipeNutrition(input: {
    name: string;
    servings?: number;
    ingredients: string[];   // raw lines (we'll let the LLM normalize)
    cuisineHint?: string;
  }): Promise<RecipeEstimate> {
    const res = await fetch("/api/nutrition/recipe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const t = await res.text().catch(()=> "");
      throw new Error(`Estimator failed (${res.status}): ${t || res.statusText}`);
    }
    const data = await res.json();
    if (!data?.ok) throw new Error(data?.error || "Estimator returned not-ok");
    return data as RecipeEstimate;
  }
  
  