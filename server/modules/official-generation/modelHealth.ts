import type {
  OfficialModelHealth,
  OfficialModelHealthResponse,
} from "@ai-canvas-cloud/contracts";
import type { DbPool } from "../../db/postgres.js";

type PublicModel = Pick<OfficialModelHealth, "id" | "name">;
interface Bucket {
  model_id: string;
  slot: number;
  successes: number;
  total: number;
}

// Keep the endpoints exclusive to genuinely empty/full success buckets.
function successRate(successes: number, total: number) {
  if (!total) return null;
  if (successes === 0) return 0;
  if (successes === total) return 100;
  return Math.min(
    99.99,
    Math.max(0.01, Math.round((successes * 10000) / total) / 100),
  );
}

async function aggregate(pool: DbPool) {
  const asOf = new Date().toISOString();
  // A fallback, a retry with the same idempotency key and polling are all
  // part of one task. Never count individual channel attempts here.
  const { rows } = await pool.query<Bucket>(
    `
    SELECT model_id,
      floor(extract(epoch FROM (completed_at - ($1::timestamptz - interval '24 hours'))) / 3600)::int AS slot,
      count(*) FILTER (WHERE status = 'succeeded')::int AS successes, count(*)::int AS total
    FROM official_generation_tasks
    WHERE status IN ('succeeded', 'failed')
      AND completed_at >= $1::timestamptz - interval '24 hours' AND completed_at < $1
    GROUP BY model_id, slot
  `,
    [asOf],
  );
  const buckets = new Map<string, Bucket[]>();
  for (const row of rows) {
    const key = row.model_id;
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }
  return { asOf, buckets };
}

export function createModelHealthReader(pool: DbPool) {
  // Only anonymous aggregate values are shared. Check permissions and resolve
  // the current public catalog on every request, including cache hits.
  let cached: Awaited<ReturnType<typeof aggregate>> | undefined;
  let pending: ReturnType<typeof aggregate> | undefined;
  async function read() {
    if (cached && Date.now() - Date.parse(cached.asOf) < 30_000) return cached;
    pending ??= aggregate(pool)
      .then((result) => (cached = result))
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  return async (
    catalog: PublicModel[],
  ): Promise<OfficialModelHealthResponse> => {
    if (!catalog.length) return { asOf: new Date().toISOString(), models: [] };
    const { asOf, buckets } = await read();
    const models = catalog.map((model) => {
      const hours = Array<number | null>(24).fill(null);
      let successes = 0;
      let total = 0;
      for (const bucket of buckets.get(model.id) ?? []) {
        hours[bucket.slot] = successRate(bucket.successes, bucket.total);
        successes += bucket.successes;
        total += bucket.total;
      }
      return { ...model, hours, successRate: successRate(successes, total) };
    });
    return { asOf, models };
  };
}
