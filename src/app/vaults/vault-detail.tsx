"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/components/household-currency";
import type { Vault, VaultHistoryRow } from "@/lib/cash-flow/vault-snapshot";
import type { VaultSnapshot } from "@/lib/supabase/vaults";
import { CloseDialog } from "./close-dialog";
import { DeleteDialog } from "./delete-dialog";
import { VaultDialog } from "./vault-dialog";
import { MoveDialog } from "./move-dialog";
import { VaultForm, categoryLabel } from "./vault-form";

type Open =
  | { kind: "move"; direction: "in" | "out"; move?: VaultHistoryRow }
  | { kind: "edit" }
  | { kind: "close" }
  | { kind: "reopen" }
  | { kind: "delete"; move?: VaultHistoryRow }
  | null;

const rowLabel = (row: VaultHistoryRow) =>
  row.kind === "starting"
    ? "Starting amount"
    : row.kind === "purchase"
      ? "Purchase paid from this vault"
      : row.kind === "closing"
        ? row.disposition === "returned"
          ? "Closed: returned to the account"
          : "Closed: kept outside SpendGuard"
        : row.direction === "in"
          ? "Moved in"
          : "Moved out";

export function VaultDetail({
  vault,
  snapshot,
  base,
}: {
  vault: Vault;
  snapshot: VaultSnapshot;
  base: string;
}) {
  const money = useMoney().format;
  const [open, setOpen] = useState<Open>(null);
  const detail = snapshot.detail!;
  const close = () => setOpen(null);
  const pages = base + "&vault=" + vault.id + "&page=";
  const who =
    "Only the owner and the vault’s creator can move money out, edit or close it.";
  return (
    <section
      aria-label={vault.name}
      className="mt-6 rounded-3xl border bg-white p-4 sm:p-7"
    >
      <Link
        href={base}
        prefetch={false}
        className="text-sm font-semibold text-primary underline"
      >
        All vaults
      </Link>
      <h2 className="mt-3 wrap-anywhere text-2xl font-bold tracking-tight">
        {vault.name}
      </h2>
      <p className="text-sm text-muted-foreground">
        {categoryLabel(vault.category)} ·{" "}
        {vault.status === "open" ? "Open" : "Closed"}
      </p>
      <p className="mt-3 text-lg wrap-anywhere">
        <strong>{money(vault.holdingCents)}</strong> of{" "}
        {money(vault.targetCents)} ({vault.percent}%)
        {vault.reached && (
          <span className="ml-2 font-semibold text-primary">
            · Goal reached
          </span>
        )}
        {vault.targetPassed && (
          <span className="ml-2 font-semibold">· Target date passed</span>
        )}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {vault.can.moveIn && (
          <Button onClick={() => setOpen({ kind: "move", direction: "in" })}>
            Move in
          </Button>
        )}
        {vault.can.moveOut && (
          <Button
            variant="outline"
            onClick={() => setOpen({ kind: "move", direction: "out" })}
          >
            Move out
          </Button>
        )}
        {vault.can.edit && (
          <Button variant="outline" onClick={() => setOpen({ kind: "edit" })}>
            Edit
          </Button>
        )}
        {vault.can.close && (
          <Button variant="outline" onClick={() => setOpen({ kind: "close" })}>
            Close vault
          </Button>
        )}
        {vault.can.reopen && (
          <Button variant="outline" onClick={() => setOpen({ kind: "reopen" })}>
            Reopen
          </Button>
        )}
        {vault.can.delete && (
          <Button
            variant="ghost"
            className="text-destructive"
            onClick={() => setOpen({ kind: "delete" })}
          >
            Delete vault
          </Button>
        )}
      </div>
      {vault.status === "open" && !vault.can.moveOut && (
        <p className="mt-2 text-sm text-muted-foreground">{who}</p>
      )}
      <h3 className="mt-6 font-bold">History</h3>
      {!detail.rows.length && (
        <p className="mt-2 text-sm text-muted-foreground">No moves yet.</p>
      )}
      <ol aria-label="Vault history" className="mt-2 divide-y">
        {detail.rows.map((row) => (
          <li
            key={row.kind + row.id}
            className="grid gap-2 py-3 sm:grid-cols-[1fr_auto]"
          >
            <div className="min-w-0 wrap-anywhere">
              <p className="font-semibold">{rowLabel(row)}</p>
              <p className="text-sm text-muted-foreground">
                <time dateTime={row.date}>{row.date}</time> · by {row.author}
                {row.note && " · " + row.note}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:text-right">
              <div>
                <dt className="text-xs text-muted-foreground">
                  {row.direction === "in" ? "Added" : "Taken out"}
                </dt>
                <dd className="font-semibold">
                  {row.direction === "in" ? "+" : "−"}
                  {money(row.amountCents)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Holding after</dt>
                <dd className="font-semibold">
                  {money(row.holdingAfterCents)}
                </dd>
              </div>
            </dl>
            {row.canEdit && (
              <div className="flex gap-2 sm:col-span-2">
                <Button
                  variant="outline"
                  aria-label={
                    "Edit move of " + money(row.amountCents) + " on " + row.date
                  }
                  onClick={() =>
                    setOpen({
                      kind: "move",
                      direction: row.direction,
                      move: row,
                    })
                  }
                >
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive"
                  aria-label={
                    "Delete move of " +
                    money(row.amountCents) +
                    " on " +
                    row.date
                  }
                  onClick={() => setOpen({ kind: "delete", move: row })}
                >
                  Delete
                </Button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {(detail.page > 1 || detail.hasMore) && (
        <nav
          aria-label="History pages"
          className="mt-4 flex justify-between gap-3 border-t pt-4 text-sm font-semibold text-primary"
        >
          {detail.page > 1 && (
            <Link prefetch={false} href={pages + (detail.page - 1)}>
              Previous page
            </Link>
          )}
          <span className="text-muted-foreground">Page {detail.page}</span>
          {detail.hasMore && (
            <Link prefetch={false} href={pages + (detail.page + 1)}>
              Next page
            </Link>
          )}
        </nav>
      )}
      {open?.kind === "move" && (
        <MoveDialog
          vault={vault}
          direction={open.direction}
          move={open.move}
          today={snapshot.today}
          accountCents={snapshot.accountCents}
          onClose={close}
        />
      )}
      {open?.kind === "edit" && (
        <VaultForm vault={vault} today={snapshot.today} onClose={close} />
      )}
      {open?.kind === "close" && <CloseDialog vault={vault} onClose={close} />}
      {open?.kind === "reopen" && (
        <VaultDialog
          title={"Reopen " + vault.name + "?"}
          submitLabel="Reopen"
          onClose={close}
          build={() => ({
            action: "reopenVault",
            requestId: crypto.randomUUID(),
            vault: vault.id,
            expectedVersion: vault.version,
          })}
        >
          <p className="font-normal">
            The vault starts again at $0.00 and its history is kept.
          </p>
        </VaultDialog>
      )}
      {open?.kind === "delete" && (
        <DeleteDialog vault={vault} move={open.move} onClose={close} />
      )}
    </section>
  );
}
