// src/lib/auth.ts
import {
  getUsersIndex,
  upsertUsersIndex,
  removeFromUsersIndex,
  migrateUserEmail,
  removeUserData,
} from "./store";

const isBrowser = () =>
  typeof window !== "undefined" && typeof localStorage !== "undefined";

type Role = "user" | "admin";

type AuthRecord = {
  email: string;
  name: string;
  passHash: string; // SHA-256 hex
  role: Role;
};

const SESSION_KEY = "mp.session";          // { email, name, role }
const AUTH_PREFIX = "mp.auth.u:";          // + email(lower)
const ADMIN_SEEDED = "mp.adminSeeded:v1";  // flag to seed demo admin once

function normEmail(e: string) { return e.toLowerCase().trim(); }
function authKey(email: string) { return `${AUTH_PREFIX}${normEmail(email)}`; }

export function getUser(): { email: string; name?: string; role?: Role } | null {
  if (!isBrowser()) return null;
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export function signOut() {
  if (!isBrowser()) return;
  localStorage.removeItem(SESSION_KEY);
}

export async function sha256Hex(text: string): Promise<string> {
  // 1) Browser secure context (HTTPS or localhost)
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const enc = new TextEncoder().encode(text);
    const buf = await window.crypto.subtle.digest("SHA-256", enc);
    const bytes = Array.from(new Uint8Array(buf));
    return bytes.map(b => b.toString(16).padStart(2, "0")).join("");
  }

  // 2) Server-side (Node)
  try {
    const nodeCrypto = await import("crypto");
    const hash = nodeCrypto.createHash("sha256");
    hash.update(text);
    return hash.digest("hex");
  } catch (err) {
    // ignore if crypto not available
  }

  // 3) Fallback for insecure browser context (http://<IP>:3000)
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash) ^ text.charCodeAt(i);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}


export async function signup(name: string, email: string, password: string) {
  if (!isBrowser()) return;
  email = normEmail(email);
  const key = authKey(email);
  if (localStorage.getItem(key)) throw new Error("User already exists.");
  const passHash = await sha256Hex(password);
  const rec: AuthRecord = { email, name: name.trim(), passHash, role: "user" };
  localStorage.setItem(key, JSON.stringify(rec));
  upsertUsersIndex({ email, name: rec.name, role: rec.role });
  localStorage.setItem(SESSION_KEY, JSON.stringify({ email, name: rec.name, role: rec.role }));
}

export async function login(email: string, password: string) {
  if (!isBrowser()) return;
  email = normEmail(email);
  const key = authKey(email);
  const raw = localStorage.getItem(key);
  if (!raw) throw new Error("No such user.");
  const rec = JSON.parse(raw) as AuthRecord;
  const passHash = await sha256Hex(password);
  if (passHash !== rec.passHash) throw new Error("Incorrect password.");
  localStorage.setItem(SESSION_KEY, JSON.stringify({ email, name: rec.name, role: rec.role }));
}

export function getAuthRecord(email: string): AuthRecord | null {
  if (!isBrowser()) return null;
  const raw = localStorage.getItem(authKey(email));
  if (!raw) return null;
  try { return JSON.parse(raw) as AuthRecord; } catch { return null; }
}

// ----- Admin: seed demo admin once -----
export async function ensureAdminSeed() {
  if (!isBrowser()) return;
  if (localStorage.getItem(ADMIN_SEEDED)) return;
  const email = "admin@example.com";
  if (!getAuthRecord(email)) {
    const passHash = await sha256Hex("admin123");
    const rec: AuthRecord = { email: normEmail(email), name: "Admin", passHash, role: "admin" };
    localStorage.setItem(authKey(email), JSON.stringify(rec));
    upsertUsersIndex({ email: rec.email, name: rec.name, role: rec.role });
  }
  localStorage.setItem(ADMIN_SEEDED, "1");
}

// ----- Admin operations -----
export function requireAdmin() {
  const me = getUser();
  if (!me || me.role !== "admin") throw new Error("Not authorized (admin only).");
}

