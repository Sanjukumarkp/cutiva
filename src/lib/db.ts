import { Pool } from "pg";

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

const globalForPg = globalThis as typeof globalThis & {
  __cutivaPgPool?: Pool;
  __cutivaPgInitPromise?: Promise<void>;
};

export function getPool(): Pool | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (!globalForPg.__cutivaPgPool) {
    const needsSsl =
      url.includes("sslmode=require") ||
      url.includes("neon.tech") ||
      url.includes("render.com") ||
      process.env.PGSSL === "true";
    globalForPg.__cutivaPgPool = new Pool({
      connectionString: url,
      max: 5,
      idleTimeoutMillis: 30_000,
      ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
  }
  return globalForPg.__cutivaPgPool;
}

export async function ensureDbSchema(): Promise<boolean> {
  const pool = getPool();
  if (!pool) return false;
  if (!globalForPg.__cutivaPgInitPromise) {
    globalForPg.__cutivaPgInitPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS cutiva_projects (
          id TEXT PRIMARY KEY,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          data JSONB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cutiva_batches (
          id TEXT PRIMARY KEY,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          data JSONB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cutiva_settings (
          key TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
    })().catch((err) => {
      globalForPg.__cutivaPgInitPromise = undefined;
      throw err;
    });
  }
  await globalForPg.__cutivaPgInitPromise;
  return true;
}
