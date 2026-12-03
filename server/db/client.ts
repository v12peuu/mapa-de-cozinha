import pg from "pg";
import { PGlite, types as pgliteTypes } from "@electric-sql/pglite";
import { mkdirSync } from "node:fs";

export interface QueryResult<T> {
  rows: T[];
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  /** Executa um script com vários comandos (sem parâmetros). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: "postgres" | "pglite";
}

// numeric -> number (quantidades cabem com folga em double), date -> 'YYYY-MM-DD', bigint -> number
const NUMERIC = 1700;
const INT8 = 20;
const DATE = 1082;

function createPostgres(url: string): Db {
  pg.types.setTypeParser(NUMERIC, (v) => (v === null ? null : Number(v)));
  pg.types.setTypeParser(INT8, (v) => (v === null ? null : Number(v)));
  pg.types.setTypeParser(DATE, (v) => v);
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
    ssl: /sslmode=require|neon\.tech|supabase\.co/.test(url) ? { rejectUnauthorized: false } : undefined,
  });
  return {
    kind: "postgres",
    async query(sql, params) {
      const r = await pool.query(sql, params as unknown[]);
      return { rows: r.rows };
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async tx(fn) {
      // Repete automaticamente quando o Postgres aborta por deadlock ou serialização (operações concorrentes).
      for (let attempt = 1; ; attempt++) {
        try {
          return await runTx(fn);
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (attempt < 4 && (code === "40P01" || code === "40001")) continue;
          throw err;
        }
      }
    },
    close: () => pool.end(),
  };

  async function runTx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn({
          async query(sql, params) {
            const r = await client.query(sql, params as unknown[]);
            return { rows: r.rows };
          },
          async exec(sql) {
            await client.query(sql);
          },
        });
        await client.query("commit");
        return result;
      } catch (err) {
        await client.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }
  }
}

function createPglite(dataDir?: string): Db {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const parsers = {
    [pgliteTypes.NUMERIC]: (v: string) => Number(v),
    [pgliteTypes.INT8]: (v: string) => Number(v),
    [pgliteTypes.DATE]: (v: string) => v,
  };
  const db = new PGlite(dataDir, { parsers });
  // PGlite atende uma consulta por vez; serializamos transações para não intercalar comandos.
  let chain: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };
  return {
    kind: "pglite",
    query(sql, params) {
      return exclusive(async () => {
        const r = await db.query(sql, params as unknown[], { parsers });
        return { rows: r.rows as never[] };
      });
    },
    exec(sql) {
      return exclusive(async () => {
        await db.exec(sql);
      });
    },
    tx(fn) {
      return exclusive(() =>
        db.transaction(async (t) =>
          fn({
            async query(sql, params) {
              const r = await t.query(sql, params as unknown[], { parsers });
              return { rows: r.rows as never[] };
            },
            async exec(sql) {
              await t.exec(sql);
            },
          }),
        ),
      );
    },
    close: () => db.close(),
  };
}

export function createDb(opts: { url?: string; dataDir?: string } = {}): Db {
  if (opts.url) return createPostgres(opts.url);
  return createPglite(opts.dataDir);
}
