// src/components/app-shell.tsx
"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getUser, signOut } from "@/lib/auth";

type AppShellProps = {
  children: React.ReactNode;
};

type SessionUser = {
  email: string;
  name?: string;
  role?: "user" | "admin";
};

const NAV_ITEMS = [
  { label: "Home", href: "/" },
  { label: "Recipes", href: "/recipes" },
  { label: "Dashboard", href: "/dashboard" },
  { label: "Meal planner", href: "/plan" },
  { label: "Cooking meals", href: "/cook" },
];

export default function AppShell({ children }: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);

  const pathname = usePathname();
  const router = useRouter();

  // Load current user from localStorage (via auth.ts)
  useEffect(() => {
    const u = getUser();
    if (u) {
      setUser(u as SessionUser);
    } else {
      setUser(null);
    }
  }, []);

  const handleLogout = async () => {
    try {
      signOut();
    } catch {
      // ignore for now
    } finally {
      setUser(null);
      setMenuOpen(false);
      router.push("/");
    }
  };

  // Add Coach entry only when user is logged in
  const navItems = user
    ? [
        ...NAV_ITEMS,
        { label: "Coach", href: "/coach" },
      ]
    : NAV_ITEMS;

  return (
    <div className="relative min-h-screen">
      {/* Mini menu button + dropdown (top-left, on every page) */}
      <div className="fixed left-4 top-4 z-[9999] pointer-events-none">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9 rounded-full border-neutral-200 bg-white/90 shadow-sm backdrop-blur-sm pointer-events-auto"
          onClick={() => setMenuOpen((open) => !open)}
          aria-label={menuOpen ? "Close menu" : "Open menu"}
        >
          {menuOpen ? (
            <X className="h-4 w-4 text-neutral-700" />
          ) : (
            <Menu className="h-4 w-4 text-neutral-700" />
          )}
        </Button>

        {menuOpen && (
          <div className="mt-2 w-64 rounded-xl border border-neutral-200 bg-white/95 p-3 text-sm shadow-xl backdrop-blur-sm pointer-events-auto">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Navigate
            </div>

            <nav className="space-y-1">
              {navItems.map((item) => {
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    className={cn(
                      "flex items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors",
                      "hover:bg-emerald-50 hover:text-emerald-800",
                      active &&
                        "bg-emerald-100 text-emerald-900 font-medium"
                    )}
                  >
                    <span>{item.label}</span>
                    {active && (
                      <span className="text-[10px] uppercase tracking-wide text-emerald-700">
                        Active
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>

            <div className="mt-3 border-t border-neutral-200 pt-2 text-xs text-neutral-600">
              {user ? (
                <>
                  <div className="mb-1">
                    Logged in as{" "}
                    <span className="font-medium">
                      {user.name || user.email}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 border-neutral-300 px-3 text-xs"
                    onClick={handleLogout}
                  >
                    Log out
                  </Button>
                </>
              ) : (
                <div className="text-xs text-neutral-500">
                  Not logged in
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main page content */}
      <main className="min-h-screen">{children}</main>
    </div>
  );
}
