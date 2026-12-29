import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { parseEnv } from "node:util";
import { getManagedState } from "./dev-process.mjs";

const action = process.argv[2];
const template = readFileSync(".env.example", "utf8");
const defaults = parseEnv(template);
const compose = ["compose", "-f", "infra/local/docker-compose.yml"];
const npm = process.env.npm_execpath;

function initialConfig() {
  const secret = () => randomBytes(36).toString("hex");
  const overrides = {
    S3_SECRET_ACCESS_KEY: secret(),
    BETTER_AUTH_SECRET: secret(),
    ASSET_MAINTENANCE_TOKEN: secret(),
    MIGRATION_DATABASE_URL: defaults.DATABASE_URL,
  };
  const values = template.replace(/^(\w+)=(.*)$/gm, (line, key) =>
    key in overrides ? key + "=" + overrides[key] : line,
  );
  return [
    values,
    "LOCAL_MINIO_PASSWORD=" + overrides.S3_SECRET_ACCESS_KEY,
    ...["SMTP", "OBJECT_STORAGE", "OFFICIAL_GENERATION"].map(
      (name) =>
        name +
        "_CREDENTIAL_KEYS=" +
        JSON.stringify({ 1: randomBytes(32).toString("base64") }),
    ),
    "REDEMPTION_CODE_PEPPER=" + secret(),
    "",
  ].join("\n");
}

function run(command, args) {
  const start = performance.now();
  const result = spawnSync(command, args, { stdio: "inherit" });
  console.log(args.at(-1), Math.round(performance.now() - start) + " ms");
  if (result.status !== 0) throw new Error("Failed to run " + args.join(" "));
}

function checkLocal(env) {
  for (const key of [
    "DATABASE_URL",
    "MIGRATION_DATABASE_URL",
    "ADMIN_DATABASE_URL",
  ]) {
    if (!env[key] && key === "ADMIN_DATABASE_URL") continue;
    let url;
    try {
      url = new URL(env[key]);
    } catch {
      return false;
    }
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.port !== "5432" ||
      url.pathname !== "/ai_canvas_cloud" ||
      url.search ||
      url.hash
    )
      return false;
  }
  return ["REDIS_URL", "S3_ENDPOINT", "S3_PUBLIC_ENDPOINT", "S3_BUCKET"].every(
    (key) => env[key] === defaults[key],
  );
}

async function main() {
  if (!["doctor", "setup", "dev"].includes(action))
    throw new Error("Unknown development action");
  const doctor = action === "doctor";
  const issues = [];
  const exists = existsSync(".env");
  const source = exists ? readFileSync(".env", "utf8") : initialConfig();
  const file = parseEnv(source);
  const env = { ...file, ...process.env };
  if (!process.versions.node.startsWith("24.")) issues.push("Use Node 24");
  if (!file.DATABASE_URL || !file.REDIS_URL || !file.BETTER_AUTH_SECRET)
    issues.push("Missing development database, Redis or auth configuration");
  if (!process.env.npm_config_user_agent?.startsWith("npm/11.16.0 "))
    console.warn("Recommended npm 11.16.0");
  for (const dependency of ["typescript", "tsx", "vite", "pg"]) {
    if (!existsSync("node_modules/" + dependency + "/package.json"))
      issues.push("Run npm install (missing " + dependency + ")");
  }
  if (
    file.NODE_ENV !== "development" ||
    env.NODE_ENV !== "development" ||
    [file.DEPLOYMENT_ENV, env.DEPLOYMENT_ENV].some(
      (value) => value && value !== "development",
    )
  )
    issues.push("Development configuration required");
  if (!exists && doctor) issues.push("Run npm run setup to create .env");
  const local = checkLocal(file) && checkLocal(env);
  if (
    (action === "setup" ||
      (!doctor && (!exists || (local && !file.ADMIN_DATABASE_URL)))) &&
    (!local ||
      ["DATABASE_URL", "MIGRATION_DATABASE_URL", "ADMIN_DATABASE_URL"].some(
        (key) => process.env[key],
      ))
  )
    issues.push(
      "Setup needs the local Compose database without shell overrides. For existing external development resources use npm run dev.",
    );
  if (local && (action === "setup" || (!doctor && !file.ADMIN_DATABASE_URL))) {
    // The provisioning script reads literal KEY=value lines from disk.
    const lines = source
      .split(/\r?\n/)
      .filter((line) =>
        /^\s*(?:export\s+)?MIGRATION_DATABASE_URL\s*=/.test(line),
      );
    if (
      lines.length !== 1 ||
      lines[0] !== "MIGRATION_DATABASE_URL=" + file.MIGRATION_DATABASE_URL
    )
      issues.push(
        "Setup requires a single literal local MIGRATION_DATABASE_URL",
      );
  }
  if (local) {
    const context = spawnSync(
      "docker",
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { encoding: "utf8" },
    );
    if (
      !/^(npipe|unix):/.test(
        process.env.DOCKER_HOST || context.stdout?.trim() || "",
      ) ||
      process.env.DOCKER_HOST ||
      process.env.DOCKER_CONTEXT ||
      spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0 ||
      spawnSync("docker", ["compose", "version"], { stdio: "ignore" })
        .status !== 0
    )
      issues.push(
        "Start Docker Desktop with a local default context and Compose",
      );
  }
  for (const [service, key, fallback] of [
    ["web", "WEB_PORT", 5173],
    ["admin-web", "ADMIN_WEB_PORT", 5174],
    ["api", "API_PORT", 8787],
    ["admin-api", "ADMIN_API_PORT", 8788],
  ]) {
    const state = await getManagedState(service);
    if (state.state === "running") continue;
    const port = Number(env[key] || fallback);
    await new Promise((resolve) => {
      const probe = createServer();
      probe.once("error", () => {
        issues.push(service + " port unavailable: " + port);
        resolve();
      });
      probe.listen(port, "127.0.0.1", () => probe.close(resolve));
    });
  }
  console.log(local ? "Local Compose" : "External development services");
  if (issues.length) throw new Error(issues.join("\n"));
  if (doctor) return;
  if (!exists) writeFileSync(".env", source, { flag: "wx", mode: 0o600 });
  if (local) {
    process.env.LOCAL_MINIO_PASSWORD = file.S3_SECRET_ACCESS_KEY;
    run("docker", [
      ...compose,
      "up",
      "-d",
      "--wait",
      "postgres",
      "redis",
      "minio",
    ]);
    if (action === "setup" || !file.ADMIN_DATABASE_URL) {
      run("docker", [...compose, "run", "--rm", "--no-deps", "create-bucket"]);
      process.env.MIGRATION_DATABASE_URL = file.MIGRATION_DATABASE_URL;
      run(process.execPath, [
        "node_modules/typescript/bin/tsc",
        "-b",
        "server",
      ]);
      for (const script of [
        "db:migrate",
        "db:roles:provision",
        "db:roles:check",
      ])
        run(process.execPath, [npm, "run", script]);
    }
  }
  for (const key of [
    "WEB_HOST",
    "WEB_PORT",
    "ADMIN_WEB_HOST",
    "ADMIN_WEB_PORT",
    "API_HOST",
    "API_PORT",
    "ADMIN_API_HOST",
    "ADMIN_API_PORT",
  ]) {
    if (env[key]) process.env[key] = env[key];
  }
  run(process.execPath, [npm, "run", "dev:start"]);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
