// Node's test runner lacks Next's server-only alias. Limit the equivalent
// server marker to this import so the production boundary stays intact.
import { registerHooks } from "node:module";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "server-only"
        ? "next/dist/compiled/server-only/empty.js"
        : specifier,
      context,
    );
  },
});
export const { loadCashSnapshot, runCashCommand } =
  await import("../src/lib/supabase/cash-flow.ts");
export const { matchImport, confirmImport } =
  await import("../src/lib/supabase/cash-import.ts");
hooks.deregister();
