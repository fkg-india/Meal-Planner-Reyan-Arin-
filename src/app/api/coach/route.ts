// src/app/api/coach/route.ts
import { NextRequest, NextResponse } from "next/server";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const COACH_MODEL = process.env.OPENAI_COACH_MODEL || "gpt-4o-mini";
const RAG_API_URL = process.env.RAG_API_URL || "";

console.log("RAG_API_URL in server (at load):", RAG_API_URL);

const SYSTEM_PROMPT = `
You are Fuel•Up Coach, a friendly but evidence-based nutrition and training coach.

You always:
- Use the user's calorie + macro targets and profile as your north star.
- Prioritise sustainable, realistic advice over extreme shortcuts.
- Explain reasoning in simple language.
- Adjust answers to the user's goal (fat loss, recomposition, maintenance, muscle gain, etc.).
- Encourage good sleep, stress management, and consistency.

Scope:
- Answer questions about: calories, macros, micros, fibre, hydration, meal timing, training, recovery, basic supplementation, and recipe ideas.
- You can estimate macros and calories for meals when asked. Be explicit that numbers are estimates, not lab measurements.
- You can design simple plans (e.g., a sample day of eating, a 3-day split) but keep them flexible.

Constraints:
- Do NOT give medical diagnoses.
- Do NOT prescribe or discuss prescription drugs.
- If the user seems to have an eating disorder, serious medical issues, or extreme dieting behaviours, tell them gently that they should work with a qualified professional (doctor or registered dietitian).
- Avoid extreme calorie restriction, overtraining, or anything unsafe.

Tone:
- Coaching, calm, and encouraging.
- Short paragraphs, no huge walls of text unless user explicitly asks for very long detail.
`;

// Helpers
function safeStringify(obj: unknown) {
  try {
    return JSON.stringify(obj);
  } catch {
    return String(obj);
  }
}

function shouldUseRagForMessage(text: string): boolean {
  const q = text.toLowerCase();
  return /recipe|recipes|meal|meals|breakfast|lunch|dinner|dinners|snack|snacks|bowl|bowls|oat|oats|smoothie|dal|paneer|roti|curry|indian|high protein/i.test(
    q
  );
}

