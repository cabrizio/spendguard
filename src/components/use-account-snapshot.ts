"use client";

import { createContext, useContext } from "react";
import { parseSnapshot, type CashSnapshot } from "../lib/cash-flow/snapshot.ts";

export type AccountScope = { pageUserId: string; household: string } & (
  { view: "summary" } | { view: "statement"; month?: string; page?: number }
);

type Status =
  | "loading"
  | "ready"
  | "refreshing"
  | "stale"
  | "unavailable"
  | "denied"
  | "signed-out";
type State<S = CashSnapshot> = {
  status: Status;
  snapshot: S | null;
  hidden: boolean;
  canWrite: boolean;
};
export type SnapshotStatus = Status;
export type SnapshotState<S> = State<S>;

type Stamped = { revision: string; today: string };
type Scoped = { pageUserId: string; household: string };
export type SnapshotSource<S, Scope> = {
  url: string;
  parse: (data: unknown, household: string, scope: Scope) => S | null;
};

export type AccountView = State & {
  scope: AccountScope;
  afterSave: (confirmation: string) => void;
  retry: () => void;
  denyAccess: (status: 401 | 403) => void;
};

export const AccountContext = createContext<AccountView | null>(null);

// Editors keep their own draft and original version. Read canWrite again on
// submit and call afterSave only after the server confirms the operation.
export function useAccountSnapshot() {
  const view = useContext(AccountContext);
  if (!view) throw new Error("AccountTotal must wrap account controls");
  return view;
}

// One store per mounted AccountTotal. No financial data is cached across
// navigations, identities or requests on the server.
export function createAccountStore(
  scope: AccountScope,
  initial: CashSnapshot | null,
  onChange: () => void,
) {
  return createSnapshotStore(scope, initial, onChange, {
    url: "/account/snapshot",
    parse: parseSnapshot,
  });
}

// Shared by the account and vault views (003 T026): two-second polling with
// conditional reads, scope-bound validators, stale and denied states.
export function createSnapshotStore<S extends Stamped, Scope extends Scoped>(
  scope: Scope,
  initial: S | null,
  onChange: () => void,
  source: SnapshotSource<S, Scope>,
) {
  const seed = initial && source.parse(initial, scope.household, scope);
  let state: State<S> = {
    snapshot: seed,
    status: seed ? "ready" : "loading",
    canWrite: !!seed,
    hidden: false,
  };
  let notify: (() => void) | undefined;
  let stopMonitoring: (() => void) | undefined;
  let active: AbortController | undefined;
  let timeout: ReturnType<typeof setTimeout>;
  let offline = false;
  let suspended = false;
  let denied = false;

  function publish(
    status: Status,
    snapshot = state.snapshot,
    hidden = state.hidden,
  ) {
    state = {
      status,
      snapshot,
      hidden,
      canWrite: status === "ready" && !hidden,
    };
    notify?.();
  }

  function cancel() {
    clearTimeout(timeout);
    active?.abort();
    active = undefined;
  }

  function denyAccess(status: 401 | 403) {
    if (!notify || denied) return;
    denied = true;
    stopMonitoring?.();
    cancel();
    publish(status === 401 ? "signed-out" : "denied", null, false);
  }

  function failed() {
    cancel();
    publish(state.snapshot ? "stale" : "unavailable");
  }

  async function read() {
    if (!notify || active || denied || suspended || offline) return;
    const previous = state.snapshot;
    const known = previous && {
      ...scope,
      revision: previous.revision,
      today: previous.today,
    };
    const request = new AbortController();
    active = request;
    timeout = setTimeout(failed, 5000);
    let next: S | null;
    try {
      const response = await fetch(source.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        redirect: "error",
        body: JSON.stringify(known ? { ...scope, known } : scope),
        signal: request.signal,
      });
      if (active !== request) return;
      if (response.status === 401 || response.status === 403)
        return denyAccess(response.status);
      if (response.status === 204 && previous) next = previous;
      else if (response.status === 200)
        next = source.parse(await response.json(), scope.household, scope);
      else return failed();
    } catch {
      if (active === request) failed();
      return;
    }

    // Reading the body can finish after a save, scope change or suspension.
    if (active !== request) return;
    clearTimeout(timeout);
    active = undefined;
    if (
      !next ||
      (previous &&
        (BigInt(next.revision) < BigInt(previous.revision) ||
          next.today < previous.today))
    ) {
      failed();
      return;
    }
    const changed =
      previous &&
      (previous.revision !== next.revision || previous.today !== next.today);
    if (changed || state.status !== "ready" || state.hidden)
      publish("ready", next, false);
    if (changed) onChange();
  }

  function afterSave() {
    if (!notify || denied || suspended || offline) return;
    cancel();
    publish("refreshing");
    void read();
  }

  function subscribe(listener: () => void) {
    if (denied) return () => {};
    notify = listener;
    const events = new AbortController();
    const options = { signal: events.signal };
    function suspend() {
      if (denied || suspended) return;
      suspended = true;
      cancel();
      publish("refreshing", state.snapshot, true);
    }
    function resume() {
      if (denied || document.hidden) return;
      suspended = false;
      // Frozen tabs can miss the browser's online or offline event.
      offline = navigator.onLine === false;
      if (offline) failed();
      else void read();
    }
    function disconnect() {
      if (denied) return;
      offline = true;
      failed();
    }
    window.addEventListener("offline", disconnect, options);
    window.addEventListener(
      "online",
      () => {
        offline = false;
        void read();
      },
      options,
    );
    window.addEventListener("focus", resume, options);
    window.addEventListener("pagehide", suspend, options);
    window.addEventListener("pageshow", resume, options);
    document.addEventListener(
      "visibilitychange",
      () => (document.hidden ? suspend() : resume()),
      options,
    );
    document.addEventListener("freeze", suspend, options);
    document.addEventListener("resume", resume, options);

    // Every poll compares the database's household-local day as well as the
    // revision, including at midnight when no transaction has been posted.
    const interval = setInterval(read, 2000);
    stopMonitoring = () => {
      clearInterval(interval);
      events.abort();
    };
    if (document.hidden) suspend();
    else resume();
    return () => {
      notify = undefined;
      stopMonitoring?.();
      stopMonitoring = undefined;
      cancel();
    };
  }

  return {
    subscribe,
    getSnapshot: () => state,
    retry: read,
    afterSave,
    denyAccess,
  };
}
