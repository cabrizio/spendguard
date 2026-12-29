import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Users } from "lucide-react";
import { requireUser } from "@/lib/supabase/require-user";
import { SignOut } from "../../auth/forms";
import { invitationCookie, confirmationId } from "../cookie";
import { Accept } from "./accept";

export const metadata = { title: "Join a household" };

export default async function AcceptPage() {
  const { user } = await requireUser();
  const token = (await cookies()).get(invitationCookie)?.value;
  if (!token) redirect("/households");
  return (
    <main className="mx-auto grid min-h-svh max-w-md content-center p-4">
      <section className="overflow-hidden rounded-3xl border bg-white">
        <div
          className="h-28 bg-[url(/valley.svg)] bg-cover bg-center"
          aria-hidden
        />
        <div className="grid gap-4 p-5 sm:p-8">
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <Users />
            Join a household
          </h1>
          <p className="wrap-anywhere">
            Signed in as <strong>{user.email}</strong>
          </p>
          <p className="text-sm text-muted-foreground">
            Join only if you expected this invitation. The owner will see your
            email. Everyone in the household can see purchases you add.
          </p>
          <Accept confirmation={confirmationId(token, user.id)} />
          <div className="flex items-center justify-between gap-2 border-t pt-4 text-sm">
            Wrong account? <SignOut />
          </div>
        </div>
      </section>
    </main>
  );
}
