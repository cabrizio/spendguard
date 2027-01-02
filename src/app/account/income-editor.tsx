"use client";

import { useState } from "react";
import { useMoney } from "@/components/household-currency";
import type { CashRow } from "@/lib/cash-flow/snapshot";
import type { CashCommand } from "@/lib/supabase/cash-flow";
import { CashDialog } from "./cash-dialog";

type Income = Extract<CashRow, { kind: "salary" | "extra" }>;
export type IncomeDraft = { date: string; entry?: Income };

export function IncomeEditor({
  draft,
  onClose,
}: {
  draft: IncomeDraft;
  onClose: () => void;
}) {
  const money = useMoney();
  const { entry, date } = draft;
  const [deletion, setDeletion] =
    useState<Extract<CashCommand, { action: "deleteIncome" }>>();
  return (
    <CashDialog
      title={deletion ? "Delete income?" : entry ? "Edit income" : "Add income"}
      submitLabel={
        deletion ? "Confirm deletion" : entry ? "Save changes" : "Save income"
      }
      onClose={onClose}
      confirmation={deletion}
      secondary={
        entry && !deletion
          ? {
              label: "Delete",
              onClick: () =>
                setDeletion({
                  action: "deleteIncome",
                  id: entry.id,
                  expectedVersion: entry.version,
                  requestId: crypto.randomUUID(),
                }),
            }
          : undefined
      }
      fields={
        deletion
          ? undefined
          : {
              type: "payment",
              date,
              cents: entry?.changeCents,
              income: entry ?? { kind: "salary", description: null },
              build: (values) => {
                const payment = { ...values, requestId: crypto.randomUUID() };
                return entry
                  ? {
                      ...payment,
                      action: "updateIncome",
                      id: entry.id,
                      expectedVersion: entry.version,
                    }
                  : {
                      ...payment,
                      action: "createIncome",
                      id: crypto.randomUUID(),
                    };
              },
            }
      }
    >
      {deletion && entry && (
        <p role="alert" className="wrap-anywhere">
          Remove{" "}
          <strong>
            {entry.description ||
              (entry.kind === "salary" ? "Salary" : "Extra income")}
          </strong>{" "}
          for {money.format(entry.changeCents)} on {entry.date}? This can’t be
          undone.
        </p>
      )}
    </CashDialog>
  );
}
