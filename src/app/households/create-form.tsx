"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createHousehold } from "./actions";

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
