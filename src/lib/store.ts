// src/lib/store.ts
import { getUser } from "./auth";

const isBrowser = () =>
  typeof window !== "undefined" && typeof localStorage !== "undefined";

function normEmail(e?: string) {
  return (e || "").toLowerCase().trim();
}

function keyForUser(k: string, email?: string) {
  const id = normEmail(email || getUser()?.email || "anon");
  return `mp.${k}.u:${id}`;
}

export function setUserItem<T>(key: string, value: T) {
  if (!isBrowser()) return;
  localStorage.setItem(keyForUser(key), JSON.stringify(value));
}
export function getUserItem<T>(key: string): T | null {
  if (!isBrowser()) return null;
  const raw = localStorage.getItem(keyForUser(key));
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}
export function removeUserItem(key: string) {
  if (!isBrowser()) return;
  localStorage.removeItem(keyForUser(key));
}

// ----- Cross-user admin helpers -----
export function getItemForUser<T>(email: string, key: string): T | null {
  if (!isBrowser()) return null;
  const raw = localStorage.getItem(keyForUser(key, email));
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}
export function setItemForUser<T>(email: string, key: string, value: T) {
  if (!isBrowser()) return;
  localStorage.setItem(keyForUser(key, email), JSON.stringify(value));
}

// Global users index
const USERS_KEY = "mp.users"; // array of {email,name,role}
export type UserIndex = { email: string; name: string; role: "user"|"admin" }[];

export function getUsersIndex(): UserIndex {
  if (!isBrowser()) return [];
  const raw = localStorage.getItem(USERS_KEY);
  if (!raw) return [];
  try { return JSON.parse(raw) as UserIndex; } catch { return []; }
}
export function saveUsersIndex(list: UserIndex) {
  if (!isBrowser()) return;
  localStorage.setItem(USERS_KEY, JSON.stringify(list));
}
export function upsertUsersIndex(entry: UserIndex[number]) {
  const list = getUsersIndex();
  const i = list.findIndex(u => u.email.toLowerCase() === entry.email.toLowerCase());
  if (i >= 0) list[i] = entry; else list.push(entry);
  saveUsersIndex(list);
}
export function removeFromUsersIndex(email: string) {
  const list = getUsersIndex().filter(u => u.email.toLowerCase() !== normEmail(email));
  saveUsersIndex(list);
}

// Enumerate all per-user keys for a given email
function allKeysForEmail(email: string): string[] {
  if (!isBrowser()) return [];
  const suffix = `u:${normEmail(email)}`;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith("mp.") && k.endsWith(suffix)) keys.push(k);
  }
  return keys;
}

// Migrate all per-user data keys from oldEmail -> newEmail
export function migrateUserEmail(oldEmail: string, newEmail: string) {
  if (!isBrowser()) return;
  const keys = allKeysForEmail(oldEmail);
  keys.forEach(k => {
    const val = localStorage.getItem(k);
    if (val == null) return;
    const newKey = k.replace(`u:${normEmail(oldEmail)}`, `u:${normEmail(newEmail)}`);
    localStorage.setItem(newKey, val);
    localStorage.removeItem(k);
  });
}

// Remove all per-user data (except auth record; handled in auth.ts)
export function removeUserData(email: string) {
  if (!isBrowser()) return;
  const keys = allKeysForEmail(email);
  keys.forEach(k => localStorage.removeItem(k));
}
