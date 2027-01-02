"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAccountSnapshot } from "@/components/use-account-snapshot";
import { useMoney } from "@/components/household-currency";
import type { CashCommand, OpeningPreview } from "@/lib/supabase/cash-flow";
import { CashDialog } from "./cash-dialog";

type Review = {
  preview: OpeningPreview;
  command: Extract<CashCommand, { action: "setOpening" }>;
};

export function OpeningEditor() {
  const { snapshot } = useAccountSnapshot();
  const money = useMoney();
  const [draft, setDraft] = useState<{ date: string; cents?: string } | null>(
    null,
  );
  const [review, setReview] = useState<Review | null>(null);
  if (!snapshot?.statement) return null;
  const { opening, statement } = snapshot;
  return (
    <>
      <Button
        variant="outline"
        className="h-11 rounded-xl"
        onClick={() =>
          setDraft(
            opening.assumed
              ? { date: statement.month + "-01" }
              : { date: opening.date, cents: opening.cents },
          )
        }
      >
        {opening.assumed ? "Set opening balance" : "Edit opening balance"}
      </Button>
      {draft && (
        <CashDialog
          title={review ? "Review opening balance" : "Opening balance"}
          submitLabel={review ? "Confirm opening balance" : "Preview"}
          onClose={() => {
            setDraft(null);
            setReview(null);
          }}
          secondary={
            review
              ? { label: "Change", onClick: () => setReview(null) }
              : undefined
          }
          fields={
            review
              ? undefined
              : {
                  ...draft,
                  type: "opening",
                  build: ({ cents, date }) => ({
                    action: "previewOpening",
                    date,
                    cents,
                  }),
                }
          }
          onPreview={(preview, { date, cents }) => {
            setDraft({ date, cents });
            setReview({
              preview,
              command: {
                action: "setOpening",
                date,
                cents,
                today: preview.today,
                revision: preview.revision,
                expectedVersion: preview.version,
                requestId: crypto.randomUUID(),
              },
            });
          }}
          confirmation={review?.command}
        >
          {review && (
            <div
              role="status"
              className="grid gap-2 rounded-xl bg-secondary p-4 wrap-anywhere"
            >
              <p>
                Start with <strong>{money.format(review.command.cents)}</strong>{" "}
                on {review.command.date}.
              </p>
              <p>Current total · {money.format(review.preview.currentCents)}</p>
              <p className="font-bold">
                New total · {money.format(review.preview.proposedCents)}
              </p>
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            Enter the balance before that day’s activity. Earlier entries won’t
            count toward cash. Purchases still count toward their monthly
            budgets.
          </p>
        </CashDialog>
      )}
    </>
  );
}
