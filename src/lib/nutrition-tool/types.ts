// src/lib/nutrition-tool/types.ts

export type Unit =
  | "g" | "kg" | "ml" | "l"
  | "tsp" | "tbsp" | "cup" | "count"
  | "sprig" | "clove" | "slice" | "piece"
  | "pinch" | "dash" | "NA";

export type RecipeIngredient = {
  name: string;                 // as appears in your JSONL (e.g., "Curd", "Brinjal")
  quantity: number | "NA";      // numeric if available, else "NA"
  unit: Unit | string;          // keep original (we’ll normalize later)
  grams?: number | null;        // if JSONL already has estimated_weight_in_grams
  notes?: string;               // e.g., "low fat", "finely chopped"
};

export type RecipeRequest = {
  recipeId?: string;
  recipeName?: string;
  servings?: number | null;     // from JSONL if present; null means unknown
  ingredients: RecipeIngredient[];
};

export type SourceRef = {
  source: "usda_fdc" | "internal" | "heuristic" | "other";
  id?: string;                  // e.g., USDA fdcId
  url?: string;                 // citation link (USDA detail page, etc.)
  label?: string;               // short label to show in UI
};

export type PerAmount = {
  grams?: number | null;        // total grams this line represents
  kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  // add common micros you care about:
  fiber_g?: number;
  sodium_mg?: number;
  calcium_mg?: number;
  iron_mg?: number;
  vitamin_c_mg?: number;
};

export type IngredientResolution = {
  original: RecipeIngredient;   // what came in
  normalizedName: string;       // e.g., "yogurt, plain, low fat"
  matchQuality: "high" | "medium" | "low" | "none";
  source: SourceRef;            // where numbers came from
  perIngredient: PerAmount;     // nutrition for that ingredient quantity
  comments?: string[];          // e.g., unit guess, density assumption
};

export type RecipeTotals = {
  perRecipe: PerAmount;
  perServing?: PerAmount | null; // if servings provided
};

export type ConfidenceBlock = {
  score0to1: number;           // 0–1 float; you can ignore in UI if you want
  reasons: string[];           // short human-readable reasons
};

export type RecipeResponse = {
  request: RecipeRequest;
  items: IngredientResolution[]; // one per input ingredient
  totals: RecipeTotals;          // summed totals
  confidence: ConfidenceBlock;   // overall estimation confidence
  cached?: boolean;              // true if returned from cache
  createdAtISO: string;          // for audit
};

