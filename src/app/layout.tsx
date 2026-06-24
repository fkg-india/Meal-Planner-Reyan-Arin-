// src/app/layout.tsx
import type { Metadata } from "next";
import "./globals.css";
import AppShell from "@/components/app-shell";

export const metadata: Metadata = {
  title: "Fuel•Up",
  description:
    "Eat smart for your goals — calories, macros, and meals tailored to you.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      {/* bg on body, min-h on AppShell/main so overlays work nicely */}
      <body className="bg-white">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
