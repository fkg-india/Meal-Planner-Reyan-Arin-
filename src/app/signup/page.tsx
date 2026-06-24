"use client";

import { useState, useEffect } from "react";
import { signup, ensureAdminSeed } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { ensureAdminSeed(); }, []);

  const onSubmit = async () => {
    setErr(null);
    if (!name || !email || !pw) { setErr("Please fill all fields."); return; }
    if (pw.length < 6) { setErr("Password must be at least 6 characters."); return; }
    if (pw !== pw2) { setErr("Passwords do not match."); return; }
    try {
      await signup(name, email, pw);
      router.push("/onboarding");
    } catch (e: any) {
      setErr(e.message || "Could not sign up.");
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h1 className="mb-2 text-2xl font-semibold">Create your account</h1>
          <p className="mb-6 text-sm text-neutral-600">Already have one? <Link className="underline" href="/login">Log in</Link></p>

          <div className="grid gap-3">
            <div>
              <div className="text-sm text-neutral-700">Name</div>
              <Input value={name} onChange={e=>setName(e.target.value)} />
            </div>
            <div>
              <div className="text-sm text-neutral-700">Email</div>
              <Input type="email" value={email} onChange={e=>setEmail(e.target.value)} />
            </div>
            <div>
              <div className="text-sm text-neutral-700">Password</div>
              <Input type="password" value={pw} onChange={e=>setPw(e.target.value)} />
            </div>
            <div>
              <div className="text-sm text-neutral-700">Confirm password</div>
              <Input type="password" value={pw2} onChange={e=>setPw2(e.target.value)} />
            </div>
            {err && <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{err}</div>}
            <div className="flex gap-2">
              <Button onClick={onSubmit}>Sign up</Button>
              <Link href="/"><Button variant="secondary">Cancel</Button></Link>
            </div>
            <div className="text-xs text-neutral-500">Demo note: we store a password <i>hash</i>, not the password itself.</div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
