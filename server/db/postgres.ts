import pg from "pg";

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export interface PostgresPoolOptions {
  connectionString: string;
  schema?: string;
  max?: number;
  operationTimeoutMs?: number;
}

export function createPostgresPool(options: PostgresPoolOptions) {
  if (options.schema && !/^[a-z_][a-z0-9_]*$/.test(options.schema)) {
    throw new Error("PostgreSQL schema name is invalid");
  }
  return new pg.Pool({
    connectionString: options.connectionString,
    max: options.max,
    ...(options.operationTimeoutMs
      ? {
          connectionTimeoutMillis: options.operationTimeoutMs,
          statement_timeout: options.operationTimeoutMs,
          query_timeout: options.operationTimeoutMs + 1000,
        }
      : {}),
    options: options.schema ? `-c search_path=${options.schema}` : undefined,
  });
}

export async function withTransaction<T>(
  pool: DbPool,
  operation: (client: DbClient) => Promise<T>,
) {
  const client = await pool.connect();
  let discardConnection = false;

  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discardConnection = true;
    }
    throw error;
  } finally {
    client.release(discardConnection);
  }
}
