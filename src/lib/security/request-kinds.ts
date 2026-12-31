// Request kinds for the operator denial log. They name an entry point, never a
// household or record. tests/isolation/entry-points.mjs must list the same set.
export const requestKinds = [
  "account.snapshot",
  "account.write",
  "account.matches",
  "account.import.confirm",
  "expenses.write",
  "invitations.action",
  "auth.session",
  "budget.save",
  "households.create",
  "page.households",
  "page.budget",
  "page.expenses",
  "page.account",
  "page.account.import",
  "page.invitations",
  "page.invitations.accept",
  "vaults.snapshot",
  "vaults.write",
  "page.vaults",
] as const;

export type RequestKind = (typeof requestKinds)[number];
