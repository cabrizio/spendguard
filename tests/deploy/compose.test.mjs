import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareLocalStack } from "../../scripts/local-stack.mjs";

// 004 T026 / quickstart B. Run deploy/compose.yaml and deploy/bin/deploy.sh
// locally with Caddy's internal CA. Needs the local Supabase stack and the
// image from `npm run test:image` (spendguard:test). Local synthetic data only.
//
// Everything joins the Docker host network (tests/deploy/compose.override.yaml)
// and deploy.sh runs in a Linux "tools" container with docker, flock and curl,
// like the hosted server. HTTPS on 8443, HTTP on 8080, apps on 3001/3002.

const repo = new URL("../../", import.meta.url).pathname;
const base = process.env.IMAGE ?? "spendguard:test";
const image = "spendguard-deploy";
const tools = "spendguard-deploy-tools";
const origin = "https://localhost:8443";
const secrets = {
  code: "SECRETCODE" + crypto.randomUUID().slice(0, 8),
  cookie: "COOKIEVAL" + crypto.randomUUID().slice(0, 8),
  referer: "REFCODE" + crypto.randomUUID().slice(0, 8),
  email: `logcheck-${crypto.randomUUID().slice(0, 8)}@example.test`,
};

const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: "utf8", ...opts }).trim();
const build = (tag, lines) =>
  sh("docker", ["build", "-q", "-t", `${image}:${tag}`, "-"], {
    input: [`FROM ${base}`, ...lines].join("\n"),
  });

let root;
function inTools(args, env = {}) {
  const flags = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  return spawnSync("docker", ["exec", ...flags, tools, ...args], {
    encoding: "utf8",
  });
}
const deployEnv = () => ({
  SPENDGUARD_ROOT: root,
  SPENDGUARD_SKIP_PULL: "1",
  UPSTREAM_BLUE: "127.0.0.1:3001",
  UPSTREAM_GREEN: "127.0.0.1:3002",
  HTTPS_PORT: "8443",
  VERIFY_INSECURE: "1",
  DRAIN_SECONDS: "2",
  HEALTH_TIMEOUT: "40",
});
const deploy = (arg) =>
  inTools(["bash", `${root}/bin/deploy.sh`, arg], deployEnv());
function curl(...args) {
  const run = inTools(["curl", "-sk", "--max-time", "5", ...args]);
  return run.stdout;
}
const release = () => JSON.parse(curl(`${origin}/health`)).release;
const compose = (...args) =>
  inTools([
    "docker",
    "compose",
    "--project-directory",
    root,
    "-f",
    `${root}/compose.yaml`,
    "-f",
    `${root}/compose.override.yaml`,
    "--env-file",
    `${root}/server.env`,
    "--env-file",
    `${root}/state/colors.env`,
    ...args,
  ]);

