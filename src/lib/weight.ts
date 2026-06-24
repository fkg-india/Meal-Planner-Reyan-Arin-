// src/lib/weight.ts
import { getUserItem, setUserItem } from "./store";

export type WeightEntry = {
  date: string;        // "YYYY-MM-DD" (local date)
  weightKg: number;
  sleepHours?: number; // optional context
  sodiumHigh?: boolean;
  note?: string;
};

const KEY = "weights";

export function toDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isDateKey(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function getEntries(): WeightEntry[] {
  const arr = getUserItem<WeightEntry[]>(KEY) || [];
  // sort newest first
  return [...arr].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function upsertEntry(entry: WeightEntry) {
  const all = getEntries();
  const idx = all.findIndex((e) => e.date === entry.date);
  if (idx >= 0) all[idx] = entry;
  else all.unshift(entry);
  setUserItem(KEY, all);
}

export function upsertMany(entries: WeightEntry[]) {
  const map = new Map<string, WeightEntry>();
  getEntries().forEach((e) => map.set(e.date, e));
  entries.forEach((e) => map.set(e.date, e)); // incoming overwrites same day
  const merged = Array.from(map.values()).sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : 0
  );
  setUserItem(KEY, merged);
}

export function lastWeight(): number | null {
  const e = getEntries()[0];
  return e?.weightKg ?? null;
}

export function averageKg(entries: WeightEntry[]): number | null {
  if (!entries.length) return null;
  const sum = entries.reduce((a, e) => a + e.weightKg, 0);
  return +(sum / entries.length).toFixed(2);
}

export function entriesInLastNDays(n: number, ref = new Date()): WeightEntry[] {
  const start = new Date(ref);
  start.setDate(start.getDate() - (n - 1));
  const startKey = toDateKey(start);
  return getEntries().filter((e) => e.date >= startKey);
}

// 7-day rolling average (last 7 calendar days)
export function last7DayAvg(): number | null {
  const e7 = entriesInLastNDays(7);
  return averageKg(e7);
}

// Weekly trend: avg(last 7 days) - avg(prev 7 days)
export function weeklyChange(): { deltaKg: number | null; a1: number | null; a0: number | null } {
  const today = new Date();
  const last7 = entriesInLastNDays(7, today);
  const prevRef = new Date(today);
  prevRef.setDate(prevRef.getDate() - 7);
  const prev7 = entriesInLastNDays(7, prevRef).filter(
    (e) => e.date < toDateKey(today) && e.date >= toDateKey(prevRef)
  );

  const a1 = averageKg(last7);
  const a0 = averageKg(prev7);
  if (a1 == null || a0 == null) return { deltaKg: null, a1, a0 };
  return { deltaKg: +(a1 - a0).toFixed(2), a1, a0 };
}

// Noisiness guards for auto-adjust
export function last7Stats() {
  const last7 = entriesInLastNDays(7);
  const count = last7.length;
  const sodiumDays = last7.reduce((n, e) => n + (e.sodiumHigh ? 1 : 0), 0);
  const sleepVals = last7.map((e) => e.sleepHours).filter((v): v is number => typeof v === "number");
  const avgSleep = sleepVals.length ? +(sleepVals.reduce((a, b) => a + b, 0) / sleepVals.length).toFixed(2) : null;
  return { count, sodiumDays, avgSleep, last7 };
}

/** ---------- Bulk parse helper ---------- */
export function parseBulkWeights(text: string): {
  entries: WeightEntry[];
  errors: { line: number; message: string }[];
} {
  const entries: WeightEntry[] = [];
  const errors: { line: number; message: string }[] = [];

  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const trimmed = raw.trim();
    if (!trimmed) return; // skip empty lines

    const parts = trimmed.split(",").map((p) => p.trim());
    if (parts.length < 2) {
      errors.push({ line: lineNo, message: "Need at least date and weight." });
      return;
    }

    const date = parts[0];
    if (!isDateKey(date)) {
      errors.push({ line: lineNo, message: "Date must be YYYY-MM-DD." });
      return;
    }

    const weight = Number(parts[1]);
    if (!isFinite(weight) || weight <= 0) {
      errors.push({ line: lineNo, message: "Weight must be a positive number." });
      return;
    }

    let sleepHours: number | undefined = undefined;
    if (parts[2] !== undefined && parts[2] !== "") {
      const s = Number(parts[2]);
      if (isFinite(s) && s >= 0 && s <= 24) sleepHours = s;
      else {
        errors.push({ line: lineNo, message: "Sleep must be 0–24 hours (or blank)." });
        return;
      }
    }

    let sodiumHigh: boolean | undefined = undefined;
    if (parts[3] !== undefined && parts[3] !== "") {
      const val = parts[3].toLowerCase();
      if (["yes", "true", "1", "y"].includes(val)) sodiumHigh = true;
      else if (["no", "false", "0", "n"].includes(val)) sodiumHigh = false;
      else {
        errors.push({ line: lineNo, message: "Sodium flag must be yes/no (or blank)." });
        return;
      }
    }

    let note: string | undefined = undefined;
    if (parts.length >= 5) {
      note = parts.slice(4).join(", ").trim();
      if (!note) note = undefined;
    }

    entries.push({ date, weightKg: weight, sleepHours, sodiumHigh, note });
  });

  return { entries, errors };
}
