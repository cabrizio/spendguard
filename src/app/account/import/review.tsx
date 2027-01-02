"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FileText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/components/household-currency";
import { useAccountSnapshot } from "@/components/use-account-snapshot";
import { readPdf, ReviewError } from "@/lib/cash-flow/pdf-reader";
import type { DocumentKind } from "@/lib/cash-flow/pdf-layouts";
import {
  readMatches,
  readReceipt,
  type ImportCommand,
  type MatchResponse,
} from "@/lib/cash-flow/import";
import { candidate, draft, Entry, selection, type Draft } from "./entries";

function post(url: string, body: string, signal: AbortSignal) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    redirect: "error",
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
}

// Spec 003: describe the supported layout in the household's own style.
const layouts = {
  USD: { example: "04/01/2024 · 1,234.56" },
  EUR: { example: "01.04.2024 · 1.234,56" },
};

export function Review({ householdName }: { householdName: string }) {
  const money = useMoney();
  const { currency } = money;
  const {
    scope: { household, pageUserId },
    snapshot,
    canWrite,
    afterSave,
    denyAccess,
  } = useAccountSnapshot();
  const today = snapshot!.today;
  const [kind, setKind] = useState<DocumentKind>("statement");
  const [rows, setRows] = useState<Draft[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<ImportCommand | null>(null);
  const [check, setCheck] = useState<{
    key: string;
    data: MatchResponse | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const active = useRef<AbortController | null>(null);

  function clear() {
    active.current?.abort();
    active.current = null;
    setLoading(false);
    setSaving(false);
    setPending(null);
    setCheck(null);
    setRows([]);
    setError("");
  }
  useEffect(() => {
    // A restored history entry must never restore the review or its file input.
    window.addEventListener("pagehide", clear);
    return () => {
      active.current?.abort();
      window.removeEventListener("pagehide", clear);
    };
  }, []);

  async function load(file: File) {
    clear();
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    try {
      const proposed = await readPdf(
        file,
        kind,
        { id: household, name: householdName, currency },
        today,
        controller.signal,
      );
      if (!controller.signal.aborted)
        setRows(proposed.map((row) => draft(row, currency)));
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(
          reason instanceof ReviewError
            ? reason.message
            : "Could not read the file.",
        );
    } finally {
      if (controller === active.current) {
        setLoading(false);
        active.current = null;
      }
    }
  }

  // Include only transient keys. Changing a description or category does not
  // resend a request. Access checks continue through AccountTotal's poll.
  const body =
    rows.length && !pending
      ? JSON.stringify({
          household,
          pageUserId,
          candidates: rows.flatMap(
            (row) => candidate(row, today, currency) ?? [],
          ),
        })
      : "";
  const key = [snapshot!.revision, today, attempt, body].join(":");
  const review = pending || check?.key === key ? check?.data : undefined;
  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function checkKeys() {
      try {
        const response = await post("/account/matches", body, signal);
        if (signal.aborted) return;
        if (response.status === 401 || response.status === 403)
          return denyAccess(response.status);
        const data = response.ok
          ? readMatches(await response.json(), JSON.parse(body))
          : null;
        if (!signal.aborted) {
          // A new check invalidates previous overrides, including those for
          // peers affected by a correction or a household revision change.
          const flags = new Map(data?.results.map((r) => [r.rowId, r.status]));
          setRows((current) =>
            current.map((row) =>
              row.distinct || (row.include && flags.get(row.id) !== "clear")
                ? { ...row, include: false, distinct: false }
                : row,
            ),
          );
          setCheck({ key, data });
        }
      } catch {
        if (!signal.aborted) setCheck({ key, data: null });
      }
    }
    const timer = setTimeout(checkKeys, 120);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [body, key, denyAccess]);

  const statuses = new Map(review?.results.map((r) => [r.rowId, r.status]));
  function update(row: Draft, change: Partial<Draft>) {
    const changedKey =
      "amount" in change || "date" in change || "direction" in change;
    // Editing a foreign row's amount keeps the confirmation requirement.
    const recheck = "amount" in change && row.foreign;

    setRows((current) =>
      current.map((entry) => {
        const next = entry.id === row.id ? { ...entry, ...change } : entry;
        if (!changedKey || entry.id !== row.id) return next;
        return {
          ...next,
          distinct: false,
          include: false,
          ...(recheck ? { currencyConfirmed: false } : {}),
        };
      }),
    );
    setError("");
  }
  const selected = rows.flatMap((row) =>
    row.include
      ? (selection(row, statuses.get(row.id), today, currency) ?? [])
      : [],
  );
  const effect = selected.reduce(
    (sum, row) =>
      review?.openingDate && row.date < review.openingDate
        ? sum
        : sum + Number(row.cents) * (row.kind === "expense" ? -1 : 1),
    0,
  );

  async function confirm() {
    if (
      !canWrite ||
      active.current ||
      (!pending && (!review || !selected.length))
    )
      return;
    const command = pending ?? {
      requestId: crypto.randomUUID(),
      revision: review!.revision,
      today: review!.today,
      currency,
      candidateCount: rows.length,
      rows: selected,
    };
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setSaving(true);
    setError("");
    try {
      const response = await post(
        "/account/import/confirm",
        JSON.stringify({ household, pageUserId, ...command }),
        signal,
      );
      if (signal.aborted) return;
      if (response.status === 401 || response.status === 403)
        return denyAccess(response.status);
      if (
        response.status === 409 &&
        (await response
          .clone()
          .json()
          .then((body) => body?.code === "currency")
          .catch(() => false))
      ) {
        // Never retry a review parsed in another currency. Start over.
        clear();
        setError(
          "This review no longer matches the household’s currency. Start a new review.",
        );
        return;
      }
      if (response.status === 409 || response.status === 400) {
        setPending(null);
        setRows((current) =>
          current.map((row) => ({ ...row, include: false, distinct: false })),
        );
        setAttempt((n) => n + 1);
        setError(
          response.status === 409
            ? "The account or matches changed. Review the rows again."
            : "Check the selected fields before trying again.",
        );
        return;
      }
      const receipt = response.ok
        ? readReceipt(await response.json(), command)
        : null;
      if (signal.aborted) return;
      if (!receipt) throw new Error("Unconfirmed");
      clear();
      afterSave(`${receipt.saved} saved · ${receipt.skipped} skipped`);
    } catch {
      if (!signal.aborted) {
        setPending(command);
        setError(
          "We couldn’t verify the save. Retry the same selection to check it safely.",
        );
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setSaving(false);
      }
    }
  }
  const busy = loading || !!rows.length;
  return (
    <section aria-label="PDF review" className="mt-5 space-y-4">
      <div className="space-y-4 rounded-3xl border bg-white p-5 sm:p-7">
        <h2 className="flex items-center gap-2 text-xl font-bold">
          <FileText className="text-primary" aria-hidden />
          Choose a document
        </h2>
        <p className="text-sm text-muted-foreground">
          Use a {currency} statement with Date, Description, Debit and Credit
          columns, e.g. {layouts[currency].example}, or a receipt in {currency}{" "}
          with one Total paid (or Total) line. Choose selectable text, without a
          password. Up to 10 MiB, 50 pages, 500 entries and 30 seconds to read.
        </p>
        <div className="flex gap-2 rounded-xl bg-secondary p-3 text-sm text-secondary-foreground">
          <ShieldCheck className="shrink-0" aria-hidden />
          <p>
            Your PDF stays on this device. We check dates, amounts, directions
            and household-specific row keys for duplicates. Confirmed entries
            are shared with your household.
          </p>
        </div>
        <div className="grid gap-3 text-sm font-semibold sm:grid-cols-2">
          <label>
            Document type
            <select
              aria-label="Document type"
              value={kind}
              disabled={busy}
              onChange={(e) => setKind(e.target.value as DocumentKind)}
            >
              <option value="statement">Bank statement</option>
              <option value="receipt">Receipt</option>
            </select>
          </label>
          <label className="min-w-0">
            PDF file
            <input
              type="file"
              accept=".pdf,application/pdf"
              className="min-w-0 text-sm file:mr-2 file:cursor-pointer file:font-semibold file:text-primary"
              disabled={busy || !canWrite}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void load(file);
              }}
            />
          </label>
        </div>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-xl border bg-white p-4 text-destructive"
        >
          {error}{" "}
          {!busy && (
            <>
              Choose another file or{" "}
              <Link
                className="underline"
                href={"/account?household=" + household}
              >
                enter manually
              </Link>
              .
            </>
          )}
        </p>
      )}
      {busy && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">
            {loading ? "Reading PDF…" : "Review entries"}
          </h2>
          <Button
            variant="outline"
            className="h-11"
            disabled={saving}
            onClick={clear}
          >
            Cancel review
          </Button>
        </div>
      )}
      {rows.length > 0 && (
        <>
          {!pending &&
            !review &&
            (review === null ? (
              <div role="alert">
                Couldn’t check matches.{" "}
                <Button onClick={() => setAttempt((n) => n + 1)}>
                  Check again
                </Button>
              </div>
            ) : (
              <p role="status">Checking matches…</p>
            ))}
          <fieldset
            disabled={saving || !!pending || !canWrite}
            className="min-w-0"
          >
            <ol aria-label="Review entries" className="space-y-3">
              {rows.map((row) => (
                <Entry
                  key={row.id}
                  row={row}
                  today={today}
                  status={statuses.get(row.id)}
                  openingDate={review?.openingDate}
                  update={(change) => update(row, change)}
                />
              ))}
            </ol>
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white p-4">
            {!pending && (
              <div aria-live="polite">
                <p className="font-semibold">
                  {selected.length} selected · {rows.length - selected.length}{" "}
                  skipped
                </p>
                <p>
                  Change to today’s cash{" "}
                  <strong>
                    {effect >= 0 ? "+" : ""}
                    {money.format(effect)}
                  </strong>
                </p>
              </div>
            )}
            <Button
              className="h-11 rounded-xl"
              disabled={
                !canWrite ||
                saving ||
                (!pending && (!review || !selected.length))
              }
              onClick={confirm}
            >
              {saving ? "Saving…" : pending ? "Retry" : "Confirm import"}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
