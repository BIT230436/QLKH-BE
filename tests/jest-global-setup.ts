import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";

/**
 * Sets `process.env.SKIP_RECEIPT_TESTS` when RBAC tables are missing so receipt
 * integration tests can be skipped without failing CI on a bare database.
 */
export default async function globalSetup(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env") });
  const client = new pg.Client({
    host: process.env.PGHOST ?? "localhost",
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? "postgres",
    password: process.env.PGPASSWORD ?? "postgres",
    database: process.env.PGDATABASE ?? "inventory_db",
  });
  try {
    await client.connect();
    const r = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = 'users'
       ) AS exists`
    );
    process.env.SKIP_RECEIPT_TESTS = r.rows[0]?.exists ? "0" : "1";
    process.env.SKIP_DOMAIN_TESTS = r.rows[0]?.exists ? "0" : "1";

    const rc = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = 'contracts'
       ) AS exists`
    );
    process.env.SKIP_CONTRACT_TESTS = rc.rows[0]?.exists ? "0" : "1";
  } catch {
    process.env.SKIP_RECEIPT_TESTS = "1";
    process.env.SKIP_DOMAIN_TESTS = "1";
    process.env.SKIP_CONTRACT_TESTS = "1";
  } finally {
    await client.end().catch(() => undefined);
  }
}
