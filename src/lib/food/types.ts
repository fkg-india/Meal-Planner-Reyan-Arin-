export type MicroMap = Partial<{
    fiber_g: number;
    sodium_mg: number;
    calcium_mg: number;
    iron_mg: number;
    vitamin_c_mg: number;
  }>;
  
  export type CanonicalFood = {
    id: string;                 // stable id
    name: string;               // display name
    source: "ashoka" | "fkg" | "jsonl";
    mealTypes: Array<"breakfast" | "lunch" | "snack" | "dinner">;
    dietFlags: Array<"veg" | "vegan" | "eggs" | "nonveg" | "jain">;
    allergens: string[];        // ["milk","gluten","peanut","soy","egg","fish","shellfish",...]
    cuisineTags: string[];      // ["north_indian","south_indian","street",...]
    typicalServingName?: string;    // "1 bowl", "2 rotis", "1 cup"
    typicalServingGrams?: number;   // e.g., 200
    per100g: {
      kcal: number;
      protein_g: number;
      fat_g: number;
      carbs_g: number;
    } & MicroMap;
    perServing?: {
      grams: number;
      kcal: number;
      protein_g: number;
      fat_g: number;
      carbs_g: number;
    } & MicroMap;
    oilProfile?: { lightExtraOil_g?: number; regularExtraOil_g?: number };
    prepTimeMin?: number;
    reheatsWell?: boolean;
    synonyms?: string[];
  };
  
  export type CanonicalDB = {
    items: CanonicalFood[];
    // quick index by name (lowercased) for search/dedupe
    indexByName: Record<string, string>; // name -> id
    microsIncluded: Array<keyof MicroMap>; // which micros exist on 90%+ items
  };
  