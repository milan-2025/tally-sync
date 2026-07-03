import type { Metadata } from "next";
import Link from "next/link";
import { TrendingUp } from "lucide-react";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Create account · Tally Sync" };

export default function SignupPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2 font-semibold text-lg">
          <div className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
            <TrendingUp className="size-5" />
          </div>
          Tally Sync
        </div>
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">
            Create your account
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Set up your organization to start syncing Tally data.
          </p>
        </div>
        <SignupForm />
        <p className="mt-6 text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link href="/login" className="text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
