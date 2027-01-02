"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Constants } from "@/lib/supabase/database.types";
import type { Currency } from "@/lib/money";
import { createHousehold } from "./actions";

const names: Record<Currency, string> = {
  USD: "US dollar (USD)",
  EUR: "Euro (EUR)",
};

export function CreateForm({
  id,
  zones,
  cancel,
}: {
  id: string;
  zones: string[];
  cancel?: string;
}) {
  const [message, submit, pending] = useActionState(createHousehold, "");
  const [name, setName] = useState("");
  const [zone, setZone] = useState("UTC");
  const [currency, setCurrency] = useState<Currency>("USD");
  // Keep the submission ID stable across retries of this form.
  const [submissionId] = useState(id);
  return (
    <form className="grid gap-5" action={submit}>
      <input type="hidden" name="id" value={submissionId} />
      <label className="font-medium">
        Household name
        <input
          required
          name="name"
          autoComplete="off"
          maxLength={80}
          placeholder="e.g. Maple"
          value={name}
          onChange={(event) => setName(event.target.value)}
          readOnly={pending}
        />
      </label>
      <div>
        <label className="font-medium">
          Time zone
          <select
            required
            name="zone"
            value={zone}
            onChange={(event) => setZone(event.target.value)}
            disabled={pending}
            className="min-w-0 max-w-full"
            aria-describedby="zone-hint"
          >
            {zones.map((value) => (
              <option key={value} value={value}>
                {value.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <p id="zone-hint" className="mt-2 text-sm text-muted-foreground">
          This determines when each budget month begins.
        </p>
      </div>
      <fieldset aria-describedby="currency-hint">
        <legend className="font-medium">Currency</legend>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
          {Constants.public.Enums.household_currency.map((value) => (
            <label
              key={value}
              className="flex min-h-11 items-center gap-2 font-normal"
            >
              <input
                type="radio"
                name="currency"
                value={value}
                required
                checked={currency === value}
                onChange={() => setCurrency(value)}
                disabled={pending}
                className="m-0 size-5 accent-primary"
              />
              {names[value]}
            </label>
          ))}
        </div>
        <p id="currency-hint" className="mt-2 text-sm text-muted-foreground">
          All members use this currency for every amount. It can’t be changed
          later.
        </p>
      </fieldset>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      <Button disabled={pending} className="h-11 rounded-xl">
        {pending ? "Creating…" : "Create household"}
        <ArrowRight />
      </Button>
      {cancel && (
        <Link
          href={cancel}
          className="text-center text-sm font-medium text-primary underline"
        >
          Cancel
        </Link>
      )}
    </form>
  );
}
