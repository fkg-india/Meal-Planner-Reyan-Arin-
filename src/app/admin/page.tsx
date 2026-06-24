"use client";

import { useEffect, useState } from "react";
import {
  getUser,
  getAuthRecord,
  updateUserMeta,
  resetPassword,
  changeEmail,
  deleteUser,
  ensureAdminSeed,
  importLegacyUsers,
} from "@/lib/auth";
import { getUsersIndex, getItemForUser } from "@/lib/store";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Row = {
  email: string;
  name: string;
  role: "user" | "admin";
  passHash: string;
  weightsCount: number;
  profile: any;
  onboarding: any;
};

export default function AdminPage() {
  const me = getUser();
  const [rows, setRows] = useState<Row[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    ensureAdminSeed();
  }, []);

  const load = () => {
    const meNow = getUser();
    if (!meNow || meNow.role !== "admin") {
      setErr("Not authorized. Log in as admin (admin@example.com / admin123).");
      setRows([]);
      return;
    }
    const list = getUsersIndex();
    const out: Row[] = list.map((u) => {
      const auth = getAuthRecord(u.email);
      return {
        email: u.email,
        name: u.name,
        role: u.role,
        passHash: auth?.passHash || "—",
        weightsCount: (getItemForUser<any[]>(u.email, "weights") || []).length,
        profile: getItemForUser(u.email, "profile"),
        onboarding: getItemForUser(u.email, "onboarding"),
      };
    });
    setRows(out);
    setErr(null);
  };

  useEffect(() => {
    load();
  }, []);

  if (err) {
    return (
      <div className="mx-auto max-w-lg">
        <Card className="border-none shadow-sm">
          <CardContent className="p-6">
            <h1 className="mb-2 text-2xl font-semibold">Admin</h1>
            <p className="text-sm text-red-600">{err}</p>
            <a className="mt-4 inline-block underline" href="/login">
              Go to Login
            </a>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl">
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-semibold">Admin — Users</h1>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={async () => {
                  try {
                    const res = await importLegacyUsers();
                    alert(`Imported: ${res.imported.length} · Skipped: ${res.skipped.length}`);
                    load(); // refresh table
                  } catch (e: any) {
                    alert(e.message || "Import failed.");
                  }
                }}
              >
                Import legacy users
              </Button>
              <a href="/dashboard">
                <Button variant="secondary">Back to Dashboard</Button>
              </a>
            </div>
          </div>

          <p className="mb-4 mt-1 text-sm text-neutral-600">
            View and manage all users. You can edit name/role, reset passwords, change emails (migrates data),
            or delete accounts. Passwords are stored as <b>SHA-256 hashes</b>; plaintext passwords are never shown.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-neutral-600">
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Pass hash</th>
                  <th className="py-2 pr-3">Weights</th>
                  <th className="py-2 pr-3">Profile</th>
                  <th className="py-2 pr-3">Onboarding</th>
                  <th className="py-2 pr-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <UserRow
                    key={r.email}
                    row={r}
                    refresh={load}
                    isMe={me?.email?.toLowerCase() === r.email.toLowerCase()}
                  />
                ))}
                {!rows.length && (
                  <tr>
                    <td className="py-2 pr-3 text-neutral-500" colSpan={8}>
                      No users yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function UserRow({
  row,
  refresh,
  isMe,
}: {
  row: Row;
  refresh: () => void;
  isMe: boolean;
}) {
  const [name, setName] = useState(row.name);
  const [role, setRole] = useState<Row["role"]>(row.role);
  const [newPw, setNewPw] = useState("");
  const [newEmail, setNewEmail] = useState(row.email);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const saveMeta = async () => {
    setBusy(true);
    try {
      updateUserMeta(row.email, { name, role });
      alert("Updated name/role.");
      refresh();
    } catch (e: any) {
      alert(e.message || "Failed to update.");
    } finally {
      setBusy(false);
    }
  };

  const doResetPw = async () => {
    if (!newPw || newPw.length < 6) {
      alert("Password must be at least 6 characters.");
      return;
    }
    setBusy(true);
    try {
      await resetPassword(row.email, newPw);
      alert("Password reset.");
      setNewPw("");
      refresh();
    } catch (e: any) {
      alert(e.message || "Failed to reset password.");
    } finally {
      setBusy(false);
    }
  };

  const doChangeEmail = () => {
    const oldE = row.email;
    const e = newEmail.trim().toLowerCase();
    if (!e || !e.includes("@")) {
      alert("Enter a valid email.");
      return;
    }
    setBusy(true);
    try {
      changeEmail(oldE, e);
      alert("Email changed and data migrated.");
      refresh();
    } catch (e: any) {
      alert(e.message || "Failed to change email.");
    } finally {
      setBusy(false);
    }
  };

  const doDelete = () => {
    if (isMe) {
      alert("You cannot delete the admin account you are currently using.");
      return;
    }
    if (!confirm(`Delete user ${row.email}? This removes all their data.`)) return;
    setBusy(true);
    try {
      deleteUser(row.email);
      alert("User deleted.");
      refresh();
    } catch (e: any) {
      alert(e.message || "Failed to delete user.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className="border-b last:border-b-0 align-top">
      <td className="py-2 pr-3">
        <Input
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
          className="w-56"
        />
        <div className="mt-1">
          <Button variant="secondary" size="sm" onClick={doChangeEmail} disabled={busy}>
            Change email
          </Button>
        </div>
      </td>
      <td className="py-2 pr-3">
        <Input value={name} onChange={(e) => setName(e.target.value)} className="w-40" />
      </td>
      <td className="py-2 pr-3">
        <select
          className="w-28 rounded-md border bg-white px-2 py-1 text-sm"
          value={role}
          onChange={(e) => setRole(e.target.value as Row["role"])}
        >
          <option value="user">user</option>
          <option value="admin">admin</option>
        </select>
      </td>
      <td className="py-2 pr-3">
        <div className="max-w-[260px] break-all text-xs text-neutral-700">{row.passHash}</div>
      </td>
      <td className="py-2 pr-3">{row.weightsCount}</td>
      <td className="py-2 pr-3">
        <pre className="whitespace-pre-wrap text-xs text-neutral-700 bg-neutral-50 p-2 rounded max-w-xs max-h-40 overflow-auto">
          {JSON.stringify(row.profile ?? null, null, 2)}
        </pre>
      </td>
      <td className="py-2 pr-3">
        <pre className="whitespace-pre-wrap text-xs text-neutral-700 bg-neutral-50 p-2 rounded max-w-xs max-h-40 overflow-auto">
          {JSON.stringify(row.onboarding ?? null, null, 2)}
        </pre>
      </td>
      <td className="py-2 pr-3">
        <div className="flex flex-col gap-2">
          <Button size="sm" onClick={saveMeta} disabled={busy}>
            Save name/role
          </Button>
          <div className="flex items-center gap-2">
            <Input
              placeholder="New password"
              type="password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="w-40"
            />
            <Button size="sm" variant="secondary" onClick={doResetPw} disabled={busy}>
              Reset PW
            </Button>
          </div>
          <Button size="sm" variant="destructive" onClick={doDelete} disabled={busy}>
            Delete user
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Hide keys help" : "Keys help"}
          </Button>
          {expanded && (
            <div className="rounded-md border bg-neutral-50 p-2 text-xs text-neutral-600">
              Tip: Changing email migrates all user-scoped keys (profile, onboarding, weights, dist, etc.).
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}
