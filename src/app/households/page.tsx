import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import { isConfigured, supabaseConfig } from "@/lib/supabase/config";
import { SignOut } from "../auth/forms";

export default async function Households() {
  const jar = await cookies();
  if (!isConfigured()) redirect("/auth");
  const { url, key } = supabaseConfig();
  const client = createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: () => {
        /* Proxy owns refresh cookies. */
      },
    },
  });
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/auth");
  const { data, error } = await client
    .from("households")
    .select("id,name")
    .order("name");
  return (
    <main className="mx-auto grid max-w-2xl gap-6 p-5 sm:py-16">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Your households</h1>
          <p className="wrap-anywhere text-muted-foreground">{user.email}</p>
        </div>
        <SignOut />
      </header>
      <section className="rounded-3xl border bg-white p-6">
        {error ? (
          <p role="alert">
            Couldn’t load your households.{" "}
            <a className="underline" href="/households">
              Try again
            </a>
          </p>
        ) : data.length ? (
          <ul className="divide-y">
            {data.map((home) => (
              <li className="wrap-anywhere py-3 font-semibold" key={home.id}>
                {home.name}
              </li>
            ))}
          </ul>
        ) : (
          <>
            <h2 className="text-lg font-semibold">No households yet</h2>
            <p className="mt-2 text-muted-foreground">
              Your email is verified. Shared budgets will appear here when you
              join a household.
            </p>
          </>
        )}
      </section>
      <Link className="text-primary underline" href="/">
        Explore the demo
      </Link>
    </main>
  );
}
