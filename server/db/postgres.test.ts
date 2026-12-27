import assert from "node:assert/strict";
import test from "node:test";
import { withTransaction, type DbPool } from "./postgres.js";

test("a failed rollback discards the client and preserves the original error", async () => {
  const originalError = new Error("Query read timeout");
  const statements: string[] = [];
  const releases: boolean[] = [];
  const pool = {
    async connect() {
      return {
        async query(statement: string) {
          statements.push(statement);
          if (statement === "ROLLBACK") throw new Error("Rollback timed out");
        },
        release(discard: boolean) {
          releases.push(discard);
        },
      };
    },
  } as unknown as DbPool;
  await assert.rejects(
    withTransaction(pool, async () => {
      throw originalError;
    }),
    (error) => error === originalError,
  );
  assert.deepEqual(statements, ["BEGIN", "ROLLBACK"]);
  assert.deepEqual(releases, [true]);
});
