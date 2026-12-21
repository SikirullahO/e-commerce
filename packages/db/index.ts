import { Pool, PoolClient, QueryResultRow, types } from "pg";

/**
 * BIGINT columns (money in minor units, counters) are returned by pg as
 * strings. Convert them to numbers, refusing values JavaScript cannot
 * represent exactly rather than silently losing precision.
 */
types.setTypeParser(types.builtins.INT8, (value: string) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new RangeError(`BIGINT value ${value} exceeds the safe integer range`);
  }
  return parsed;
});

let pool: Pool | null = null;

export const getPool = (): Pool => {
  if (!pool) {
    const connectionString = process.env.POSTGRES_URL;
    if (!connectionString) {
      throw new Error("POSTGRES_URL is not configured");
    }
    pool = new Pool({
      connectionString,
      max: Number(process.env.POSTGRES_POOL_SIZE) || 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on("error", (error) => {
      // Errors on idle clients (e.g. the server restarting); the pool
      // replaces the client, so log and continue.
      console.error("PostgreSQL idle client error:", error.message);
    });
  }
  return pool;
};

/** Anything that can run a query: the pool or a client inside a transaction. */
export type Queryable = Pick<PoolClient, "query">;

const executor = (db?: Queryable): Queryable => db ?? getPool();

/** Runs a parameterized query and returns all rows. */
export const query = async <T extends QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
  db?: Queryable,
): Promise<T[]> => {
  const result = await executor(db).query<T>(text, params as unknown[]);
  return result.rows;
};

/** Runs a parameterized query and returns the first row, or null. */
export const queryOne = async <T extends QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
  db?: Queryable,
): Promise<T | null> => {
  const rows = await query<T>(text, params, db);
  return rows[0] ?? null;
};

/**
 * Runs `work` inside a transaction on a dedicated client. Commits when it
 * resolves and rolls back when it throws, always releasing the client.
 */
export const withTransaction = async <T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch((rollbackError: unknown) => {
      console.error("Transaction rollback failed:", rollbackError);
    });
    throw error;
  } finally {
    client.release();
  }
};

/** PostgreSQL error codes the application handles explicitly. */
export const PG_ERROR = {
  UNIQUE_VIOLATION: "23505",
  FOREIGN_KEY_VIOLATION: "23503",
  CHECK_VIOLATION: "23514",
  INVALID_TEXT_REPRESENTATION: "22P02",
} as const;

export const isPgError = (
  error: unknown,
  code: (typeof PG_ERROR)[keyof typeof PG_ERROR],
  constraint?: string,
): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const pgError = error as { code?: unknown; constraint?: unknown };
  return (
    pgError.code === code &&
    (constraint === undefined || pgError.constraint === constraint)
  );
};

export const closePool = async () => {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end();
  }
};
