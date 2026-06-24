"use client";

import { useState, useEffect } from "react";
import { login, getUser, ensureAdminSeed } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Link from "next/link";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    // Seed demo admin (admin@example.com / admin123) in this browser if missing
    ensureAdminSeed();
  }, []);

  const onSubmit = async () => {
    setErr(null);
    if (!email || !pw) {
      setErr("Enter email and password.");
      return;
    }
    try {
      await login(email, pw);
      const me = getUser();
      if (typeof window !== "undefined") {
        if (me?.role === "admin") window.location.href = "/admin";
        else window.location.href = "/dashboard";
      }
    } catch (e: any) {
      setErr(e.message || "Could not log in.");
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h1 className="mb-2 text-2xl font-semibold">Log in</h1>
          <p className="mb-6 text-sm text-neutral-600">
            No account?{" "}
            <Link className="underline" href="/signup">
              Sign up
            </Link>
          </p>
          <div className="grid gap-3">
            <div>
              <div className="text-sm text-neutral-700">Email</div>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <div className="text-sm text-neutral-700">Password</div>
              <Input
                type="password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
              />
            </div>
            {err && (
              <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">
                {err}
              </div>
            )}
            <div className="flex gap-2">
              <Button onClick={onSubmit}>Log in</Button>
              <Link href="/">
                <Button variant="secondary">Cancel</Button>
              </Link>
            </div>
            <div className="text-xs text-neutral-500">
              Demo admin: <code>admin@example.com</code> /{" "}
              <code>admin123</code>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
