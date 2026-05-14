import path from "node:path";
import dotenv from "dotenv";

// Load `.env` from backend root when running tests (integration against local PostgreSQL).
dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

if (!process.env.JWT_ACCESS_SECRET) {
  process.env.JWT_ACCESS_SECRET = "jest-access-secret-key-min-32-chars-please-use-123";
}
if (!process.env.JWT_REFRESH_SECRET) {
  process.env.JWT_REFRESH_SECRET = "jest-refresh-secret-key-min-32-chars-please-use-456";
}
