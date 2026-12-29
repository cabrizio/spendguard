import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { isConfigured } from "@/lib/supabase/config";
import { SignInForm } from "./forms";

export const metadata = { title: "Sign in" };

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ retry?: string }>;
}) {
  const { retry } = await searchParams;
  return (
    <main className="grid min-h-svh place-items-center p-4">
      <section className="w-full max-w-md overflow-hidden rounded-3xl border bg-white shadow-sm">
        <div className="h-32 bg-[#d9efe4] bg-[url(/valley.svg)] bg-cover bg-center" />
        <div className="grid gap-5 p-6 sm:p-9">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <ShieldCheck className="text-primary" />
            SpendGuard
          </h1>
          {isConfigured() ? (
            <SignInForm retry={retry === "1"} />
          ) : (
            <p>
              Sign-in is unavailable in this demo environment. You can still
              explore the sample budget.
            </p>
          )}
          <Link
            className="text-center text-sm font-medium text-primary underline"
            href="/"
          >
            Explore the demo
          </Link>
        </div>
      </section>
    </main>
  );
}
