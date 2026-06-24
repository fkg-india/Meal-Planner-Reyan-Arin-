// src/app/coach/page.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { getUserItem } from "@/lib/store";
import { computeTargets, type Profile } from "@/lib/nutrition";
import type { Dist } from "@/lib/distribution";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
};

type CoachContext = {
  targets?: {
    kcal: number;
    proteinG: number;
    carbG: number;
    fatG: number;
  };
  goal?: Profile["goal"];
  activityLevel?: Profile["activityLevel"];
  mealsPerDay?: number;
  dist?: Dist | null;
};

export default function CoachPage() {
  const user = getUser();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [coachContext, setCoachContext] = useState<CoachContext | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages]);

  useEffect(() => {
    const currentUser = getUser();

    if (!currentUser) {
      setAuthError("You need to be logged in to use the Fuel•Up Coach.");
      setLoadingProfile(false);
      return;
    }

    try {
      const p = getUserItem<Profile>("profile");
      if (!p) {
        setAuthError(
          "We could not find your profile. Please complete onboarding first."
        );
        setLoadingProfile(false);
        return;
      }

      setProfile(p);

      const maybeDist = getUserItem<Dist>("dist") ?? null;

      const targets = computeTargets(p);
      setCoachContext({
        targets: {
          kcal: targets.goalKcal,
          proteinG: targets.proteinG,
          carbG: targets.carbG,
          fatG: targets.fatG,
        },
        goal: p.goal,
        activityLevel: p.activityLevel,
        mealsPerDay: p.mealsPerDay,
        dist: maybeDist,
      });

      setMessages((current) => {
        if (current.length > 0) return current;
        const name =
          p.name?.trim() ||
          currentUser.email?.split("@")[0] ||
          "there";
        return [
          {
            id: "welcome",
            role: "assistant",
            content:
              `Hey ${name}! I am your Fuel•Up Coach.\n\n` +
              `Based on your profile, your current daily targets are roughly ` +
              `${targets.goalKcal} kcal, ${targets.proteinG} g protein, ` +
              `${targets.carbG} g carbs, and ${targets.fatG} g fat.\n\n` +
              `You can ask me things like:\n` +
              `• “Can you give me a simple high-protein breakfast within my macros?”\n` +
              `• “How should I split my calories across meals?”\n` +
              `• “Is this bowl I ate today roughly on track?”\n` +
              `• “How do I adjust my macros on rest days?”`,
          },
        ];
      });

      setLoadingProfile(false);
    } catch {
      setAuthError(
        "Something went wrong while reading your saved profile. Try redoing onboarding."
      );
      setLoadingProfile(false);
    }
  }, []);

  const isDisabled = sending || !profile || !!authError;

  const handleSend = async () => {
    if (!input.trim() || !profile || sending) return;
    setSendError(null);

    const userMsg: ChatMessage = {
      id: `m-${Date.now()}`,
      role: "user",
      content: input.trim(),
    };

    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput("");

    setSending(true);
    try {
      const res = await fetch("/api/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: newMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          userProfile: profile,
          coachContext,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Coach API failed.");
      }


      if (data.pickedRecipeId || data.baseRecipeTitle) {

        console.log("Coach used recipe:", {
          pickedRecipeId: data.pickedRecipeId,
          baseRecipeTitle: data.baseRecipeTitle,
          verification: data.verification,
        });
      }

      let replyText = String(data.reply || "").trim();

      if (data.baseRecipeTitle) {
        replyText += `\n\n(Based on: ${data.baseRecipeTitle})`;
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: replyText,
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (e: any) {
      setSendError(
        e?.message || "Something went wrong talking to the coach."
      );
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const quickPrompts = useMemo(
    () => [
      "Give me a sample day of eating that fits my macros.",
      "How should I change my calories if my weight is stuck?",
      "Suggest 3 high-protein Indian dinners within my targets.",
      "How do I balance gym training and recovery with my current goal?",
    ],
    []
  );

  if (loadingProfile) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card className="border-none shadow-sm">
          <CardContent className="p-6">
            <h1 className="mb-2 text-2xl font-semibold">Fuel•Up Coach</h1>
            <p className="text-sm text-neutral-600">Loading your profile…</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card className="border-none shadow-sm">
          <CardContent className="p-6 space-y-3">
            <h1 className="text-2xl font-semibold">Fuel•Up Coach</h1>
            <p className="text-sm text-neutral-700">{authError}</p>
            <div className="flex gap-2">
              <a href="/login">
                <Button>Log in</Button>
              </a>
              <a href="/onboarding">
                <Button variant="secondary">Go to onboarding</Button>
              </a>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Card className="border-none shadow-sm">
        <CardContent className="flex items-center justify-between p-6">
          <div>
            <h1 className="text-2xl font-semibold">Fuel•Up Coach</h1>
            <p className="text-sm text-neutral-600">
              Chat with a coach that knows your goals, macros, and routine.
            </p>
            {coachContext?.targets && (
              <p className="mt-2 text-xs text-neutral-500">
                Current daily targets:{" "}
                <b>{coachContext.targets.kcal} kcal</b> ·{" "}
                <b>{coachContext.targets.proteinG} g</b> protein ·{" "}
                <b>{coachContext.targets.carbG} g</b> carbs ·{" "}
                <b>{coachContext.targets.fatG} g</b> fat
              </p>
            )}
          </div>
          <div className="hidden text-xs text-neutral-500 md:block">
            {user?.email && <>Signed in as {user.email}</>}
          </div>
        </CardContent>
      </Card>

      {/* Chat card */}
      <Card className="border-none shadow-sm">
        <CardContent className="flex h-[min(70vh,620px)] flex-col p-0">
          {/* Messages */}
          <div className="flex-1 space-y-3 overflow-y-auto p-4 pr-3">
            {messages.map((m) => (
              <ChatBubble key={m.id} role={m.role} content={m.content} />
            ))}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick prompts */}
          <div className="border-t border-neutral-100 bg-neutral-50 px-4 py-2">
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
              Try asking
            </div>
            <div className="flex flex-wrap gap-2">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setInput(p)}
                  className="rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs text-neutral-700 shadow-sm hover:bg-neutral-100"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Input */}
          <div className="border-t bg-white px-4 py-3">
            <div className="flex flex-col gap-2">
              <textarea
                className="min-h-[70px] w-full resize-none rounded-md border border-neutral-200 bg-neutral-50 p-2 text-sm outline-none focus:border-neutral-400 focus:bg-white"
                placeholder="Ask anything about your macros, meals, training, or recovery. Press Enter to send, Shift+Enter for a new line."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isDisabled}
              />
              <div className="flex items-center justify-between gap-2">
                {sendError ? (
                  <p className="max-w-md text-xs text-red-600">
                    {sendError}
                  </p>
                ) : (
                  <p className="text-xs text-neutral-500">
                    The coach uses your saved profile and targets. For medical
                    issues, always talk to a doctor.
                  </p>
                )}
                <Button
                  onClick={handleSend}
                  disabled={isDisabled || !input.trim()}
                >
                  {sending ? "Thinking…" : "Send"}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ChatBubble({
  role,
  content,
}: {
  role: ChatRole;
  content: string;
}) {
  const isUser = role === "user";
  return (
    <div
      className={[
        "flex w-full",
        isUser ? "justify-end" : "justify-start",
      ].join(" ")}
    >
      <div
        className={[
          "max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-sm",
          isUser
            ? "bg-neutral-900 text-white rounded-br-sm"
            : "bg-neutral-100 text-neutral-900 rounded-bl-sm",
        ].join(" ")}
      >
        <div className="whitespace-pre-wrap">{content}</div>
      </div>
    </div>
  );
}
