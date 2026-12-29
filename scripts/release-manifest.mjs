import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function filesIn(root) {
  const files = {};
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile())
        files[relative(root, path).split(sep).join("/")] = sha256(
          readFileSync(path),
        );
      else throw new Error("Unexpected release file type");
    }
  }
  visit(root);
  return Object.fromEntries(
    Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function hashInputs(inputs) {
  return sha256(
    JSON.stringify(
      inputs.map((path) => [
        path,
        statSync(path).isDirectory()
          ? filesIn(path)
          : sha256(readFileSync(path)),
      ]),
    ),
  );
}

export function buildManifest() {
  const sites = {};
  const modules = {};
  for (const name of ["web", "admin-web"]) {
    const files = filesIn("apps/" + name + "/dist");
    if (
      !files["index.html"] ||
      !Object.keys(files).some((key) => key.startsWith("assets/"))
    )
      throw new Error("Missing site entry or assets");
    sites[name] = files;
    modules[name] = sha256(JSON.stringify(files));
  }
  modules.backend = hashInputs([
    "apps/api",
    "apps/admin-api",
    "packages",
    "server/dist",
    "server/package.json",
    "scripts",
    "package.json",
    "package-lock.json",
    "Dockerfile",
    "host-protocol",
  ]);
  modules.database = hashInputs(["server/db/migrations"]);
  const schema = JSON.parse(
    readFileSync("server/db/migrations/release-manifest.json", "utf8"),
  );
  return {
    protocol: 1,
    version: JSON.parse(readFileSync("package.json", "utf8")).version,
    migration: schema.migrations.at(-1).version,
    commit: process.env.RELEASE_SHA || "local",
    publishedAt: process.env.RELEASE_TIME || "local",
    note: (process.env.RELEASE_NOTE || "").slice(0, 180),
    modules,
    sites,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = "release.json";
  const manifest = buildManifest();
  if (process.argv[2] === "write")
    writeFileSync(path, JSON.stringify(manifest));
  else {
    const expected = JSON.parse(readFileSync(path, "utf8"));
    for (const key of [
      "protocol",
      "modules",
      "sites",
      "version",
      "migration",
    ]) {
      if (JSON.stringify(expected[key]) !== JSON.stringify(manifest[key]))
        throw new Error("Release verification failed: " + key);
    }
    console.log("Verified", expected.commit);
  }
}
