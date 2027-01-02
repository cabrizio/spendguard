"use client";

import { useMoney } from "@/components/household-currency";
import type { Vault } from "@/lib/cash-flow/vault-snapshot";
import { VaultDialog } from "./vault-dialog";

// Closing asks what happens to the remaining holding (spec FR-007). Neither
// choice is preselected and cancelling changes nothing.
export function CloseDialog({
  vault,
  onClose,
}: {
  vault: Vault;
  onClose: () => void;
}) {
  const money = useMoney().format;
  const remaining = BigInt(vault.holdingCents) > 0n;
  return (
    <VaultDialog
      title={"Close " + vault.name + "?"}
      submitLabel="Close vault"
      onClose={onClose}
      build={(form) => {
        const disposition = remaining ? form.get("disposition") : "returned";
        if (disposition !== "returned" && disposition !== "released")
          return {
            name: "disposition",
            message: "Choose what happens to the money left in the vault.",
          };
        return {
          action: "closeVault",
          requestId: crypto.randomUUID(),
          vault: vault.id,
          expectedVersion: vault.version,
          disposition,
          // The amount you reviewed. If it changes first, review again.
          holdingCents: vault.holdingCents,
        };
      }}
    >
      {remaining ? (
        <div
          role="radiogroup"
          aria-label="Money left in the vault"
          className="grid gap-2"
        >
          <p className="font-normal">
            {money(vault.holdingCents)} is left in this vault.
          </p>
          <label className="flex items-start gap-2 font-normal">
            <input type="radio" name="disposition" value="returned" />
            Return {money(vault.holdingCents)} to the account
          </label>
          <label className="flex items-start gap-2 font-normal">
            <input type="radio" name="disposition" value="released" />
            Keep {money(vault.holdingCents)} outside SpendGuard (the account
            total doesn’t change)
          </label>
        </div>
      ) : (
        <p className="font-normal">The vault is empty.</p>
      )}
      <p className="text-xs font-normal text-muted-foreground">
        A closed vault keeps its history and accepts no moves. The owner can
        reopen it.
      </p>
    </VaultDialog>
  );
}