test("Compose stack: proxy, logs and blue/green deploys", async (t) => {
  assert.equal(
    spawnSync("docker", ["image", "inspect", base], { stdio: "ignore" }).status,
    0,
    `Build ${base} first, for example with npm run test:image -- --quick`,
  );
  for (const port of [3001, 3002, 8080, 8443])
    assert.notEqual(
      spawnSync("curl", ["-s", "-o", "/dev/null", `http://127.0.0.1:${port}`])
        .status,
      0,
      `port ${port} is busy`,
    );

  // Three releases from one image: two healthy, one that never gets ready.
  build("v0.0.1-a", ["ENV APP_RELEASE=v0.0.1-a"]);
  build("v0.0.1-b", ["ENV APP_RELEASE=v0.0.1-b"]);
  build("v0.0.1-bad", [
    "ENV APP_RELEASE=v0.0.1-bad",
    `ENTRYPOINT ["node", "-e", "require('node:http').createServer((q, s) => { s.statusCode = 503; s.end('{}'); }).listen(process.env.PORT)"]`,
  ]);
  sh("docker", ["build", "-q", "-t", tools, "-"], {
    input:
      "FROM docker:29-cli\nRUN apk add --no-cache bash curl flock coreutils\n",
  });

  // Lay out a server root like /opt/spendguard. The path must be identical
  // inside the tools container so Compose bind mounts resolve on the host.
  root = realpathSync(mkdtempSync(join(tmpdir(), "spendguard-deploy-")));
  mkdirSync(join(root, "bin"));
  mkdirSync(join(root, "state"));
  copyFileSync(join(repo, "deploy/compose.yaml"), join(root, "compose.yaml"));
  copyFileSync(join(repo, "deploy/Caddyfile"), join(root, "Caddyfile"));
  copyFileSync(
    join(repo, "tests/deploy/compose.override.yaml"),
    join(root, "compose.override.yaml"),
  );
  copyFileSync(join(repo, "deploy/bin/deploy.sh"), join(root, "bin/deploy.sh"));
  writeFileSync(
    join(root, "server.env"),
    [
      "DOMAIN=localhost",
      "ACME_EMAIL=ops@example.test",
      `IMAGE=${image}`,
      "LOG_DRIVER=json-file",
    ].join("\n") + "\n",
  );
  const settings = { ...prepareLocalStack(), APP_ORIGIN: origin };
  writeFileSync(
    join(root, "app.env"),
    Object.entries(settings)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
  spawnSync("docker", ["rm", "-f", tools], { stdio: "ignore" });
  sh("docker", [
    "run",
    "-d",
    "--name",
    tools,
    "--network",
    "host",
    "-v",
    "/var/run/docker.sock:/var/run/docker.sock",
    "-v",
    `${root}:${root}`,
    tools,
    "sleep",
    "infinity",
  ]);

  t.after(() => {
    compose("down", "-v", "--remove-orphans");
    spawnSync("docker", ["rm", "-f", tools], { stdio: "ignore" });
    for (const tag of ["v0.0.1-a", "v0.0.1-b", "v0.0.1-bad"])
      spawnSync("docker", ["image", "rm", `${image}:${tag}`], {
        stdio: "ignore",
      });
  });

  await t.test("first deploy serves the release over HTTPS", () => {
    const run = deploy("v0.0.1-a");
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(release(), "v0.0.1-a");
  });

  await t.test("HTTP redirects and security headers", () => {
    const redirect = curl(
      "-o",
      "/dev/null",
      "-w",
      "%{http_code} %{redirect_url}",
      "http://localhost:8080/households",
    );
    assert.match(redirect, /^30[18] https:\/\/localhost(:8443)?\/households$/);
    const headers = curl(
      "-D",
      "-",
      "-o",
      "/dev/null",
      `${origin}/`,
    ).toLowerCase();
    assert.match(headers, /strict-transport-security: max-age=31536000/);
    assert.match(headers, /x-content-type-options: nosniff/);
    assert.match(headers, /referrer-policy: strict-origin-when-cross-origin/);
    assert.match(headers, /x-frame-options: deny/);
    assert.doesNotMatch(headers, /^server:|^x-powered-by:/m);
    const privatePage = curl(
      "-D",
      "-",
      "-o",
      "/dev/null",
      `${origin}/households`,
    ).toLowerCase();
    assert.match(privatePage, /cache-control: private, no-store/);
  });

  await t.test(
    "access and app logs omit codes, cookies, referrers and emails",
    () => {
      curl(
        "-o",
        "/dev/null",
        "-H",
        `Cookie: sb-test=${secrets.cookie}`,
        `${origin}/auth/callback?code=${secrets.code}`,
      );
      curl(
        "-o",
        "/dev/null",
        "-H",
        `Referer: ${origin}/auth/callback?code=${secrets.referer}`,
        "-H",
        `Origin: ${origin}`,
        "-H",
        "Content-Type: application/json",
        "--data",
        JSON.stringify({ action: "send", email: secrets.email }),
        `${origin}/auth/session`,
      );
      const access = compose(
        "exec",
        "-T",
        "caddy",
        "cat",
        "/data/logs/access.log",
      ).stdout;
      assert.match(access, /"uri":"\/auth\/callback"/);
      assert.match(access, /"uri":"\/auth\/session"/);
      const apps = ["app-blue", "app-green"]
        .map((s) => compose("logs", "--no-color", s).stdout)
        .join("\n");
      for (const [what, value] of Object.entries(secrets)) {
        assert.ok(!access.includes(value), `access log holds the ${what}`);
        assert.ok(!apps.includes(value), `app log holds the ${what}`);
      }
      assert.doesNotMatch(access, /"remote_ip":"127\.0\.0\.1"/);
    },
  );

  await t.test("blue/green switch drops no requests", async () => {
    const loop = spawn("docker", [
      "exec",
      tools,
      "bash",
      "-c",
      `while true; do curl -sk -o /dev/null -w '%{http_code}\\n' --max-time 5 ${origin}/health; sleep 0.1; done`,
    ]);
    let codes = "";
    loop.stdout.on("data", (d) => (codes += d));
    await new Promise((r) => setTimeout(r, 1500));
    const run = deploy("v0.0.1-b");
    await new Promise((r) => setTimeout(r, 1500));
    inTools(["pkill", "-f", "while true"]);
    loop.kill();
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(release(), "v0.0.1-b");
    const all = codes.trim().split("\n");
    const failed = all.filter((c) => c !== "200");
    assert.ok(all.length > 40, `only ${all.length} requests sent`);
    assert.ok(
      failed.length <= 1,
      `failed requests during switch: ${failed.join(",")}`,
    );
  });

  await t.test("an unhealthy release never receives traffic", () => {
    const run = deploy("v0.0.1-bad");
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /did not report v0\.0\.1-bad ready/);
    assert.equal(release(), "v0.0.1-b");
  });

  await t.test("a second deploy while one runs exits 75", async () => {
    const first = spawn("docker", [
      "exec",
      ...Object.entries(deployEnv()).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      tools,
      "bash",
      `${root}/bin/deploy.sh`,
      "v0.0.1-a",
    ]);
    const done = new Promise((r) => first.on("exit", r));
    await new Promise((r) => setTimeout(r, 1500));
    const second = deploy("v0.0.1-b");
    assert.equal(second.status, 75, second.stdout + second.stderr);
    assert.equal(await done, 0);
    assert.equal(release(), "v0.0.1-a");
  });

  await t.test("rollback returns to the previous release", () => {
    const run = deploy("--rollback");
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(release(), "v0.0.1-b");
    const kept = inTools(["cat", `${root}/state/releases`])
      .stdout.trim()
      .split("\n");
    assert.deepEqual(kept, ["v0.0.1-b", "v0.0.1-a"]);
  });

  await t.test("bad usage exits 64", () => {
    assert.equal(deploy("latest").status, 64);
    assert.equal(deploy("v1.2").status, 64);
  });
});
