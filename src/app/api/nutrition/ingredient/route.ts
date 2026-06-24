// Ensure this route runs on Node, not Edge
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { getIngredientNutrition } from "@/lib/nutrition/usda";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const query = (body?.query ?? "").toString().trim();
    const grams = Number(body?.grams ?? 100);

    if (!query) {
      return NextResponse.json({ ok: false, error: "Missing 'query'" }, { status: 400 });
    }
    if (!process.env.USDA_API_KEY) {
      return NextResponse.json({ ok: false, error: "USDA_API_KEY not set" }, { status: 500 });
    }

    const result = await getIngredientNutrition(query, grams);
    return NextResponse.json({ ok: true, data: result });
  } catch (err: any) {
    // Surface the real reason instead of generic “fetch failed”
    const details = {
      message: err?.message || "unknown error",
      code: err?.code,
      cause: err?.cause?.code || err?.cause?.message,
      stack: process.env.NODE_ENV === "development" ? err?.stack : undefined,
    };
    // Log server-side for debugging
    console.error("[/api/nutrition/ingredient] ERROR:", details);
    return NextResponse.json({ ok: false, error: details }, { status: 502 });
  }
}
