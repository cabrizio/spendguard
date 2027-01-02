import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { prepareLocalStack } from "./local-stack.mjs";

// 004 T015 / quickstart A. Build the image, prove bad settings stop it, then
// run it read-only as a non-root user against the local stack and drive the
// live suites through it. Local synthetic stack only.
//   --skip-build  reuse IMAGE (default spendguard:test)
//   --quick       health checks only, skip test:live
const args = new Set(process.argv.slice(2));
const image = process.env.IMAGE ?? "spendguard:test";
const release = "v0.0.0-test";
const name = "spendguard-image-test";
const docker = (...a) => execFileSync("docker", a, { encoding: "utf8" }).trim();

if (!args.has("--skip-build")) {
  const revision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  execFileSync(
    "docker",
    [
      "build",
      "--build-arg",
      `APP_RELEASE=${release}`,
      "--build-arg",
      `REVISION=${revision}`,
      "-t",
      image,
      ".",
    ],
    { stdio: "inherit" },
  );
}

// Missing and malformed settings: exit 64, name the setting, hide the value.
function refuses(env, expected) {
  const flags = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const run = spawnSync("docker", ["run", "--rm", ...flags, image], {
    encoding: "utf8",
  });
  assert.equal(run.status, 64, `expected exit 64, got ${run.status}`);
  for (const setting of expected) assert.match(run.stderr, new RegExp(setting));
  for (const value of Object.values(env))
    assert.ok(!run.stderr.includes(value), "a setting value was printed");
}
refuses({}, ["SUPABASE_URL: required", "SUPABASE_PUBLISHABLE_KEY: required"]);
refuses(
  {
    SUPABASE_URL: "ftp://wrong.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_secret_test_value_hidden",
  },
  ["SUPABASE_URL: must be", "SUPABASE_PUBLISHABLE_KEY: must be"],
);
console.log("Image refuses missing and malformed settings.");

const settings = prepareLocalStack();
spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
const busy = spawnSync("curl", ["-sf", "http://127.0.0.1:3000/up"]);
assert.notEqual(busy.status, 0, "Stop the app on port 3000 first.");

// The app must see the local stack at exactly 127.0.0.1:54321 (and Mailpit at
// :54324). Linux shares the host network. Docker Desktop's host network can't
// publish ports back to macOS, so there we publish 3000 and run a relay in the
// container's network namespace that forwards those ports to the host.
const linux = process.platform === "linux";
const relay = `${name}-relay`;
function start(extra = {}) {
  spawnSync("docker", ["rm", "-f", relay, name], { stdio: "ignore" });
  docker(
    "run",
    "-d",
    "--name",
    name,
    ...(linux ? ["--network", "host"] : ["-p", "127.0.0.1:3000:3000"]),
    "--read-only",
    "--tmpfs",
    "/tmp:rw,size=64m",
    "--user",
    "1000:1000",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    ...Object.entries({ ...settings, PORT: "3000", ...extra }).flatMap(
      ([k, v]) => ["-e", `${k}=${v}`],
    ),
    image,
  );
  if (!linux)
    docker(
      "run",
      "-d",
      "--name",
      relay,
      "--network",
      `container:${name}`,
      "--user",
      "1000:1000",
      "--entrypoint",
      "node",
      image,
      "-e",
      `const net = require("node:net");
for (const port of [54321, 54324])
  net.createServer((c) => {
    const u = net.connect(port, "host.docker.internal");
    c.pipe(u).pipe(c);
    u.on("error", () => c.destroy());
    c.on("error", () => u.destroy());
  }).listen(port, "127.0.0.1");`,
    );
}

async function ready() {
  let health;
  for (let i = 0; i < 60; i++) {
    health = await fetch("http://127.0.0.1:3000/health").catch(() => null);
    if (health?.ok) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.equal(health?.status, 200, "the image never became ready");
  return health;
}

let failed = false;
try {
  start();
  const health = await ready();
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.deepEqual(await health.json(), {
    status: "ready",
    database: "ok",
    release,
  });
  const home = await (await fetch("http://127.0.0.1:3000/")).text();
  assert.ok(home.includes("Sign in"), "runtime settings did not reach /");
  console.log("Image is ready read-only as UID 1000 with runtime settings.");

  if (!args.has("--quick")) {
    const live = spawnSync("npm", ["run", "test:live"], { stdio: "inherit" });
    assert.equal(live.status, 0, "test:live failed against the image");
    // SC-007: the container's own logs must hold no links, tokens or amounts.
    const dir = mkdtempSync(join(tmpdir(), "spendguard-image-"));
    const log = join(dir, "container.log");
    const logs = spawnSync("docker", ["logs", name], { encoding: "utf8" });
    writeFileSync(log, logs.stdout + logs.stderr);
    const privacy = spawnSync("npm", ["run", "test:privacy"], {
      stdio: "inherit",
      env: { ...process.env, PRIVACY_LOG: log },
    });
    assert.equal(privacy.status, 0, "privacy audit failed on container logs");

    // 004 FR-010: the same image in approved-addresses mode.
    start({ SIGNUP_MODE: "approved" });
    await ready();
    const approved = spawnSync("npm", ["run", "test:approved"], {
      stdio: "inherit",
    });
    assert.equal(approved.status, 0, "test:approved failed against the image");
  }
} catch (error) {
  failed = true;
  console.error(error.message);
  console.error("Last container log lines:");
  console.error(
    spawnSync("docker", ["logs", "--tail", "40", name], { encoding: "utf8" })
      .stderr,
  );
} finally {
  spawnSync("docker", ["rm", "-f", relay, name], { stdio: "ignore" });
}
process.exit(failed ? 1 : 0);
