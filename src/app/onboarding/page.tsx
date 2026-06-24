"use client";

export const dynamic = "force-dynamic";
import { Suspense,  useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getUser } from "@/lib/auth";
import { getUserItem, setUserItem } from "@/lib/store";
import { BF_OPTIONS, bfImgPath } from "@/lib/bodyfat";
import { Plus, Minus } from "lucide-react";

/** ---------- Static option lists ---------- */

const GYM_TYPES = ["weights", "crossfit", "zumba"] as const;
const CARDIO_TYPES = [
  "treadmill",
  "stairmaster",
  "crosstrainer",
  "outdoor_walk_run",
] as const;
const SPORT_TYPES = [
  "soccer",
  "table_tennis",
  "swimming",
  "paddle",
  "squash",
  "tennis",
] as const;

/** ---------- Schema ---------- */
const wellnessSchema = z.object({
  hunger: z.coerce.number().min(1).max(5),
  energy: z.coerce.number().min(1).max(5),
  stress: z.coerce.number().min(1).max(5),
  sleepHours: z.coerce.number().min(0).max(14),
});

const schema = z.object({
  // Step 1
  age: z.coerce.number().min(14).max(100),
  sex: z.enum(["male", "female"]),
  heightCm: z.coerce.number().min(100).max(250),
  weightKg: z.coerce.number().min(30).max(250),

  // Step 2 — activity + optional training groups with expanders
  activity: z.enum(["sedentary", "light", "moderate", "very", "extra"]),

  // Weights (optional via plus/minus)
  enableWeights: z.boolean().default(false),
  weightsSessionsPerWeek: z.coerce.number().min(0).max(14),
  weightsMinsPerSession: z.coerce.number().min(0).max(300),
  weightsTypes: z.array(z.enum(GYM_TYPES)).default([]),
  weightsIntensity: z.coerce.number().min(1).max(5).default(3),

  // Cardio (optional via plus/minus)
  enableCardio: z.boolean().default(false),
  cardioSessionsPerWeek: z.coerce.number().min(0).max(14),
  cardioMinsPerSession: z.coerce.number().min(0).max(300),
  cardioTypes: z.array(z.enum(CARDIO_TYPES)).default([]),
  cardioIntensity: z.coerce.number().min(1).max(5).default(3),

  // Sport (optional via plus/minus)
  enableSport: z.boolean().default(false),
  sport: z
    .union([z.enum(SPORT_TYPES), z.literal("none")])
    .default("none"), // legacy
  sports: z.array(z.enum(SPORT_TYPES)).default([]),
  sportHoursPerWeek: z
    .union([z.coerce.number().min(0).max(30), z.literal(NaN)])
    .transform((v) => (Number.isNaN(v) ? undefined : v))
    .optional(),
  sportIntensity: z.coerce.number().min(1).max(5).default(3),

  // Step 3 — body-fat % (optional) + goals with kg & weeks
  bodyFatPct: z
    .union([z.coerce.number().min(5).max(60), z.literal(NaN)])
    .transform((v) => (Number.isNaN(v) ? undefined : v))
    .optional(),

  goal: z.enum([
    "lose_fast",
    "lose_keep_muscle",
    "maintain",
    "recomp",
    "lean_gain",
    "gain",
  ]),
  goalChangeKg: z
    .union([z.coerce.number().min(0), z.literal(NaN)])
    .transform((v) => (Number.isNaN(v) ? undefined : v))
    .optional(),
  goalWeeks: z
    .union([z.coerce.number().min(1), z.literal(NaN)])
    .transform((v) => (Number.isNaN(v) ? undefined : v))
    .optional(),

  // Diet (keep, but allergies/favourites removed)
  diet: z.enum(["nonveg", "veg", "vegan"]),

  // Step 4 — meals, times, wellness
  mealsPerDay: z.coerce.number().min(2).max(6),
  mealTimes: z.array(z.string().regex(/^\d{2}:\d{2}$/)).min(2).max(6),
  wellness: wellnessSchema,
});

