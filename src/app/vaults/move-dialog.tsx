"use client";

import { useMoney } from "@/components/household-currency";
import { isPostedDate } from "@/lib/cash-flow/input";
import type { Vault, VaultHistoryRow } from "@/lib/cash-flow/vault-snapshot";
import { VaultDialog } from "./vault-dialog";

// Move money in or out, or correct an existing move.
export function MoveDialog({
  vault,
  direction,
  move,
  today,
  accountCents,
  onClose,
}: {
  vault: Vault;
  direction: "in" | "out";
  move?: VaultHistoryRow;
  today: string;
  accountCents: string;
  onClose: () => void;
}) {
  const money = useMoney();
  const into = direction === "in";
  return (
    <VaultDialog
      title={
        move
          ? "Edit move"
          : (into ? "Move money into " : "Move money out of ") + vault.name
      }
      submitLabel={move ? "Save changes" : into ? "Move in" : "Move out"}
      onClose={onClose}
      build={(form) => {
        const amount = money.parse(String(form.get("amount") ?? "").trim());
        if (amount.error)
          return {
            name: "amount",
            // USD keeps the 003 vault message.
            message:
              money.currency === "USD"
                ? "Enter $0.01 to $9,999,999.99 with at most two decimals."
                : money.hint(amount.error),
          };
        const date = form.get("date");
        if (!isPostedDate(date, today))
          return {
            name: "date",
            message: "Choose a date through " + today + ".",
          };
        const note = String(form.get("note") ?? "").trim();
        if ([...note].length > 80)
          return { name: "note", message: "Use up to 80 characters." };
        const common = {
          requestId: crypto.randomUUID(),
          date,
          amountCents: String(amount.cents),
          note: note || null,
        };
        if (move)
          return {
            ...common,
            action: "updateMove",
            move: move.id,
            expectedVersion: move.version,
          };
        return {
          ...common,
          action: into ? "moveIn" : "moveOut",
          id: crypto.randomUUID(),
          vault: vault.id,
        };
      }}
    >
      <p className="text-sm font-normal">
        {into
          ? "The account holds " + money.format(accountCents) + "."
          : "This vault holds " + money.format(vault.holdingCents) + "."}{" "}
        {into
          ? "Moving money in takes it out of the account."
          : "Moving money out returns it to the account."}
      </p>
      <label>
        Amount ({money.label})
        <input
          name="amount"
          required
          inputMode="decimal"
          autoComplete="off"
          placeholder={money.inputValue(0)}
          defaultValue={move && money.inputValue(BigInt(move.amountCents))}
        />
      </label>
      <label>
        Date
        <input
          type="date"
          name="date"
          className="min-w-0"
          required
          max={today}
          defaultValue={move?.date ?? today}
        />
      </label>
      <label>
        Note (optional)
        <input
          name="note"
          maxLength={80}
          autoComplete="off"
          defaultValue={move?.note ?? ""}
        />
      </label>
    </VaultDialog>
  );
}
