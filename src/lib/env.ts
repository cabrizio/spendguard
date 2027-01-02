// 004 contracts/runtime.md#settings. Every environment-specific setting is
// read from process.env when it is used, never inlined by `next build`, so one
// image runs in any environment. No Next or Zod imports: the container
// entrypoint runs the same checks before the server starts.
// Problems name the setting and never include its value.

export const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";

type Env = Record<string, string | undefined>;

export type Settings = {
  mode: "demo" | "local" | "hosted";
  signupMode: "open" | "approved";
  port: number;
};

const read = (env: Env, name: string) => {
  const value = env[name]?.trim();
  return value ? value : undefined;
};

const httpsOrigin = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i;
const anyOrigin = /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i;
const address = "[^\\s@<>]+@[^\\s@<>]+\\.[^\\s@<>]+";
const sender = new RegExp(`^(?:${address}|[^<>@]+ <${address}>)$`);
const minimumSecret = 16;

export const supabaseUrl = () => read(process.env, "SUPABASE_URL");
export const publishableKey = () =>
  read(process.env, "SUPABASE_PUBLISHABLE_KEY");
export const appOrigin = () => read(process.env, "APP_ORIGIN");
export const isLocalSupabase = () => supabaseUrl() === LOCAL_SUPABASE_URL;
// 004 FR-010: anything but `approved` keeps today's open behavior.
export const approvedAddressesOnly = () =>
  read(process.env, "SIGNUP_MODE") === "approved";

export function checkSettings(
  env: Env = process.env,
  { requireSupabase = false } = {},
) {
  const problems: string[] = [];
  const problem = (name: string, message: string) =>
    problems.push(`${name}: ${message}`);

  for (const name of [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  ])
    if (read(env, name))
      problem(name, `renamed to ${name.replace("NEXT_PUBLIC_", "")}`);

  const url = read(env, "SUPABASE_URL");
  const key = read(env, "SUPABASE_PUBLISHABLE_KEY");
  const mode: Settings["mode"] =
    !url && !key ? "demo" : url === LOCAL_SUPABASE_URL ? "local" : "hosted";

  if (mode !== "demo" || requireSupabase) {
    if (!url) problem("SUPABASE_URL", "required");
    else if (url !== LOCAL_SUPABASE_URL && !httpsOrigin.test(url))
      problem(
        "SUPABASE_URL",
        `must be https://<project>.supabase.co or ${LOCAL_SUPABASE_URL}`,
      );
    if (!key) problem("SUPABASE_PUBLISHABLE_KEY", "required");
    else if (key.startsWith("sb_secret_"))
      problem(
        "SUPABASE_PUBLISHABLE_KEY",
        "must be the publishable key, never a secret key",
      );
    else if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))
      problem("SUPABASE_PUBLISHABLE_KEY", "must start with sb_publishable_");
  }

  const hosted = mode === "hosted";
  const origin = read(env, "APP_ORIGIN");
  if (!origin) {
    if (hosted) problem("APP_ORIGIN", "required");
  } else if (!(hosted ? httpsOrigin : anyOrigin).test(origin))
    problem(
      "APP_ORIGIN",
      hosted
        ? "must be https://host[:port] with no path"
        : "must be http(s)://host[:port] with no path",
    );

  const senderName = read(env, "MAIL_FROM")
    ? "MAIL_FROM"
    : read(env, "INVITATION_FROM")
      ? "INVITATION_FROM"
      : undefined;
  if (!senderName) {
    if (hosted) problem("MAIL_FROM", "required");
  } else if (!sender.test(read(env, senderName)!))
    problem(senderName, "must be address@domain or Name <address@domain>");

  const resend = read(env, "RESEND_API_KEY");
  if (!resend) {
    if (hosted) problem("RESEND_API_KEY", "required");
  } else if (!/^re_[A-Za-z0-9_]+$/.test(resend))
    problem("RESEND_API_KEY", "must start with re_");

  const stepUp = read(env, "STEP_UP_SECRET");
  if (!stepUp) {
    if (hosted) problem("STEP_UP_SECRET", "required");
  } else if (stepUp.length < minimumSecret)
    problem("STEP_UP_SECRET", `must be at least ${minimumSecret} characters`);

  const signup = read(env, "SIGNUP_MODE") ?? "open";
  if (signup !== "open" && signup !== "approved")
    problem("SIGNUP_MODE", "must be open or approved");

  const portText = read(env, "PORT") ?? "3000";
  const port = /^\d{1,5}$/.test(portText) ? Number(portText) : NaN;
  if (!(port >= 1 && port <= 65535))
    problem("PORT", "must be a number from 1 to 65535");

  const settings: Settings = {
    mode,
    signupMode: signup === "approved" ? "approved" : "open",
    port: Number.isNaN(port) ? 3000 : port,
  };
  return { settings, problems };
}
