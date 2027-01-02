"use client";

import { useState } from "react";
import { useMoney } from "@/components/household-currency";
import type { Vault, VaultHistoryRow } from "@/lib/cash-flow/vault-snapshot";
import { VaultDialog } from "./vault-dialog";

// Constitution III: destructive actions need confirmation, start on Cancel
// and change nothing when cancelled (spec FR-003).
export function DeleteDialog({
  vault,
  move,
  onClose,
}: {
  vault: Vault;
  move?: VaultHistoryRow;
  onClose: () => void;
}) {
  const money = useMoney().format;
  const [command] = useState(() =>
    move
      ? {
          action: "deleteMove" as const,
          requestId: crypto.randomUUID(),
          move: move.id,
          expectedVersion: move.version,
        }
      : {
          action: "deleteVault" as const,
          requestId: crypto.randomUUID(),
          vault: vault.id,
          expectedVersion: vault.version,
        },
  );
  return (
    <VaultDialog
      title={move ? "Delete this move?" : "Delete " + vault.name + "?"}
      submitLabel="Delete"
      destructive
      confirmation={command}
      onClose={onClose}
    >
      <p role="alert" className="wrap-anywhere font-normal">
        {move
          ? (move.direction === "in"
              ? "The account gets " +
                money(move.amountCents) +
                " back and the vault holds that much less."
              : "The vault gets " +
                money(move.amountCents) +
                " back and the account holds that much less.") +
            " This can’t be undone."
          : "The vault has no moves. Deleting it removes the goal. This can’t be undone."}
      </p>
    </VaultDialog>
  );
}
