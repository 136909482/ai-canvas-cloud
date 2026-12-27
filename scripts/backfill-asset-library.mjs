import { parseArgs } from "node:util";
import pg from "pg";
import { loadDotEnv } from "../server/dist/env/loadDotEnv.js";
import { backfillWorkspaceLibrary } from "../server/dist/modules/assets/libraryBackfill.js";

loadDotEnv();
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const { values } = parseArgs({
  options: {
    "workspace-id": { type: "string" },
    cursor: { type: "string" },
    limit: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
if (
  !values["workspace-id"] ||
  !uuid.test(values["workspace-id"]) ||
  (values.cursor && !uuid.test(values.cursor))
) {
  throw new Error(
    "Use --workspace-id <uuid> [--cursor <uuid>] [--limit 60] [--apply]",
  );
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  console.log(
    JSON.stringify(
      await backfillWorkspaceLibrary(pool, {
        workspaceId: values["workspace-id"],
        cursor: values.cursor,
        limit: values.limit === undefined ? 60 : Number(values.limit),
        apply: values.apply,
      }),
    ),
  );
} finally {
  await pool.end();
}