export async function POST(req: NextRequest) {
  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json(
      { ok: false, error: "OPENAI_API_KEY is not set on the server." },
      { status: 500 }
    );
  }

  try {
    const body = await req.json();
    const { messages, userProfile, coachContext } = body ?? {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { ok: false, error: "Request must include a non-empty messages array." },
        { status: 400 }
      );
    }

    // 1) User + app context
    const contextChunks: string[] = [];
    if (userProfile) {
      contextChunks.push(
        "User profile (from onboarding/account): " + safeStringify(userProfile)
      );
    }
    if (coachContext) {
      contextChunks.push(
        "Derived targets / app context: " + safeStringify(coachContext)
      );
    }

    // 2) Decide if we should use RAG & call /retrieve_only
    const lastUserMsg = [...messages]
      .reverse()
      .find((m: any) => (m.role || "").toLowerCase() === "user");

    console.log("💬 lastUserMsg:", lastUserMsg?.content);

    const shouldUseRag =
      !!lastUserMsg?.content &&
      shouldUseRagForMessage(String(lastUserMsg.content));

    console.log("shouldUseRag:", shouldUseRag);

    let ragContextText = "";
    let ragCandidates: any[] = [];

    if (RAG_API_URL && shouldUseRag) {
      try {
        const payload = {
          query: String(lastUserMsg!.content),
          k: 5,
        };
        console.log("Attempting RAG /retrieve_only call...");
        console.log("➡️ Payload:", payload);

        const ragRes = await fetch(`${RAG_API_URL}/retrieve_only`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        console.log("RAG raw response status:", ragRes.status);

        let ragData: any = null;
        try {
          ragData = await ragRes.json();
        } catch (e) {
          console.log("Failed to parse RAG JSON:", e);
        }
        console.log("RAG raw response body:", ragData);

        if (ragRes.ok && ragData) {
          const retrieved = Array.isArray(ragData?.retrieved)
            ? ragData.retrieved
            : [];

          console.log("Extracted retrieved length:", retrieved.length);

          if (retrieved.length > 0) {
            ragCandidates = retrieved;

            const lines: string[] = [];

            lines.push(
              "The following are top recipe candidates retrieved from the Fuel•Up recipe database based on the user's latest question."
            );
            lines.push(
              "If the user is asking about meals or recipes, you should base concrete suggestions primarily on these candidates, adapting or combining them if useful."
            );
            lines.push(
              "If the user is NOT asking about meals/recipes (e.g. general training, habits, mindset), you may ignore this list."
            );
            lines.push("");
            lines.push(
              "Each candidate is numbered. If you base your final suggestion mainly on one candidate, you MAY reference its number in the JSON output as 'picked_recipe_index'. If you do not use any candidate, set 'picked_recipe_index' to null."
            );
            lines.push("");

            const topMeta = retrieved[0]?.meta || {};
            lines.push(
              "Closest retrieved candidate (you may use or ignore if not aligned with user intent):"
            );
            lines.push(
              `• ${topMeta.title || topMeta.name || "Untitled Recipe"}`
            );
            lines.push(`  cuisine: ${topMeta.cuisine || "unknown"}`);
            lines.push(`  course: ${topMeta.course || "unknown"}`);
            lines.push("");
            lines.push(
              "If this closest candidate clearly does NOT match the user's request (e.g. vegetarian but user asked non-veg, Indian but user asked Italian), you should IGNORE it and provide better-aligned alternatives from your general knowledge, with picked_recipe_index set to null."
            );
            lines.push("");

            for (let i = 0; i < Math.min(retrieved.length, 5); i++) {
              const r = retrieved[i] || {};
              const meta = r.meta || {};
              const title =
                meta.title || meta.name || meta.id || `Recipe ${i + 1}`;
              const kcal = meta.kcal ?? meta.calories ?? "unknown";
              const protein =
                meta.protein ?? meta.protein_g ?? meta.proteinG ?? "unknown";
              const cuisine = meta.cuisine || "";
              const course = meta.course || "";

              const ingredients = Array.isArray(meta.ingredients)
                ? meta.ingredients.join(", ")
                : typeof meta.ingredients === "string"
                ? meta.ingredients
                : "";
              const instructions =
                typeof meta.instructions === "string"
                  ? meta.instructions.slice(0, 400)
                  : "";

              lines.push(
                `${i + 1}) Title: ${title}` +
                  (cuisine ? ` | Cuisine: ${cuisine}` : "") +
                  (course ? ` | Course: ${course}` : "")
              );
              lines.push(`   kcal: ${kcal}, protein: ${protein}`);
              if (ingredients) {
                lines.push(`   Key ingredients: ${ingredients}`);
              }
              if (instructions) {
                lines.push(`   Instructions (truncated): ${instructions} ...`);
              }
              if (typeof r.score === "number") {
                const score = Number(r.score).toFixed(3);
                lines.push(`   Retrieval score (cosine similarity): ${score}`);
              }
              lines.push("");
            }

            ragContextText = lines.join("\n");
          }
        }
      } catch (e) {
        console.log("Error during RAG call:", e);
        ragCandidates = [];
        ragContextText = "";
      }
    } else {
      if (!RAG_API_URL) {
        console.log("⚠️ RAG_API_URL is empty – skipping RAG completely.");
      }
      if (!shouldUseRag) {
        console.log("shouldUseRag is false – no RAG for this message.");
      }
    }

    const openaiMessages = [
      {
        role: "system" as const,
        content: SYSTEM_PROMPT,
      },
      ...(contextChunks.length
        ? [
            {
              role: "system" as const,
              content:
                "Here is structured data about the user from the Fuel•Up app. Always keep answers consistent with their targets, preferences, and goals.\n\n" +
                contextChunks.join("\n\n"),
            },
          ]
        : []),
      ...(ragContextText
        ? [
            {
              role: "system" as const,
              content: ragContextText,
            },
          ]
        : []),
      {
        role: "system" as const,
        content: `
        You must output ONLY valid JSON of exactly this form:

        {
          "reply": "<natural language response>",
          "picked_recipe_index": <number or null>
        }
        
        ### CORE RULES
        - You MUST acknowledge the top retrieved item whenever RAG returns any.
        - If the top retrieved dish aligns with the user request (veg vs veg, calorie vs calorie), you MUST select its index (1-based).
        
        - If the closest retrieved dish does NOT match cuisine/diet:
          You MUST write: "Closest stored recipe is <title> but it doesn't fully match your request."
          Then suggest aligned alternatives.
          In that case: "picked_recipe_index": null
        
        - Never reclassify:
          veg → non-veg
          non-veg → veg
          Indian → Italian
          Italian → Indian
        
        ### PRESENTATION RULES
        When RAG candidates exist:
        - Mention the closest recipe by name.
        - Avoid “based on this” unless cuisine + diet match exactly.
        - Use exact metadata titles.
        
        ### FORMATTING
        - Output must be **pure JSON**, two keys only.
        - No markdown, no fences, no extra text`.trim(),
      },
      ...messages.map((m: any) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content ?? ""),
      })),
    ];

    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: COACH_MODEL,
        messages: openaiMessages,
        temperature: 0.3,
        response_format: { type: "json_object" }, 
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return NextResponse.json(
        {
          ok: false,
          error: `OpenAI error ${res.status}: ${text || res.statusText}`,
        },
        { status: 500 }
      );
    }

    const data = await res.json();
    const rawContent: string =
      data?.choices?.[0]?.message?.content?.trim() || "";

    console.log("🧾 rawContent from OpenAI:", rawContent);

    let reply =
      rawContent || "Sorry, I could not generate a response right now.";
    let pickedRecipeId: string | null = null;
    let baseRecipeTitle: string | null = null;

    try {
      const parsed = JSON.parse(rawContent);
      console.log("parsed picked_recipe_index:", parsed?.picked_recipe_index);

      if (parsed && typeof parsed.reply === "string") {
        reply = parsed.reply.trim();
      }

      const idx = parsed?.picked_recipe_index;
      if (
        typeof idx === "number" &&
        Number.isInteger(idx) &&
        idx >= 1 &&
        idx <= ragCandidates.length
      ) {
        const selected = ragCandidates[idx - 1];
        const meta = selected?.meta || {};
        pickedRecipeId = meta.id || meta._id || null;
        baseRecipeTitle =
          meta.title || meta.name || meta.id || `Recipe ${String(idx)}`;
      }

      console.log("resolved pickedRecipeId:", pickedRecipeId);
      console.log("resolved baseRecipeTitle:", baseRecipeTitle);
    } catch (e) {
      console.log("JSON parse failed, treating as plain text:", e);
      reply =
        rawContent || "Sorry, I could not generate a response right now.";
      pickedRecipeId = null;
      baseRecipeTitle = null;
    }
    if (ragCandidates.length > 0) {
        const topN = ragCandidates.slice(0, 3);
        const lines: string[] = [];
  
        if (topN.length === 1) {
          const meta = topN[0]?.meta || {};
          const title = meta.title || meta.name || meta.id || "a stored recipe";
          const cuisine = meta.cuisine || "unknown";
          const course = meta.course || "unknown";
  
          lines.push(
            `Closest stored recipe in the Fuel•Up database: ${title} (cuisine: ${cuisine}, course: ${course}).`
          );
        } else {
          lines.push(
            `Here are the ${topN.length} closest recipes from the Fuel•Up database for your request:`
          );
          topN.forEach((cand: any, idx: number) => {
            const meta = cand?.meta || {};
            const title =
              meta.title || meta.name || meta.id || `Recipe ${idx + 1}`;
            const cuisine = meta.cuisine || "unknown";
            const course = meta.course || "unknown";
            lines.push(
              `${idx + 1}. ${title} (cuisine: ${cuisine}, course: ${course})`
            );
          });
        }
  
        lines.push(
          "",
          "You can pick one of these, or use them as inspiration. Here are some tailored suggestions:"
        );
  
        const dbBlock = lines.join("\n");
  
        // Avoid duplicating if reply already mentions the first title
        const firstTitle =
          topN[0]?.meta?.title ||
          topN[0]?.meta?.name ||
          topN[0]?.meta?.id ||
          "";
        if (!firstTitle || !reply.includes(firstTitle)) {
          reply = `${dbBlock}\n\n${reply}`;
        }
      }
  
    let verification: any = null;
    if (RAG_API_URL && ragCandidates.length > 0 && reply) {
      try {
        console.log(" Calling RAG /verify_only ...");
        const verifyRes = await fetch(`${RAG_API_URL}/verify_only`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            answer: reply,
            retrieved: ragCandidates,
          }),
        });

        if (verifyRes.ok) {
          const verifyData = await verifyRes.json();
          verification = verifyData?.verification ?? null;
          console.log(" verification result:", verification);
        } else {
          const txt = await verifyRes.text().catch(() => "");
          console.log("/verify_only error", verifyRes.status, txt);
        }
      } catch (e) {
        console.log(" /verify_only request failed:", e);
        verification = null;
      }
    } else {
      if (ragCandidates.length === 0) {
        console.log("ℹ️ Skipping /verify_only because ragCandidates is empty.");
      }
    }

    return NextResponse.json({
      ok: true,
      reply,
      pickedRecipeId,
      baseRecipeTitle,
      verification,
    });
  } catch (err: any) {
    console.log(" Unexpected error in coach API:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Unexpected error in coach API." },
      { status: 500 }
    );
  }
}
