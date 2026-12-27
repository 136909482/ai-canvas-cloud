import assert from "node:assert/strict";
import test from "node:test";
import type { DbPool } from "../../db/postgres.js";
import { createModelHealthReader } from "./modelHealth.ts";

const catalog = [{ id: "image", name: "Public image" }];

test("a single aggregate counts tasks, not an average of per-hour percentages or hidden models", async () => {
  let queries = 0;
  const read = createModelHealthReader({
    async query() {
      queries++;
      return {
        rows: [
          { model_id: "image", slot: 0, successes: 1, total: 1 },
          { model_id: "image", slot: 1, successes: 0, total: 4 },
          { model_id: "image", slot: 23, successes: 1, total: 3 },
          { model_id: "hidden", slot: 22, successes: 1, total: 1 },
        ],
      };
    },
  } as unknown as DbPool);
  assert.deepEqual((await read([])).models, []);
  assert.equal(queries, 0);
  const [first, parallel] = await Promise.all([read(catalog), read(catalog)]);
  assert.deepEqual(first, parallel);
  assert.deepEqual(first.models, [
    {
      ...catalog[0],
      hours: [100, 0, ...Array(21).fill(null), 33.33],
      successRate: 25,
    },
  ]);
  const next = await read([{ id: "new", name: "New image" }]);
  assert.deepEqual(next.models, [
    {
      id: "new",
      name: "New image",
      hours: Array(24).fill(null),
      successRate: null,
    },
  ]);
  assert.equal(queries, 1);
});

test("a transient aggregation failure is not cached as downtime", async () => {
  let queries = 0;
  const read = createModelHealthReader({
    async query() {
      if (!queries++) throw new Error("unavailable");
      return { rows: [] };
    },
  } as unknown as DbPool);
  await assert.rejects(read(catalog), /unavailable/);
  assert.equal((await read(catalog)).models[0].successRate, null);
  assert.equal(queries, 2);
});
