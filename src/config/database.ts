import pg from "pg";
import { env } from "./env";

/** Shared connection pool — reuse across repositories */
export const pool = new pg.Pool({
  host: env.pg.host,
  port: env.pg.port,
  user: env.pg.user,
  password: env.pg.password,
  database: env.pg.database,
  max: 20,
  idleTimeoutMillis: 30_000,
});

pool.on("error", (err: Error) => {
  // Surface unexpected idle client errors; avoid crashing silently
  // eslint-disable-next-line no-console
  console.error("Unexpected PostgreSQL pool error", err);
});
