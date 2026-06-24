// src/app/api/cooking/advice/route.ts
import { NextResponse } from "next/server";

type DailyTargets = {
  kcal: number;
  proteinG: number;
  carbG: number;
  fatG: number;
};

type PerServingBody = {
  kcal?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  fiber_g?: number;
  sodium_mg?: number;
  calcium_mg?: number;
  iron_mg?: number;
  vitamin_c_mg?: number;
};

type CurrentMacrosBody = {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
} | null;

type MacroPreference = "balanced" | "high_protein" | "high_carb" | "lower_fat";

type SideMacros = {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g?: number;
  sodium_mg?: number;
  calcium_mg?: number;
  iron_mg?: number;
  vitamin_c_mg?: number;
};

function kcalFromMacros(p?: number, c?: number, f?: number) {
  const P = p ?? 0;
  const C = c ?? 0;
  const F = f ?? 0;
  return 4 * P + 4 * C + 9 * F;
}

function clampPortion(x: number, min = 0.25, max = 2.0) {
  if (!Number.isFinite(x)) return 1;
  return Math.min(max, Math.max(min, x));
}

function pickOne<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Rough classification of the main recipe by name */
function classifyMain(mealName: string):
  | "curry_or_gravy"
  | "rice_heavy"
  | "bread_heavy"
  | "breakfasty"
  | "snacky"
  | "other" {
  const lower = mealName.toLowerCase();

  const has = (...words: string[]) => words.some((w) => lower.includes(w));

  if (has("biryani", "pulao", "khichdi", "fried rice", "rice")) {
    return "rice_heavy";
  }
  if (has("curry", "masala", "gravy", "dal", "sabzi", "korma")) {
    return "curry_or_gravy";
  }
  if (has("roti", "chapati", "paratha", "naan", "kulcha", "bhatura")) {
    return "bread_heavy";
  }
  if (
    has(
      "upma",
      "poha",
      "idli",
      "dosa",
      "pancake",
      "oats",
      "omelette",
      "cheela",
      "toast"
    )
  ) {
    return "breakfasty";
  }
  if (has("sandwich", "roll", "wrap", "taco", "burger", "chaat")) {
    return "snacky";
  }
  return "other";
}

/**
 * Build a side suggestion that:
 *  - varies with macro preference (balanced / high_protein / high_carb / lower_fat)
 *  - tries to "pair" with the main dish type (curry / rice / snack / etc.)
 *  - uses randomness so every call / refresh can give a different dish
 */
