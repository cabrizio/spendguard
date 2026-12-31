"use client";

import { createContext, useContext } from "react";
import {
  parseVaultSnapshot,
  type VaultSnapshot,
} from "../lib/cash-flow/vault-snapshot.ts";
import {
  createSnapshotStore,
  type SnapshotState,
} from "./use-account-snapshot.ts";

// 003 T026/T035: vault views poll /vaults/snapshot with the same two-second
// cycle, scope binding, stale and denied states as the account total.
export type VaultScope = {
  pageUserId: string;
  household: string;
  vault?: string;
  page?: number;
};

export function createVaultStore(
  scope: VaultScope,
  initial: VaultSnapshot | null,
  onChange: () => void,
) {
  return createSnapshotStore(scope, initial, onChange, {
    url: "/vaults/snapshot",
    parse: (data, household, s) =>
      parseVaultSnapshot(data, household, { vault: s.vault, page: s.page }),
  });
}

export type VaultView = SnapshotState<VaultSnapshot> & {
  scope: VaultScope;
  afterSave: (confirmation: string) => void;
  retry: () => void;
  denyAccess: (status: 401 | 403) => void;
};

export const VaultContext = createContext<VaultView | null>(null);

export function useVaultSnapshot() {
  const view = useContext(VaultContext);
  if (!view) throw new Error("VaultsView must wrap vault controls");
  return view;
}
