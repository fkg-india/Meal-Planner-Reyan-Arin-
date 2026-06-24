"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-white">
      {/* Top nav */}
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Link href="/" className="flex items-center gap-2">
            <span className="inline-block h-6 w-6 rounded-full bg-emerald-600" />
            <span className="text-sm font-semibold tracking-wide">Fuel•Up</span>
          </Link>

          <nav className="hidden items-center gap-6 md:flex">
            <Link href="#how-it-works" className="text-sm text-neutral-600 hover:text-neutral-900">
              How it works
            </Link>
            <Link href="#features" className="text-sm text-neutral-600 hover:text-neutral-900">
              Features
            </Link>
            <Link href="#faq" className="text-sm text-neutral-600 hover:text-neutral-900">
              FAQ
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            <Link href="/login">
              <Button variant="secondary">Log in</Button>
            </Link>
            <Link href="/signup">
              <Button>Sign up</Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_50%_at_50%_0%,rgba(16,185,129,0.18),transparent_70%)]" />
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 md:grid-cols-2 md:py-24">
          <div>
            <h1 className="text-balance text-4xl font-bold leading-tight tracking-tight md:text-5xl">
              Your <span className="text-emerald-600">fitness journey</span> starts with
              <br className="hidden md:block" /> eating <span className="underline decoration-emerald-400">right</span>.
            </h1>
            <p className="mt-4 max-w-prose text-pretty text-neutral-600 md:text-lg">
              Fuel your body with a plan made for <b>your goals</b>, <b>your routine</b>,
              and <b>your preferences</b>. Smart calories, training-aware protein, and meals that fit your day.
            </p>

            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/signup">
                <Button className="h-11 px-6">Get started — it’s free</Button>
              </Link>
              <Link href="/login">
                <Button variant="secondary" className="h-11 px-6">Log in</Button>
              </Link>
              <Link href="#how-it-works" className="text-sm text-neutral-600 hover:text-neutral-900">
                Learn more →
              </Link>
            </div>

            <ul className="mt-8 grid gap-2 text-sm text-neutral-700">
              <li>• Tailored calories from science-based formulas</li>
              <li>• Training & lifestyle factored in (weights, cardio)</li>
              <li>• Protein set for muscle gain or retention</li>
              <li>• Meal timings & diet style (Non-veg / Veg / Vegan)</li>
              <li>• Allergies + favourite foods respected</li>
            </ul>
          </div>

          <Card className="border-none shadow-sm">
            <CardContent className="p-6">
              <div className="grid gap-3">
                <Badge>Fuel smart</Badge>
                <h3 className="text-xl font-semibold">Eat to perform. Not just less or more.</h3>
                <p className="text-sm text-neutral-600">
                  We blend your activity, training, goal speed, and wellness signals to set calories,
                  then split macros and meals that suit your schedule.
                </p>
                <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
                  <Stat label="Set your goal" value="Lose · Recomp · Gain" />
                  <Stat label="Meals per day" value="2–6 with timings" />
                  <Stat label="Protein smart" value="Goal-aware grams" />
                  <Stat label="Allergies safe" value="Yes" />
                </div>
                <Link href="/signup" className="mt-4">
                  <Button className="w-full">Create your plan</Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="border-t">
        <div className="mx-auto max-w-6xl px-4 py-16">
          <h2 className="text-center text-2xl font-semibold md:text-3xl">
            From setup to meals — in minutes
          </h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <Step
              num="1"
              title="Sign up"
              desc="Create your account so your data stays saved and editable anytime."
            />
            <Step
              num="2"
              title="Onboard"
              desc="Add basics, activity, training, goal pace (kg in weeks), diet, allergies & timings."
            />
            <Step
              num="3"
              title="See targets"
              desc="We explain BMR, PAL, exercise, metabolism adjustments, and your daily macros."
            />
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="border-t bg-neutral-50">
        <div className="mx-auto max-w-6xl px-4 py-16">
          <h2 className="text-center text-2xl font-semibold md:text-3xl">Why Fuel•Up?</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <Feature
              title="Fuel the body, not just the scale"
              desc="Protein adjusts when cutting, recomping, or lean gaining — to keep/ build lean mass."
            />
            <Feature
              title="Plans that fit your day"
              desc="Choose 2–6 meals with preferred times; we split calories accordingly."
            />
            <Feature
              title="Eat what you like"
              desc="Allergies respected, favourite foods encouraged — better adherence, better results."
            />
          </div>
        </div>
      </section>

      {/* FAQ (stub) */}
      <section id="faq" className="border-t">
        <div className="mx-auto max-w-6xl px-4 py-16">
          <h2 className="text-center text-2xl font-semibold md:text-3xl">FAQs</h2>
          <div className="mx-auto mt-6 max-w-3xl space-y-4 text-sm text-neutral-700">
            <p><b>How are calories calculated?</b> Mifflin–St Jeor BMR × PAL + training kcal, adjusted by wellness signals; goals convert kg↔weeks into a safe daily deficit/surplus.</p>
            <p><b>Can I edit later?</b> Yes — sign in, click <i>Edit information</i> on your dashboard.</p>
            <p><b>Do you support Veg/Vegan?</b> Absolutely. Select diet style and add favourite foods for better meal ideas.</p>
          </div>
        </div>
      </section>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-10 text-sm text-neutral-500">
          <div>© {new Date().getFullYear()} Fuel•Up</div>
          <div className="flex gap-4">
            <Link href="/login" className="hover:text-neutral-800">Log in</Link>
            <Link href="/signup" className="hover:text-neutral-800">Sign up</Link>
          </div>
        </div>
      </footer>
    </main>
  );
}

/* --- tiny presentational helpers --- */
function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border px-2 py-1 text-[11px] font-medium text-neutral-700">
      {children}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-white px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-neutral-500">{label}</div>
      <div className="text-sm font-medium">{value}</div>
    </div>
  );
}

function Step({ num, title, desc }: { num: string; title: string; desc: string }) {
  return (
    <div className="rounded-xl border bg-white p-5">
      <div className="mb-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-sm font-semibold text-white">
        {num}
      </div>
      <div className="text-lg font-semibold">{title}</div>
      <p className="mt-1 text-sm text-neutral-600">{desc}</p>
    </div>
  );
}

function Feature({ title, desc }: { title: string; desc: string }) {
  return (
    <Card className="border-none shadow-sm">
      <CardContent className="p-5">
        <div className="text-lg font-semibold">{title}</div>
        <p className="mt-1 text-sm text-neutral-600">{desc}</p>
      </CardContent>
    </Card>
  );
}