type FormData = z.infer<typeof schema>;

function defaultTimes(n: number): string[] {
  const presets = ["08:00", "13:00", "19:30", "22:00", "23:30", "00:00"];
  return presets.slice(0, n);
}

/** ---------- Page ---------- */
function OnboardingPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const editing = params.get("edit") === "1";
  const user = getUser();

  const [step, setStep] = useState(1);

  const {
    control,
    register,
    handleSubmit,
    setValue,
    watch,
    reset,
    formState: { errors },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      age: 25,
      sex: "male",
      heightCm: 175,
      weightKg: 70,
      activity: "moderate",

      // plus/minus groups collapsed by default
      enableWeights: false,
      weightsSessionsPerWeek: 3,
      weightsMinsPerSession: 60,
      weightsTypes: [],
      weightsIntensity: 3,

      enableCardio: false,
      cardioSessionsPerWeek: 2,
      cardioMinsPerSession: 30,
      cardioTypes: [],
      cardioIntensity: 3,

      enableSport: false,
      sport: "none",
      sports: [],
      sportHoursPerWeek: undefined,
      sportIntensity: 3,

      bodyFatPct: undefined,
      goal: "maintain",
      goalChangeKg: undefined,
      goalWeeks: undefined,
      diet: "nonveg",
      mealsPerDay: 3,
      mealTimes: defaultTimes(3),
      wellness: { hunger: 3, energy: 3, stress: 3, sleepHours: 7 },
    },
    mode: "onSubmit",
  });

  // Load existing (edit mode) if available
  useEffect(() => {
    const existing = getUserItem<FormData>("onboarding");
    if (existing) {
      reset(existing as any);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mealsPerDay = watch("mealsPerDay");
  const mealTimes = watch("mealTimes") || defaultTimes(mealsPerDay);
  const goal = watch("goal");
  const sex = watch("sex");
  const bodyFatPct = watch("bodyFatPct");

  const weightsTypes = watch("weightsTypes") || [];
  const cardioTypes = watch("cardioTypes") || [];
  const sports = watch("sports") || [];

  // keep mealTimes aligned to mealsPerDay
  useEffect(() => {
    if (mealTimes.length !== mealsPerDay) {
      setValue("mealTimes", defaultTimes(mealsPerDay), { shouldValidate: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mealsPerDay]);

  const next = () => setStep((s) => Math.min(4, s + 1));
  const back = () => setStep((s) => Math.max(1, s - 1));

  const onSubmit = (data: FormData) => {
    // Persist entire onboarding payload
    setUserItem("onboarding", data);

    const primarySport =
      data.enableSport && data.sports && data.sports.length > 0
        ? data.sports[0]
        : "none";

    const profile = {
      age: data.age,
      sex: data.sex,
      heightCm: data.heightCm,
      weightKg: data.weightKg,

      activity: data.activity,

      // Weights
      weightsSessionsPerWeek: data.enableWeights
        ? data.weightsSessionsPerWeek
        : 0,
      weightsMinsPerSession: data.enableWeights
        ? data.weightsMinsPerSession
        : 0,
      weightsTypes: data.enableWeights ? data.weightsTypes : [],
      weightsIntensity: data.enableWeights ? data.weightsIntensity : undefined,

      // Cardio
      cardioSessionsPerWeek: data.enableCardio
        ? data.cardioSessionsPerWeek
        : 0,
      cardioMinsPerSession: data.enableCardio
        ? data.cardioMinsPerSession
        : 0,
      cardioTypes: data.enableCardio ? data.cardioTypes : [],
      cardioIntensity: data.enableCardio ? data.cardioIntensity : undefined,

      // Sports
      sport:
        data.enableSport && primarySport !== "none"
          ? (primarySport as any)
          : undefined,
      sportHoursPerWeek:
        data.enableSport && primarySport !== "none"
          ? data.sportHoursPerWeek
          : undefined,
      sports: data.enableSport ? data.sports : [],
      sportIntensity: data.enableSport ? data.sportIntensity : undefined,

      bodyFatPct: data.bodyFatPct,

      goal: data.goal,
      goalChangeKg: data.goalChangeKg,
      goalWeeks: data.goalWeeks,
      mealsPerDay: data.mealsPerDay,
      wellness: data.wellness,
      diet: data.diet,
    };

    setUserItem("profile", profile);
    setUserItem("diet", { diet: data.diet });
    setUserItem("mealTimes", data.mealTimes);

    alert(
      editing
        ? "Updated! Returning to your Dashboard."
        : "Saved! Taking you to your Dashboard."
    );
    router.push("/dashboard");
  };

  const onError = (errs: any) => {
    alert("Please check these fields:\n" + JSON.stringify(errs, null, 2));
    console.log("Form errors:", errs);
  };

  return (
    <div className="mx-auto max-w-2xl">
      <Card className="border-none shadow-sm">
        <CardContent className="p-6">
          <h1 className="mb-2 text-2xl font-semibold">
            {editing ? "Edit your information" : "Tell us about you"}
          </h1>
          <p className="mb-2 text-sm text-neutral-600">
            {user ? `Signed in as ${user.email}` : "You are not signed in."}
          </p>

          {/* High-level instructions */}
          <div className="mb-5 rounded-md border bg-neutral-50 p-3 text-xs text-neutral-700">
            <p className="mb-1">
              This onboarding has <b>4 main steps</b>:
            </p>
            <ol className="ml-4 list-decimal space-y-0.5">
              <li>Basics (age, sex, height, weight)</li>
              <li>Daily activity + training (gym, cardio, sports)</li>
              <li>Body-fat estimate and goal</li>
              <li>Meals, timings, diet and wellness</li>
            </ol>
            <p className="mt-2">
              Gym / cardio / sports expanders are part of Step 2, not extra
              steps. Be as accurate as you can: most people{" "}
              <b>overestimate how active they are</b>, which leads to calories
              being set too high.
            </p>
          </div>

          <form className="space-y-6">
            {/* STEP 1 — Basics */}
            {step === 1 && (
              <div className="grid gap-4">
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Age" error={errors.age?.message}>
                    <Input
                      type="number"
                      {...register("age", { valueAsNumber: true })}
                    />
                  </Field>
                  <Field label="Sex" error={errors.sex?.message}>
                    <Controller
                      control={control}
                      name="sex"
                      render={({ field }) => (
                        <Select
                          value={field.value}
                          onValueChange={field.onChange}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="male">Male</SelectItem>
                            <SelectItem value="female">Female</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Height (cm)" error={errors.heightCm?.message}>
                    <Input
                      type="number"
                      {...register("heightCm", { valueAsNumber: true })}
                    />
                  </Field>
                  <Field label="Weight (kg)" error={errors.weightKg?.message}>
                    <Input
                      type="number"
                      {...register("weightKg", { valueAsNumber: true })}
                    />
                  </Field>
                </div>
              </div>
            )}

            {/* STEP 2 — Activity & Training */}
            {step === 2 && (
              <div className="grid gap-6">
                <Field
                  label="Activity Level (daily lifestyle)"
                  error={errors.activity?.message}
                >
                  <Controller
                    control={control}
                    name="activity"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="sedentary">
                            Sedentary — desk job, little walking (&lt;3000
                            steps/day)
                          </SelectItem>
                          <SelectItem value="light">
                            Light — some walking/chores (3000–6000 steps/day)
                          </SelectItem>
                          <SelectItem value="moderate">
                            Moderate — on feet often, regular walking
                            (6000–9000 steps/day)
                          </SelectItem>
                          <SelectItem value="very">
                            Very Active — manual work, lots of walking (&gt;9000
                            steps/day)
                          </SelectItem>
                          <SelectItem value="extra">
                            Extra Active — physically demanding job + training
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                </Field>

                {/* Weights group */}
                <div className="rounded-lg border">
                  <header className="flex items-center justify-between px-4 py-3">
                    <div className="font-medium">Gym / Weight training</div>
                    <button
                      type="button"
                      aria-label="toggle weights"
                      onClick={() =>
                        setValue("enableWeights", !watch("enableWeights"))
                      }
                      className="rounded-md border bg-white p-1 hover:bg-neutral-50"
                    >
                      {watch("enableWeights") ? (
                        <Minus size={16} />
                      ) : (
                        <Plus size={16} />
                      )}
                    </button>
                  </header>
                  {watch("enableWeights") ? (
                    <div className="grid gap-4 border-t p-4">
                      <div className="grid grid-cols-2 gap-4">
                        <Field
                          label="Sessions per week"
                          error={errors.weightsSessionsPerWeek?.message}
                        >
                          <Input
                            type="number"
                            {...register("weightsSessionsPerWeek", {
                              valueAsNumber: true,
                            })}
                          />
                        </Field>
                        <Field
                          label="Minutes per session"
                          error={errors.weightsMinsPerSession?.message}
                        >
                          <Input
                            type="number"
                            {...register("weightsMinsPerSession", {
                              valueAsNumber: true,
                            })}
                          />
                        </Field>
                      </div>

                      <div className="grid gap-3">
                        <Label className="text-sm">
                          What kind of gym training do you usually do?
                        </Label>
                        <div className="grid gap-2 sm:grid-cols-3">
                          {GYM_TYPES.map((t) => (
                            <label
                              key={t}
                              className="flex items-center gap-2 text-xs"
                            >
                              <Checkbox
                                checked={weightsTypes.includes(t)}
                                onCheckedChange={(checked) => {
                                  const current = weightsTypes;
                                  const next = checked
                                    ? Array.from(new Set([...current, t]))
                                    : current.filter((x: string) => x !== t);
                                  setValue("weightsTypes", next, {
                                    shouldValidate: true,
                                  });
                                }}
                              />
                              <span className="capitalize">
                                {t === "weights"
                                  ? "Weight training"
                                  : t === "crossfit"
                                  ? "CrossFit / HIIT circuits"
                                  : "Zumba / dance class"}
                              </span>
                            </label>
                          ))}
                        </div>

                        <Field label="Average gym intensity (1–5)">
                          <Input
                            type="number"
                            min={1}
                            max={5}
                            step={1}
                            {...register("weightsIntensity", {
                              valueAsNumber: true,
                            })}
                            className="w-24"
                          />
                          <p className="mt-1 text-[11px] text-neutral-500">
                            If you picked more than one option, rate{" "}
                            <b>how hard an average gym session feels</b>: 1 =
                            very easy / lots of rest, 3 = normal working sets, 5
                            = very hard, CrossFit-style or minimal rest.
                          </p>
                        </Field>
                      </div>
                    </div>
                  ) : (
                    <div className="border-t px-4 py-3 text-sm text-neutral-500">
                      Not added
                    </div>
                  )}
                </div>

                {/* Cardio group */}
                <div className="rounded-lg border">
                  <header className="flex items-center justify-between px-4 py-3">
                    <div className="font-medium">Cardio</div>
                    <button
                      type="button"
                      aria-label="toggle cardio"
                      onClick={() =>
                        setValue("enableCardio", !watch("enableCardio"))
                      }
                      className="rounded-md border bg-white p-1 hover:bg-neutral-50"
                    >
                      {watch("enableCardio") ? (
                        <Minus size={16} />
                      ) : (
                        <Plus size={16} />
                      )}
                    </button>
                  </header>
                  {watch("enableCardio") ? (
                    <div className="grid gap-4 border-t p-4">
                      <div className="grid grid-cols-2 gap-4">
                        <Field
                          label="Sessions per week"
                          error={errors.cardioSessionsPerWeek?.message}
                        >
                          <Input
                            type="number"
                            {...register("cardioSessionsPerWeek", {
                              valueAsNumber: true,
                            })}
                          />
                        </Field>
                        <Field
                          label="Minutes per session"
                          error={errors.cardioMinsPerSession?.message}
                        >
                          <Input
                            type="number"
                            {...register("cardioMinsPerSession", {
                              valueAsNumber: true,
                            })}
                          />
                        </Field>
                      </div>

                      <div className="grid gap-3">
                        <Label className="text-sm">
                          What kind of cardio do you usually do?
                        </Label>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {CARDIO_TYPES.map((t) => (
                            <label
                              key={t}
                              className="flex items-center gap-2 text-xs"
                            >
                              <Checkbox
                                checked={cardioTypes.includes(t)}
                                onCheckedChange={(checked) => {
                                  const current = cardioTypes;
                                  const next = checked
                                    ? Array.from(new Set([...current, t]))
                                    : current.filter((x: string) => x !== t);
                                  setValue("cardioTypes", next, {
                                    shouldValidate: true,
                                  });
                                }}
                              />
                              <span>
                                {t === "treadmill"
                                  ? "Treadmill"
                                  : t === "stairmaster"
                                  ? "Stairmaster / stepmill"
                                  : t === "crosstrainer"
                                  ? "Cross-trainer / elliptical"
                                  : "Outdoor walk / jog / run"}
                              </span>
                            </label>
                          ))}
                        </div>

                        <Field label="Average cardio intensity (1–5)">
                          <Input
                            type="number"
                            min={1}
                            max={5}
                            step={1}
                            {...register("cardioIntensity", {
                              valueAsNumber: true,
                            })}
                            className="w-24"
                          />
                          <p className="mt-1 text-[11px] text-neutral-500">
                            If you chose <b>Outdoor walk / jog / run</b>: 1 =
                            easy walk where you can sing, 3 = brisk walk or easy
                            jog where you can talk in sentences, 5 = hard run or
                            intervals where speaking full sentences is
                            difficult. If you picked multiple cardio modes, rate
                            the <b>average difficulty</b> of a typical session.
                          </p>
                        </Field>
                      </div>
                    </div>
                  ) : (
                    <div className="border-t px-4 py-3 text-sm text-neutral-500">
                      Not added
                    </div>
                  )}
                </div>

                {/* Sport group */}
                <div className="rounded-lg border">
                  <header className="flex items-center justify-between px-4 py-3">
                    <div className="font-medium">Sports</div>
                    <button
                      type="button"
                      aria-label="toggle sport"
                      onClick={() =>
                        setValue("enableSport", !watch("enableSport"))
                      }
                      className="rounded-md border bg-white p-1 hover:bg-neutral-50"
                    >
                      {watch("enableSport") ? (
                        <Minus size={16} />
                      ) : (
                        <Plus size={16} />
                      )}
                    </button>
                  </header>
                  {watch("enableSport") ? (
                    <div className="grid gap-4 border-t p-4">
                      <div className="grid gap-3">
                        <Label className="text-sm">
                          Which sports do you regularly play?
                        </Label>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {SPORT_TYPES.map((t) => (
                            <label
                              key={t}
                              className="flex items-center gap-2 text-xs"
                            >
                              <Checkbox
                                checked={sports.includes(t)}
                                onCheckedChange={(checked) => {
                                  const current = sports;
                                  const next = checked
                                    ? Array.from(new Set([...current, t]))
                                    : current.filter((x: string) => x !== t);
                                  setValue("sports", next, {
                                    shouldValidate: true,
                                  });
                                }}
                              />
                              <span>
                                {t === "soccer"
                                  ? "Football / Soccer"
                                  : t === "table_tennis"
                                  ? "Table tennis"
                                  : t === "swimming"
                                  ? "Swimming"
                                  : t === "paddle"
                                  ? "Paddle / Padel"
                                  : t === "squash"
                                  ? "Squash"
                                  : "Tennis"}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <Field label="Total hours of sport per week">
                          <Input
                            type="number"
                            step="0.5"
                            placeholder="e.g., 3"
                            value={watch("sportHoursPerWeek") ?? ""}
                            onChange={(e) => {
                              const v = e.target.value;
                              setValue(
                                "sportHoursPerWeek",
                                v === "" ? (undefined as any) : Number(v),
                                { shouldValidate: true }
                              );
                            }}
                          />
                        </Field>

                        <Field label="Average sport intensity (1–5)">
                          <Input
                            type="number"
                            min={1}
                            max={5}
                            step={1}
                            {...register("sportIntensity", {
                              valueAsNumber: true,
                            })}
                            className="w-24"
                          />
                          <p className="mt-1 text-[11px] text-neutral-500">
                            1 = very casual play (e.g., knockabout with lots of
                            breaks), 3 = normal match where you are a bit out of
                            breath, 5 = very competitive or tournament-level
                            effort. If you play multiple sports, rate the{" "}
                            <b>overall average</b>.
                          </p>
                        </Field>
                      </div>

                      <p className="text-xs text-neutral-600">
                        We convert your sports into calories using
                        sport-specific MET values (e.g. football and squash burn
                        more per minute than table tennis) and average it across
                        the week.
                      </p>
                    </div>
                  ) : (
                    <div className="border-t px-4 py-3 text-sm text-neutral-500">
                      Not added
                    </div>
                  )}
                </div>

                {/* How we turn activity into calories */}
                <div className="rounded-md border bg-neutral-50 p-3 text-xs text-neutral-700">
                  <div className="mb-1 font-medium">
                    How we turn this into calories
                  </div>
                  <p>
                    For each activity type, we use standard{" "}
                    <b>MET (metabolic equivalent)</b> ranges from the{" "}
                    <i>Compendium of Physical Activities</i> and guidelines from
                    the American College of Sports Medicine. We:
                  </p>
                  <ul className="mt-1 list-disc pl-4">
                    <li>
                      Map your intensity 1–5 onto a MET range for that movement
                      (e.g., easy walk vs hard run).
                    </li>
                    <li>
                      Estimate calories per session as{" "}
                      <code>MET × bodyweight (kg) × hours</code>.
                    </li>
                    <li>
                      Multiply by sessions per week or sport hours and divide by
                      7 to get an <b>average daily exercise calories</b> on top
                      of your lifestyle activity.
                    </li>
                  </ul>
                  <p className="mt-1">
                    It is still an estimate, but it is grounded in published MET
                    tables rather than random guesses.
                  </p>
                </div>
              </div>
            )}

            {/* STEP 3 — Body-fat + Goal + Diet */}
            {step === 3 && (
              <div className="grid gap-6">
                <div className="grid gap-3 rounded-lg border p-4">
                  <div className="flex items-start justify-between gap-4">
                    <h3 className="text-lg font-semibold">
                      Body-fat estimate (optional)
                    </h3>
                    <div className="rounded-md border bg-neutral-50 p-2 text-xs text-neutral-700">
                      ACSM guide for healthy ranges:
                      <br />
                      Men: <b>10–22%</b> · Women: <b>20–32%</b>
                      <br />
                      Treat as a guide, not a rule; ±~2% is normal.
                    </div>
                  </div>

                  <p className="text-xs text-neutral-600">
                    You can either tap an image that looks closest to your
                    current shape, or type a number if you have a DEXA / InBody
                    / caliper estimate.
                  </p>

                  {/* Manual input */}
                  <div className="grid max-w-xs grid-cols-[auto,1fr] items-center gap-2 rounded-md bg-neutral-50 p-2 text-xs">
                    <span className="whitespace-nowrap text-neutral-700">
                      Manual body-fat (%)
                    </span>
                    <Input
                      type="number"
                      step="0.5"
                      min={5}
                      max={60}
                      placeholder="e.g., 14.5"
                      value={bodyFatPct ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (!v) {
                          setValue("bodyFatPct", undefined as any, {
                            shouldValidate: true,
                          });
                        } else {
                          setValue("bodyFatPct", Number(v) as any, {
                            shouldValidate: true,
                          });
                        }
                      }}
                      className="h-8"
                    />
                  </div>

                  {/* Grid of images */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {BF_OPTIONS.map((pct) => {
                      const selected = bodyFatPct === pct;
                      return (
                        <button
                          key={pct}
                          type="button"
                          onClick={() =>
                            setValue("bodyFatPct", pct as any, {
                              shouldValidate: true,
                            })
                          }
                          className={`group overflow-hidden rounded-lg border text-left transition ${
                            selected
                              ? "border-emerald-600 ring-1 ring-emerald-600"
                              : "hover:bg-neutral-50"
                          }`}
                        >
                          <img
                            src={bfImgPath(sex, pct)}
                            alt={`${sex} ~${pct}% example`}
                            className="h-36 w-full bg-white object-cover"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display =
                                "none";
                            }}
                          />
                          <div
                            className={`flex items-center justify-between px-3 py-2 text-sm ${
                              selected ? "bg-emerald-50" : "bg-white"
                            }`}
                          >
                            <span className="font-medium">{pct}%</span>
                            {selected ? (
                              <span className="text-emerald-700">
                                Selected
                              </span>
                            ) : (
                              <span className="text-neutral-500">Choose</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Not sure / clear */}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      className="text-xs text-neutral-600 underline"
                      onClick={() =>
                        setValue("bodyFatPct", undefined as any, {
                          shouldValidate: true,
                        })
                      }
                    >
                      I’m not sure / skip
                    </button>
                    {bodyFatPct != null && (
                      <span className="text-xs text-neutral-700">
                        Selected / entered: ~{bodyFatPct}%
                      </span>
                    )}
                  </div>
                </div>

                {/* Goal + Diet */}
                <div className="grid gap-4">
                  <Field label="Goal" error={errors.goal?.message}>
                    <Controller
                      control={control}
                      name="goal"
                      render={({ field }) => (
                        <Select
                          value={field.value}
                          onValueChange={field.onChange}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select your goal" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="lose_fast">
                              Lose weight fast (not recommended)
                            </SelectItem>
                            <SelectItem value="lose_keep_muscle">
                              Lose weight while maintaining lean muscle
                              (recommended)
                            </SelectItem>
                            <SelectItem value="maintain">
                              Maintain weight
                            </SelectItem>
                            <SelectItem value="recomp">
                              Maintain weight (body recomposition)
                            </SelectItem>
                            <SelectItem value="lean_gain">
                              Lean gaining (gain muscle, minimal fat)
                            </SelectItem>
                            <SelectItem value="gain">Gain weight</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </Field>

                  {(goal === "lose_fast" ||
                    goal === "lose_keep_muscle" ||
                    goal === "gain" ||
                    goal === "lean_gain") && (
                    <div className="grid grid-cols-2 gap-4">
                      <Field
                        label={
                          goal.startsWith("lose")
                            ? "How many kg do you want to lose?"
                            : "How many kg do you want to gain?"
                        }
                        error={errors.goalChangeKg?.message as any}
                      >
                        <Input
                          type="number"
                          step="0.1"
                          placeholder="e.g., 5"
                          {...register("goalChangeKg", {
                            valueAsNumber: true,
                          })}
                        />
                      </Field>
                      <Field
                        label="In how many weeks?"
                        error={errors.goalWeeks?.message as any}
                      >
                        <Input
                          type="number"
                          placeholder="e.g., 8"
                          {...register("goalWeeks", {
                            valueAsNumber: true,
                          })}
                        />
                      </Field>
                    </div>
                  )}

                  <Field label="Diet type" error={errors.diet?.message}>
                    <Controller
                      control={control}
                      name="diet"
                      render={({ field }) => (
                        <Select
                          value={field.value}
                          onValueChange={field.onChange}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="nonveg">Non-veg</SelectItem>
                            <SelectItem value="veg">Veg</SelectItem>
                            <SelectItem value="vegan">Vegan</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </Field>

                  <p className="text-xs text-neutral-600">
                    We’ll compute your daily deficit/surplus from your target (1
                    kg ≈ 7700 kcal) and keep it within safe bounds.
                  </p>
                </div>
              </div>
            )}

            {/* STEP 4 — Meals + times + wellness */}
            {step === 4 && (
              <div className="grid gap-6">
                <Field
                  label="Meals per day"
                  error={errors.mealsPerDay?.message}
                >
                  <Input
                    type="number"
                    {...register("mealsPerDay", { valueAsNumber: true })}
                  />
                </Field>

                <div className="grid gap-2">
                  <Label>Meal timings</Label>
                  <div className="grid gap-2">
                    {mealTimes.map((t: string, i: number) => (
                      <div className="flex items-center gap-2" key={i}>
                        <span className="w-24 text-sm text-neutral-600">
                          Meal {i + 1}
                        </span>
                        <Input
                          type="time"
                          value={t}
                          onChange={(e) => {
                            const next = [...mealTimes];
                            next[i] = e.target.value;
                            setValue("mealTimes", next, {
                              shouldValidate: true,
                            });
                          }}
                          className="w-40"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid gap-2">
                  <Label>How are you feeling lately?</Label>
                  <div className="grid grid-cols-2 gap-4">
                    <Field
                      label="Hunger (1=never, 5=always)"
                      error={(errors.wellness as any)?.hunger?.message}
                    >
                      <Input
                        type="number"
                        {...register("wellness.hunger", {
                          valueAsNumber: true,
                        })}
                      />
                    </Field>
                    <Field
                      label="Energy (1=very low, 5=very high)"
                      error={(errors.wellness as any)?.energy?.message}
                    >
                      <Input
                        type="number"
                        {...register("wellness.energy", {
                          valueAsNumber: true,
                        })}
                      />
                    </Field>
                    <Field
                      label="Stress (1=low, 5=high)"
                      error={(errors.wellness as any)?.stress?.message}
                    >
                      <Input
                        type="number"
                        {...register("wellness.stress", {
                          valueAsNumber: true,
                        })}
                      />
                    </Field>
                    <Field
                      label="Sleep (hours/night)"
                      error={(errors.wellness as any)?.sleepHours?.message}
                    >
                      <Input
                        type="number"
                        {...register("wellness.sleepHours", {
                          valueAsNumber: true,
                        })}
                      />
                    </Field>
                  </div>
                  <p className="text-xs text-neutral-600">
                    We’ll slightly adjust calories based on these signals and
                    explain why.
                  </p>
                </div>
              </div>
            )}

            {/* Errors */}
            {Object.keys(errors).length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
                Please fix these fields:
                <ul className="list-disc pl-5">
                  {Object.entries(errors).map(([key, err]) => (
                    <li key={key}>
                      {key}: {(err as any)?.message ?? "Invalid value"}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Nav */}
            <div className="flex items-center justify-between">
              <Button
                type="button"
                variant="secondary"
                onClick={back}
                disabled={step === 1}
              >
                Back
              </Button>
              {step < 4 ? (
                <Button type="button" onClick={next}>
                  Next
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={handleSubmit(onSubmit, onError)}
                >
                  Save & Continue
                </Button>
              )}
            </div>

            <div className="text-center text-xs text-neutral-500">
              Step {step} of 4 ·{" "}
              <Link className="underline" href="/">
                Cancel
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label>{label}</Label>
      {children}
      {error && <div className="text-xs text-red-600">{error}</div>}
    </div>
  );
}

/** Simple local Checkbox so we do not depend on shadcn's checkbox component */
function Checkbox({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      className="h-4 w-4 rounded border border-neutral-300"
      checked={checked}
      onChange={(e) => onCheckedChange(e.target.checked)}
    />
  );
}
export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-3xl p-6 text-sm text-neutral-600">
          Loading onboarding…
        </div>
      }
    >
      <OnboardingPageInner />
    </Suspense>
  );
}
