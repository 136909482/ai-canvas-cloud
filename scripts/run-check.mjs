import { existsSync } from "node:fs";
import { extname } from "node:path";
import { spawnSync } from "node:child_process";

const eslintExtensions = new Set([".cjs", ".js", ".mjs", ".ts", ".tsx"]);
const npmExecPath = process.env.npm_execpath;

if (!npmExecPath) {
  console.error("Run this check through `npm run check`.");
  process.exit(1);
}

function run(command, arguments_, options = {}) {
  const result = spawnSync(command, arguments_, {
    encoding: options.capture ? "utf8" : undefined,
    shell: options.shell ?? false,
    stdio: options.capture ? "pipe" : "inherit",
  });

  if (result.status !== 0) {
    if (options.capture && result.stderr) {
      console.error(result.stderr.trim());
    }
    process.exit(result.status ?? 1);
  }

  return options.capture ? result.stdout : "";
}

function runNpm(arguments_) {
  const started = performance.now();
  run(process.execPath, [npmExecPath, ...arguments_]);
  console.log(arguments_[1], Math.round(performance.now() - started) + " ms");
}

function runFileCheck(script, files) {
  if (process.platform !== "win32") {
    runNpm(["run", script, "--", ...files]);
    return;
  }
  // npm scripts use cmd.exe on Windows, where long release diffs can exceed 8191 characters.
  const batchBudget = 6000;
  let batch = [];
  let length = 0;
  for (const file of files) {
    const argumentLength = file.length + 3;
    if (batch.length && length + argumentLength > batchBudget) {
      runNpm(["run", script, "--", ...batch]);
      batch = [];
      length = 0;
    }
    batch.push(file);
    length += argumentLength;
  }
  if (batch.length) runNpm(["run", script, "--", ...batch]);
}

function readGitPaths(arguments_) {
  return run("git", ["-c", "core.quotepath=false", ...arguments_], {
    capture: true,
  })
    .split(/\r?\n/)
    .map((filePath) => filePath.trim())
    .filter(Boolean);
}

const changedFiles = [
  ...new Set([
    ...readGitPaths(["diff", "--name-only", "--diff-filter=ACMR", "HEAD"]),
    ...readGitPaths(["ls-files", "--others", "--exclude-standard"]),
  ]),
]
  .filter((filePath) => existsSync(filePath))
  .sort();

const lintFiles = changedFiles.filter((filePath) =>
  eslintExtensions.has(extname(filePath)),
);

const fast = process.argv.includes("--fast");
const affected = fast
  ? [
      ...changedFiles,
      ...readGitPaths([
        "diff",
        "--name-only",
        "--no-renames",
        "--diff-filter=D",
        "HEAD",
      ]),
    ]
  : [];
const frontendOnly =
  affected.length > 0 &&
  affected.every((path) =>
    /^apps\/(web|admin-web)\/((src|public)\/|[^/]+\.test\.ts$)/.test(path),
  );
const selectors = frontendOnly
  ? Array.from(
      new Set(affected.map((path) => path.split("/").slice(0, 2).join("/"))),
    )
  : [];
if (
  selectors.includes("apps/web") &&
  !selectors.includes("apps/admin-web") &&
  affected.some((path) => path.startsWith("apps/web/public/"))
) {
  selectors.push("apps/admin-web");
}
runNpm(["run", "test:unit", ...(selectors.length ? ["--", ...selectors] : [])]);

if (lintFiles.length > 0) {
  console.log(`Linting ${lintFiles.length} changed source file(s).`);
  runFileCheck("lint:files", lintFiles);
} else {
  console.log("No changed JavaScript or TypeScript files to lint.");
}

if (changedFiles.length > 0) {
  console.log(
    `Checking formatting for ${changedFiles.length} changed file(s).`,
  );
  runFileCheck("format:files", changedFiles);
} else {
  console.log("No changed files to format-check.");
}

runNpm(["run", "typecheck"]);
