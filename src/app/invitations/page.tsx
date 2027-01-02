import Link from "next/link";
import { notePageDenial } from "@/lib/security/page-denial";
import { ArrowLeft, Users, Mail } from "lucide-react";
import { isUuid } from "@/lib/budget";
import { readCurrency } from "@/lib/supabase/household-currency";
import { requireUser } from "@/lib/supabase/require-user";
import { SignOut } from "../auth/forms";
import { Invite, AccessAction, Activity, OfferOwnership } from "./controls";

export const metadata = { title: "Household access" };

function Notice({ retry }: { retry?: string }) {
  return (
    <main className="mx-auto max-w-xl p-6">
      <p role="alert" className="rounded-2xl border bg-white p-5">
        {retry
          ? "Couldn’t load household access. "
          : "Household access is unavailable. "}
        <a className="text-primary underline" href={retry ?? "/households"}>
          {retry ? "Try again" : "Back to your households"}
        </a>
      </p>
    </main>
  );
}

export default async function Invitations({
  searchParams,
}: {
  searchParams: Promise<{ household?: string | string[] }>;
}) {
  const { client, user } = await requireUser();
  const { household } = await searchParams;
  if (!isUuid(household)) return <Notice />;
  const retry = "/invitations?household=" + household;
  const { data: home, error } = await client
    .from("households")
    .select("name,time_zone,currency")
    .eq("id", household)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (error) return <Notice retry={retry} />;
  if (!home) {
    notePageDenial(client, "page.invitations");
    return <Notice />;
  }
  const currency = readCurrency(home.currency);
  if (!currency) return <Notice retry={retry} />;
  const { data: access, error: loadError } = await client.rpc(
    "household_access",
    { target: household },
  );
  if (loadError)
    return <Notice retry={loadError.code === "42501" ? undefined : retry} />;
  // 003 US4: newest 50 access events and any pending ownership offer.
  const { data: activity } = await client.rpc("household_activity", {
    target: household,
  });
  const log = (activity ?? { events: [], next: null, offer: null }) as {
    events: {
      id: number;
      kind: string;
      actor: string | null;
      subject: string | null;
      at: string;
    }[];
    next: number | null;
    offer: { email: string; expiresAt: string } | null;
  };
  const members = access
    .filter((item) => item.kind === "member")
    .map((item) => ({ id: item.entry_id, email: item.email }));
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-2">
        <Link
          href={"/households?household=" + household}
          prefetch={false}
          className="flex items-center gap-2 font-semibold text-primary"
        >
          <ArrowLeft size={18} />
          Households
        </Link>
        <SignOut />
      </header>
      <h1 className="wrap-anywhere text-2xl font-bold tracking-tight sm:text-3xl">
        {home.name}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">Household access</p>
      <section className="mt-5 rounded-3xl bg-[#d9efe4] p-5 sm:p-7">
        <h2 className="text-xl font-bold tracking-tight">
          Invite a household member
        </h2>
        <p className="mt-2 mb-4 text-sm">
          Members can view the budget and all purchases. They can add expenses
          and change their own entries.
        </p>
        <p className="mb-4 text-sm font-semibold">
          Invitees join a {currency} household.
        </p>
        <Invite household={household} key={household} />
      </section>
      {(["pending", "member"] as const).map((kind) => {
        const entries = access.filter((item) => item.kind === kind);
        const pending = kind === "pending";
        return (
          <section
            key={kind}
            className="mt-5 rounded-3xl border bg-white p-5 sm:p-7"
          >
            <h2 className="flex items-center gap-2 text-lg font-bold">
              {pending ? <Mail size={20} /> : <Users size={20} />}
              {pending ? "Pending invitations" : "Members"}
            </h2>
            {!entries.length && pending && (
              <p className="mt-3 text-sm text-muted-foreground">
                No pending invitations.
              </p>
            )}
            <ul className="mt-2 divide-y">
              {!pending && (
                <li className="flex flex-wrap items-center justify-between gap-2 py-3 last:pb-0">
                  <span className="wrap-anywhere text-sm font-medium">
                    {user.email}
                  </span>
                  <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold">
                    Owner · You
                  </span>
                </li>
              )}
              {entries.map((item) => (
                <li
                  key={item.entry_id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="wrap-anywhere text-sm font-medium">
                      {item.email}
                    </p>
                    {pending && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Expires{" "}
                        {new Date(item.expires_at).toLocaleString("en-US", {
                          timeZone: home.time_zone,
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                          timeZoneName: "short",
                        })}
                      </p>
                    )}
                  </div>
                  <AccessAction
                    action={pending ? "revoke" : "remove"}
                    email={item.email}
                    id={item.entry_id}
                    household={household}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section className="mt-5 rounded-3xl border bg-white p-5 sm:p-7">
        <h2 className="text-lg font-bold">Transfer ownership</h2>
        {members.length ? (
          <OfferOwnership
            household={household}
            members={members}
            pending={log.offer?.email ?? null}
          />
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            Invite a member first. Only a current member can become owner.
          </p>
        )}
      </section>
      <section
        aria-label="Access activity"
        className="mt-5 rounded-3xl border bg-white p-5 sm:p-7"
      >
        <h2 className="text-lg font-bold">Access activity</h2>
        {/* Remount on a new event so a refresh after a change shows it. */}
        <Activity
          key={log.events[0]?.id ?? "empty"}
          household={household}
          initial={{ events: log.events, next: log.next }}
          timeZone={home.time_zone}
        />
      </section>
    </main>
  );
}
