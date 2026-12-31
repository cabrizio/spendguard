"use client";

import { parseExpense, parseLimit } from "@/lib/budget";
import type { Vault } from "@/lib/cash-flow/vault-snapshot";
import { VaultDialog } from "./vault-dialog";

export const categories = [
  ["holiday", "Holiday"],
  ["home", "Home & furniture"],
  ["car", "Car"],
  ["emergency", "Emergency fund"],
  ["education", "Education"],
  ["other", "Other"],
] as const;
export const categoryLabel = (value: string) =>
  categories.find(([key]) => key === value)?.[1] ?? "Other";

const dollars = (cents: string) => (Number(cents) / 100).toFixed(2);

// Create a vault, or edit name, category, target, date and starting amount.
export function VaultForm({
  vault,
  today,
  onClose,
}: {
  vault?: Vault;
  today: string;
  onClose: () => void;
}) {
  return (
    <VaultDialog
      title={vault ? "Edit vault" : "New goal vault"}
      submitLabel={vault ? "Save changes" : "Create vault"}
      onClose={onClose}
      build={(form) => {
        const name = String(form.get("name") ?? "").trim();
        if (![...name].length || [...name].length > 60)
          return { name: "name", message: "Use 1 to 60 characters." };
        const target = parseExpense(String(form.get("target") ?? "").trim());
        if (!target)
          return {
            name: "target",
            message: "Enter a target from $0.01 to $9,999,999.99.",
          };
        const targetOn = String(form.get("targetOn") ?? "");
        if (targetOn && targetOn <= today && targetOn !== vault?.targetOn)
          return { name: "targetOn", message: "Choose a date after today." };
        const startingText = String(form.get("starting") ?? "").trim();
        const starting = startingText ? parseLimit(startingText) : 0;
        if (starting === null)
          return {
            name: "starting",
            message: "Enter $0 to $9,999,999.99 with at most two decimals.",
          };
        const category = String(form.get("category")) as Vault["category"];
        const common = {
          name,
          category,
          targetCents: String(target),
          startingCents: String(starting),
          requestId: crypto.randomUUID(),
        };
        return vault
          ? {
              ...common,
              action: "updateVault",
              vault: vault.id,
              expectedVersion: vault.version,
              targetOn: targetOn || null,
            }
          : {
              ...common,
              action: "createVault",
              id: crypto.randomUUID(),
              ...(targetOn ? { targetOn } : {}),
            };
      }}
    >
      <label>
        Name
        <input
          name="name"
          required
          maxLength={60}
          autoComplete="off"
          defaultValue={vault?.name}
          placeholder="Summer holiday"
        />
      </label>
      <label>
        Category
        <select name="category" defaultValue={vault?.category ?? "holiday"}>
          {categories.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Target (USD)
        <input
          name="target"
          required
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          defaultValue={vault && dollars(vault.targetCents)}
        />
      </label>
      <label>
        Target date (optional)
        <input
          type="date"
          name="targetOn"
          className="min-w-0"
          min={today}
          defaultValue={vault?.targetOn ?? ""}
        />
      </label>
      <label>
        Already saved elsewhere (optional, USD)
        <input
          name="starting"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          aria-describedby="starting-help"
          defaultValue={vault && dollars(vault.startingCents)}
        />
      </label>
      <p id="starting-help" className="text-xs text-muted-foreground">
        Money you already keep outside SpendGuard counts towards the goal. It
        doesn’t change the account total.
      </p>
    </VaultDialog>
  );
}
