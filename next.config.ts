import type { NextConfig } from "next";
import { checkSettings } from "./src/lib/env.ts";

// 004: warn early about missing, malformed or renamed settings in dev and
// build. The container entrypoint enforces the same rules before start-up.
for (const problem of checkSettings().problems)
  console.warn("SpendGuard setting " + problem);

const config: NextConfig = {
  devIndicators: false,
  logging: {
    serverFunctions: false,
    incomingRequests: { ignore: [/\/auth\/callback/] },
  },
};
export default config;