// Update name/role (not email)
export function updateUserMeta(email: string, meta: { name?: string; role?: Role }) {
  requireAdmin();
  email = normEmail(email);
  const rec = getAuthRecord(email);
  if (!rec) throw new Error("User not found.");
  const next: AuthRecord = { ...rec, ...meta };
  localStorage.setItem(authKey(email), JSON.stringify(next));

  const idx = getUsersIndex();
  const i = idx.findIndex(u => u.email === email);
  if (i >= 0) {
    idx[i] = { email, name: next.name, role: next.role };
  }
  // reflect changes immediately
  localStorage.setItem("mp.users", JSON.stringify(idx));
}

// Reset password (set new pass hash)
export async function resetPassword(email: string, newPassword: string) {
  requireAdmin();
  email = normEmail(email);
  const rec = getAuthRecord(email);
  if (!rec) throw new Error("User not found.");
  const passHash = await sha256Hex(newPassword);
  const next: AuthRecord = { ...rec, passHash };
  localStorage.setItem(authKey(email), JSON.stringify(next));
}

// Change email (migrate all user data keys and auth record)
export function changeEmail(oldEmail: string, newEmail: string) {
  requireAdmin();
  oldEmail = normEmail(oldEmail);
  newEmail = normEmail(newEmail);
  if (oldEmail === newEmail) return;

  const oldRec = getAuthRecord(oldEmail);
  if (!oldRec) throw new Error("User not found.");

  if (getAuthRecord(newEmail)) throw new Error("New email already in use.");

  // Move auth record
  localStorage.setItem(authKey(newEmail), JSON.stringify({ ...oldRec, email: newEmail }));
  localStorage.removeItem(authKey(oldEmail));

  // Migrate all per-user data keys
  migrateUserEmail(oldEmail, newEmail);

  // Update users index
  const idx = getUsersIndex();
  const i = idx.findIndex(u => u.email === oldEmail);
  if (i >= 0) {
    idx[i] = { email: newEmail, name: idx[i].name, role: idx[i].role };
    localStorage.setItem("mp.users", JSON.stringify(idx));
  }
}

// Delete user (auth + all per-user data)
export function deleteUser(email: string) {
  requireAdmin();
  email = normEmail(email);

  // remove auth record
  localStorage.removeItem(authKey(email));

  // remove user-scoped app data
  removeUserData(email);

  // remove from index
  removeFromUsersIndex(email);
}
// ---- Legacy users import (pre-password era) ----
function discoverLegacyEmails(): string[] {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return [];
  const emails = new Set<string>();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    // matches keys like mp.<something>.u:someone@example.com
    const m = /^mp\.[^.]+\.u:(.+)$/.exec(k);
    if (m && m[1]) emails.add(m[1].toLowerCase());
  }
  return Array.from(emails);
}

export async function importLegacyUsers(): Promise<{ imported: string[]; skipped: string[] }> {
  requireAdmin();
  const found = discoverLegacyEmails();
  const imported: string[] = [];
  const skipped: string[] = [];

  for (const email of found) {
    // skip if auth already exists
    const existing = getAuthRecord(email);
    if (existing) { skipped.push(email); continue; }

    // Try name from stored profile/onboarding; fallback to email
    let name = email;
    try {
      const rawProfile = localStorage.getItem(`mp.profile.u:${email}`);
      if (rawProfile) {
        const prof = JSON.parse(rawProfile);
        if (prof?.name) name = String(prof.name);
      } else {
        const rawOnb = localStorage.getItem(`mp.onboarding.u:${email}`);
        if (rawOnb) {
          const onb = JSON.parse(rawOnb);
          if (onb?.name) name = String(onb.name);
        }
      }
    } catch {}

    // Create auth record with a random hash; admin will set a real password later
    const rand = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    const enc = new TextEncoder().encode(rand);
    const buf = await crypto.subtle.digest("SHA-256", enc);
    const passHash = Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,"0")).join("");

    const rec = { email: email.toLowerCase(), name, passHash, role: "user" as const };
    localStorage.setItem(`mp.auth.u:${email}`, JSON.stringify(rec));

    // add to users index if missing
    const rawIdx = localStorage.getItem("mp.users");
    const idx = rawIdx ? (JSON.parse(rawIdx) as {email:string;name:string;role:"user"|"admin"}[]) : [];
    if (!idx.find(u => u.email === email)) {
      idx.push({ email, name, role: "user" });
      localStorage.setItem("mp.users", JSON.stringify(idx));
    }

    imported.push(email);
  }

  return { imported, skipped };
}
