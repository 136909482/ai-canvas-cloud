import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

async function run(name, args) {
  const started = performance.now();
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(name + " failed")),
    );
  });
  console.log(name, Math.round(performance.now() - started) + " ms");
}

function hashFiles(files) {
  const hash = createHash("sha256");
  for (const file of files)
    hash.update(file).update("\0").update(readFileSync(file)).update("\0");
  return hash.digest("hex");
}

async function openApi(service, kind) {
  const generator = "scripts/generate-" + kind + "-openapi.mjs";
  const output = "apps/" + service + "/dist/openapi/" + kind + ".json";
  const stamp = output + ".cache";
  const inputs = [
    generator,
    "package-lock.json",
    "apps/" + service + "/package.json",
  ];
  for (const directory of [
    "packages/shared/dist",
    "packages/contracts/dist",
    "server/dist",
    "apps/" + service + "/dist",
  ]) {
    for (const file of readdirSync(directory, { recursive: true }).sort()) {
      if (file.endsWith(".js")) inputs.push(join(directory, file));
    }
  }
  const key = hashFiles(inputs);
  if (
    existsSync(output) &&
    existsSync(stamp) &&
    readFileSync(stamp, "utf8") === key + hashFiles([output])
  )
    return;
  await run(kind + " OpenAPI", [generator]);
  writeFileSync(stamp, key + hashFiles([output]));
}

async function buildBackend() {
  const projects = [
    "packages/shared",
    "packages/contracts",
    "packages/project-graph",
    "server",
    "apps/api",
    "apps/admin-api",
  ];
  const missingOutput = projects.some(
    (project) => !existsSync(join(project, "dist/index.js")),
  );
  await run("TypeScript", [
    "node_modules/typescript/bin/tsc",
    "-b",
    ...(missingOutput ? ["--force"] : []),
    ...projects,
  ]);
  await Promise.all([openApi("api", "public"), openApi("admin-api", "admin")]);
}

const builds = [buildBackend()];
if (process.argv[2] !== "backend") {
  for (const app of ["web", "admin-web"])
    builds.push(
      run(app, [
        process.env.npm_execpath,
        "run",
        "build",
        "-w",
        "@ai-canvas-cloud/" + app,
      ]),
    );
}
await Promise.all(builds);
