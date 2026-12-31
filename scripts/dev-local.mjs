import { spawn } from "node:child_process";
import { prepareLocalStack } from "./local-stack.mjs";

// Pass just the server-only Supabase settings to Next. Never persist CLI
// credentials. The image test (scripts/test-image.mjs) uses the same setup.
const settings = prepareLocalStack();

const server = spawn(
  "next",
  ["dev", "--hostname", "127.0.0.1", "--port", "3000"],
  { stdio: "inherit", env: { ...process.env, ...settings } },
);
server.on("exit", (code) => process.exit(code ?? 1));
