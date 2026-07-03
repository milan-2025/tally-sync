import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "./login-form";
import { TrendingUp, ShieldCheck, Smartphone } from "lucide-react";

export const metadata: Metadata = { title: "Sign in · Tally Sync" };

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      {/* Brand / value panel — hidden on small screens to keep login focused. */}
      <section className="relative hidden overflow-hidden bg-primary lg:flex lg:flex-col lg:justify-between p-12 text-primary-foreground">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              "radial-gradient(60rem 60rem at 20% 10%, white, transparent 55%)",
          }}
        />
        <div className="relative flex items-center gap-2 font-semibold text-lg">
          <div className="grid size-9 place-items-center rounded-lg bg-white/15">
            <TrendingUp className="size-5" />
          </div>
          Tally Sync
        </div>
        <div className="relative space-y-6">
          <h1 className="text-3xl font-semibold leading-tight max-w-sm">
            Your Tally books, on any device — even when the office PC is off.
          </h1>
          <ul className="space-y-3 text-primary-foreground/90">
            <li className="flex items-center gap-3">
              <ShieldCheck className="size-5 shrink-0" />
              Read-only &amp; secure — data syncs out, nothing writes back.
            </li>
            <li className="flex items-center gap-3">
              <Smartphone className="size-5 shrink-0" />
              Mobile-first dashboard you can add to your home screen.
            </li>
          </ul>
        </div>
        <p className="relative text-sm text-primary-foreground/70">
          © {new Date().getFullYear()} Tally Sync
        </p>
      </section>

      {/* Form panel */}
      <section className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2 font-semibold text-lg lg:hidden">
            <div className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
              <TrendingUp className="size-5" />
            </div>
            Tally Sync
          </div>
          <div className="mb-6">
            <h2 className="text-2xl font-semibold tracking-tight">Welcome back</h2>
            <p className="text-muted-foreground text-sm mt-1">
              Sign in to view your accounting dashboard.
            </p>
          </div>
          <LoginForm />
          <p className="mt-6 text-center text-sm text-muted-foreground">
            Don&apos;t have an account?{" "}
            <Link href="/signup" className="text-primary hover:underline">
              Create one
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
