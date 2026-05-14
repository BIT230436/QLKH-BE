import "dotenv/config";

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return v;
}

function jwtSecret(name: string, testFallback: string): string {
  const v = process.env[name];
  if (v && v.length >= 16) return v;
  if (process.env.NODE_ENV === "test") return testFallback;
  throw new Error(`${name} must be set to a string at least 16 characters (HS256 secret)`);
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 3000),
  pg: {
    host: required("PGHOST", "localhost"),
    port: Number(process.env.PGPORT ?? 5432),
    user: required("PGUSER", "postgres"),
    password: required("PGPASSWORD", "postgres"),
    database: required("PGDATABASE", "inventory_db"),
  },
  jwtAccessSecret: jwtSecret(
    "JWT_ACCESS_SECRET",
    "jest-access-secret-key-min-32-chars-please-use-123"
  ),
  jwtRefreshSecret: jwtSecret(
    "JWT_REFRESH_SECRET",
    "jest-refresh-secret-key-min-32-chars-please-use-456"
  ),
  jwtAccessExpiresSec: Number(process.env.JWT_ACCESS_EXPIRES_SEC ?? 900),
  jwtRefreshExpiresSec: Number(process.env.JWT_REFRESH_EXPIRES_SEC ?? 604800),
  /** URL gốc của SPA (không có / cuối) — dùng trong email đặt lại mật khẩu. */
  appPublicOrigin: (process.env.APP_PUBLIC_ORIGIN ?? "http://localhost:5173").replace(/\/$/, ""),
  smtp: {
    host: process.env.SMTP_HOST ?? "",
    port: Number(process.env.SMTP_PORT ?? "587"),
    secure: process.env.SMTP_SECURE === "1" || process.env.SMTP_SECURE === "true",
    user: process.env.SMTP_USER ?? "",
    pass: process.env.SMTP_PASS ?? "",
    from: process.env.SMTP_FROM ?? "QLKH <noreply@localhost>",
  },
} as const;
