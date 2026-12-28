import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  logging: {
    serverFunctions: false,
    incomingRequests: { ignore: [/\/auth\/callback/] },
  },
};
export default config;