function buildSideSuggestion(
  macroPreference: MacroPreference,
  mealName: string
): { name: string; recipe: string; summary: string; macros: SideMacros } {
  const mainType = classifyMain(mealName);

  // A pool of candidate sides; we’ll pick one at random per call.
  type SideCandidate = {
    name: string;
    recipe: string;
    summary: string;
    macros: SideMacros;
  };

  const candidates: SideCandidate[] = [];

  /* ---------- “Balanced” sides ---------- */
  if (macroPreference === "balanced") {
    if (mainType === "curry_or_gravy" || mainType === "rice_heavy") {
      candidates.push(
        {
          name: "Cucumber raita with roasted jeera",
          recipe:
            "• 100 g dahi (curd or yoghurt)\n" +
            "• 40–50 g finely chopped cucumber\n" +
            "• Roasted jeera powder, salt, black pepper\n" +
            "\nMix everything in a bowl. Chill for 10–15 minutes before serving.",
          summary:
            "Cooling, light, and pairs naturally with Indian curries or rice dishes. Adds a bit of protein and volume without many extra calories.",
          macros: {
            kcal: 90,
            protein_g: 5,
            carbs_g: 7,
            fat_g: 4,
            fiber_g: 1,
            sodium_mg: 140,
            calcium_mg: 140,
            iron_mg: 0.3,
            vitamin_c_mg: 3,
          },
        },
        {
          name: "Simple kachumber salad",
          recipe:
            "• 40 g chopped cucumber\n" +
            "• 40 g chopped tomato\n" +
            "• 20 g chopped onion (optional)\n" +
            "• Lemon juice, salt, pepper, coriander leaves\n" +
            "\nToss everything together just before serving so it stays crunchy.",
          summary:
            "A crunchy salad that adds fiber and freshness to balance a heavier main dish.",
          macros: {
            kcal: 55,
            protein_g: 2,
            carbs_g: 11,
            fat_g: 0.5,
            fiber_g: 3,
            sodium_mg: 120,
            calcium_mg: 35,
            iron_mg: 0.7,
            vitamin_c_mg: 18,
          },
        },
        {
          name: "Fruit yoghurt mini-bowl",
          recipe:
            "• 80 g low-fat yoghurt\n" +
            "• 60–80 g seasonal fruit (apple, orange, berries, or banana)\n" +
            "• Pinch of cinnamon or chaat masala (optional)\n" +
            "\nMix yoghurt and chopped fruit. Keep toppings minimal so it stays light.",
          summary:
            "Gives a gentle bump to carbs and protein, plus micronutrients, without making the meal heavy.",
          macros: {
            kcal: 120,
            protein_g: 5,
            carbs_g: 22,
            fat_g: 2,
            fiber_g: 3,
            sodium_mg: 80,
            calcium_mg: 140,
            iron_mg: 0.5,
            vitamin_c_mg: 20,
          },
        }
      );
    } else if (mainType === "breakfasty" || mainType === "snacky") {
      candidates.push(
        {
          name: "Small fruit + nut side",
          recipe:
            "• 80–100 g chopped seasonal fruit\n" +
            "• 5–8 g mixed nuts (almonds, walnuts, or pistachios)\n" +
            "\nMix and eat alongside your main breakfast/snack.",
          summary:
            "Balanced bump to carbs and healthy fats, with a bit of extra protein and micronutrients.",
          macros: {
            kcal: 150,
            protein_g: 4,
            carbs_g: 22,
            fat_g: 6,
            fiber_g: 3,
            sodium_mg: 40,
            calcium_mg: 40,
            iron_mg: 0.7,
            vitamin_c_mg: 15,
          },
        },
        {
          name: "Side salad with lemon + chaat masala",
          recipe:
            "• 30 g lettuce or cabbage\n" +
            "• 30 g cucumber\n" +
            "• 20 g carrot\n" +
            "• Lemon juice, salt, pepper, chaat masala\n" +
            "\nToss and serve immediately for crunch.",
          summary:
            "Keeps the meal feeling light while boosting fiber and volume.",
          macros: {
            kcal: 45,
            protein_g: 2,
            carbs_g: 9,
            fat_g: 0.5,
            fiber_g: 3,
            sodium_mg: 110,
            calcium_mg: 45,
            iron_mg: 0.7,
            vitamin_c_mg: 20,
          },
        }
      );
    } else {
      candidates.push(
        {
          name: "Mini yoghurt + fruit dessert",
          recipe:
            "• 60 g yoghurt\n" +
            "• 40–50 g fruit\n" +
            "• 1–2 squares dark chocolate shaved on top (optional)\n" +
            "\nKeeps dessert small but satisfying.",
          summary:
            "Acts like a tiny dessert that still adds some nutrition instead of pure sugar.",
          macros: {
            kcal: 130,
            protein_g: 4,
            carbs_g: 18,
            fat_g: 5,
            fiber_g: 2,
            sodium_mg: 60,
            calcium_mg: 100,
            iron_mg: 0.6,
            vitamin_c_mg: 15,
          },
        }
      );
    }
  }

  /* ---------- High-protein sides ---------- */
  if (macroPreference === "high_protein") {
    candidates.push(
      {
        name: "Greek yoghurt + roasted chana bowl",
        recipe:
          "• 120 g low-fat Greek yoghurt\n" +
          "• 10–15 g roasted chana (or a very small handful of roasted chickpeas)\n" +
          "• Salt, pepper, chilli flakes if you like it spicy\n" +
          "\nMix and eat alongside or after the main dish.",
        summary:
          "Adds a concentrated shot of protein with limited fats and carbs, very useful if your main recipe is carb- or fat-heavy.",
        macros: {
          kcal: 190,
          protein_g: 22,
          carbs_g: 10,
          fat_g: 5,
          fiber_g: 2,
          sodium_mg: 220,
          calcium_mg: 160,
          iron_mg: 1.5,
          vitamin_c_mg: 3,
        },
      },
      {
        name: "Paneer / tofu bhurji mini-portion",
        recipe:
          "• 40–50 g crumbled paneer or firm tofu\n" +
          "• Onion, tomato, and basic masala (very little oil)\n" +
          "\nLightly sauté with spices and serve as a small scoop on the side.",
        summary:
          "Pairs really well with Indian mains and gives a strong protein push without massive calories.",
        macros: {
          kcal: 160,
          protein_g: 12,
          carbs_g: 4,
          fat_g: 11,
          fiber_g: 1,
          sodium_mg: 180,
          calcium_mg: 150,
          iron_mg: 1.2,
          vitamin_c_mg: 6,
        },
      }
    );

    if (mainType === "breakfasty" || mainType === "snacky") {
      candidates.push({
        name: "Egg white masala scramble",
        recipe:
          "• 2 egg whites\n" +
          "• Onion, tomato, coriander, and basic spices\n" +
          "\nScramble the egg whites with veggies. Keep oil very low.",
        summary:
          "Great when your breakfast is mostly carbs or fat and you want to pull the day back towards higher protein.",
        macros: {
          kcal: 110,
          protein_g: 13,
          carbs_g: 3,
          fat_g: 4,
          fiber_g: 1,
          sodium_mg: 190,
          calcium_mg: 40,
          iron_mg: 0.9,
          vitamin_c_mg: 8,
        },
      });
    }
  }

  /* ---------- High-carb sides ---------- */
  if (macroPreference === "high_carb") {
    candidates.push(
      {
        name: "Light fruit chaat",
        recipe:
          "• 120 g mixed fruit (apple, orange, banana, pomegranate, etc.)\n" +
          "• Chaat masala, lemon juice, pinch of black salt\n" +
          "\nToss lightly. Do not add extra sugar.",
        summary:
          "Gives a clean carb bump with some fiber and micronutrients; especially good if this meal is pre- or post-workout.",
        macros: {
          kcal: 170,
          protein_g: 3,
          carbs_g: 40,
          fat_g: 1,
          fiber_g: 4,
          sodium_mg: 160,
          calcium_mg: 50,
          iron_mg: 1,
          vitamin_c_mg: 40,
        },
      },
      {
        name: "Small boiled potato with masala",
        recipe:
          "• 80–100 g boiled potato\n" +
          "• Salt, chilli powder, lemon juice, coriander\n" +
          "\nToss in spices after boiling. Avoid extra oil.",
        summary:
          "Simple starchy side that pairs with almost any Indian main and pushes carbs up without crazy fats.",
        macros: {
          kcal: 140,
          protein_g: 3,
          carbs_g: 30,
          fat_g: 0.3,
          fiber_g: 2.5,
          sodium_mg: 160,
          calcium_mg: 20,
          iron_mg: 1,
          vitamin_c_mg: 16,
        },
      }
    );
  }

  /* ---------- Lower-fat sides ---------- */
  if (macroPreference === "lower_fat") {
    candidates.push(
      {
        name: "Raw veggie salad with lemon",
        recipe:
          "• 40 g cucumber\n" +
          "• 40 g tomato\n" +
          "• 20 g carrot or capsicum\n" +
          "• Lemon juice, salt, pepper\n" +
          "\nNo oil. Toss and serve fresh.",
        summary:
          "Adds a lot of volume and crunch with minimal fat, helping the whole meal feel lighter.",
        macros: {
          kcal: 40,
          protein_g: 2,
          carbs_g: 9,
          fat_g: 0.3,
          fiber_g: 3,
          sodium_mg: 100,
          calcium_mg: 40,
          iron_mg: 0.8,
          vitamin_c_mg: 20,
        },
      },
      {
        name: "Sprouted moong salad",
        recipe:
          "• 40–50 g steamed or raw sprouted moong\n" +
          "• Onion, tomato, coriander, lemon juice, salt, green chilli\n" +
          "\nMix and eat as a crunchy, low-fat protein + carb side.",
        summary:
          "Pushes protein and carbs without adding much fat, which is perfect when your main dish already uses oil or ghee.",
        macros: {
          kcal: 110,
          protein_g: 7,
          carbs_g: 18,
          fat_g: 1,
          fiber_g: 4,
          sodium_mg: 150,
          calcium_mg: 45,
          iron_mg: 1.4,
          vitamin_c_mg: 16,
        },
      }
    );
  }

  /* ---------- Small dessert-ish options (appear randomly) ---------- */
  // 20–25% chance to give a dessert-style but still portion-controlled option
  if (Math.random() < 0.25) {
    candidates.push({
      name: "Tiny dessert: dark chocolate + nuts",
      recipe:
        "• 1–2 small squares (5–8 g) dark chocolate (70%+)\n" +
        "• 5–8 g mixed nuts (almond / walnut / pistachio)\n" +
        "\nEat slowly at the end of the meal so a very small serving feels satisfying.",
      summary:
        "Lets you have something “fun” without completely blowing up calories; good when the main dish already covers your macro needs.",
      macros: {
        kcal: 120,
        protein_g: 3,
        carbs_g: 8,
        fat_g: 9,
        fiber_g: 2,
        sodium_mg: 5,
        calcium_mg: 20,
        iron_mg: 1.2,
        vitamin_c_mg: 0,
      },
    });
  }

  // Hard safety: if somehow we ended up with no candidates, fall back to a neutral yoghurt side.
  if (!candidates.length) {
    return {
      name: "Simple yoghurt side",
      recipe:
        "• 100 g low-fat yoghurt\n" +
        "• Salt, pepper, optional jeera powder\n" +
        "\nStir and serve chilled.",
      summary:
        "A very neutral side that adds a bit of protein and coolness to almost any Indian dish.",
      macros: {
        kcal: 80,
        protein_g: 5,
        carbs_g: 6,
        fat_g: 3,
        fiber_g: 0,
        sodium_mg: 110,
        calcium_mg: 150,
        iron_mg: 0.2,
        vitamin_c_mg: 2,
      },
    };
  }

  const chosen = pickOne(candidates);

  // Lightly personalise the summary with main dish name
  const decoratedSummary =
    chosen.summary +
    ` It is sized as a small side so it complements “${mealName}” instead of overshadowing it.`;

  return { ...chosen, summary: decoratedSummary };
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));

    const mealName: string = String(body.mealName ?? "This meal");
    const dayLabel: string = String(body.dayLabel ?? "Day");
    const mealLabel: string = String(body.mealLabel ?? "Meal");

    const mealTargetKcal: number | null =
      typeof body.mealTargetKcal === "number" && isFinite(body.mealTargetKcal)
        ? body.mealTargetKcal
        : null;

    const dailyTargets: DailyTargets | null = body.dailyTargets
      ? {
          kcal: Number(body.dailyTargets.kcal) || 0,
          proteinG: Number(body.dailyTargets.proteinG) || 0,
          carbG: Number(body.dailyTargets.carbG) || 0,
          fatG: Number(body.dailyTargets.fatG) || 0,
        }
      : null;

    const currentPortion: number =
      typeof body.currentPortion === "number" && isFinite(body.currentPortion)
        ? body.currentPortion
        : 1;

    const perServing: PerServingBody = body.perServing || {};
    const currentMacros: CurrentMacrosBody = body.currentMacros ?? null;

    const macroPreference: MacroPreference =
      (body.macroPreference as MacroPreference) || "balanced";

    const perServingProtein = Number(perServing.protein_g ?? 0);
    const perServingCarbs = Number(perServing.carbs_g ?? 0);
    const perServingFat = Number(perServing.fat_g ?? 0);

    let perServingKcal = Number(perServing.kcal ?? 0);
    if (!perServingKcal || !isFinite(perServingKcal)) {
      perServingKcal = kcalFromMacros(
        perServingProtein,
        perServingCarbs,
        perServingFat
      );
    }
    if (!perServingKcal || !isFinite(perServingKcal)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Not enough info about the main recipe macros to give advice.",
        },
        { status: 400 }
      );
    }

    // 👉 NEW: varied, context-aware side suggestion
    const sideSuggestion = buildSideSuggestion(macroPreference, mealName);
    const sideKcal = sideSuggestion.macros.kcal;

    // Compute suggested main portion from remaining kcal
    let portionSuggested = currentPortion;

    if (mealTargetKcal && mealTargetKcal > 0) {
      const mainTargetKcal = Math.max(
        80,
        mealTargetKcal - sideKcal // deduct side calories from target
      );
      const rawPortion = mainTargetKcal / perServingKcal;
      portionSuggested = clampPortion(rawPortion);
    }

    if (portionSuggested === 0.25 || portionSuggested === 2.0) {
      portionSuggested = Number(portionSuggested.toFixed(2));
    }

    const currentKcalInfo = currentMacros
      ? `Right now, with a portion of ×${currentPortion.toFixed(
          2
        )}, the main recipe is around ${Math.round(
          currentMacros.kcal
        )} kcal. `
      : "";

    const targetInfo =
      mealTargetKcal && mealTargetKcal > 0
        ? `Your target for ${mealLabel.toLowerCase()} is about ${mealTargetKcal} kcal. `
        : "";

    let preferenceSentence = "";
    switch (macroPreference) {
      case "high_protein":
        preferenceSentence =
          "I prioritised a side that bumps up protein without adding too many fats or carbs. ";
        break;
      case "high_carb":
        preferenceSentence =
          "I chose a side that pushes carbs up in a clean way, which works well around training or when you are under your carb target. ";
        break;
      case "lower_fat":
        preferenceSentence =
          "I picked a side that keeps fat low while still adding volume and fiber. ";
        break;
      case "balanced":
      default:
        preferenceSentence =
          "I went for a balanced side that nudges all macros gently without overloading any one of them. ";
        break;
    }

    const reasoning =
      `${currentKcalInfo}${targetInfo}` +
      `By setting the main recipe portion to around ×${portionSuggested.toFixed(
        2
      )}, the main dish should land closer to its share of the meal calories after leaving room for the side (~${sideKcal} kcal). ` +
      preferenceSentence +
      `Because “${mealName}” looks like a ${classifyMain(
        mealName
      )} style dish, this side is chosen to feel natural next to it instead of random. ` +
      `Overall, this combination should help ${dayLabel.toLowerCase()} stay more aligned with your daily targets while keeping the meal satisfying.`;

    return NextResponse.json({
      ok: true,
      portionSuggested,
      sideName: sideSuggestion.name,
      sideRecipe: sideSuggestion.recipe,
      sideSummary: sideSuggestion.summary,
      reasoning,
      sideMacros: sideSuggestion.macros,
    });
  } catch (e: any) {
    console.error("Advice route error", e);
    return NextResponse.json(
      { ok: false, error: e?.message || "Server error" },
      { status: 500 }
    );
  }
}
