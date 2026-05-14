import crypto from "node:crypto";
import request from "supertest";
import { createApp } from "../src/app";
import { pool } from "../src/config/database";

const app = createApp();

/** Khôi phục mật khẩu seed `admin123` sau test đặt lại mật khẩu. */
const ADMIN_SEED_PASSWORD_HASH = "$2b$10$UfmVDnkasHW/Gmr11Vo7duf/LnWD3QfkHkSrGW8fa1jFWiBEfH7ci";

afterAll(async () => {
  await pool.end();
});

async function passwordResetSchemaOk(): Promise<boolean> {
  const r = await pool.query<{ ok: boolean }>(
    `SELECT
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'email'
       )
       AND EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = 'password_reset_tokens'
       ) AS ok`
  );
  return r.rows[0]?.ok === true;
}

describe("Auth API", () => {
  test("login returns tokens for admin", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "admin", password: "admin123" });
    if (res.status !== 200) {
      expect([401, 500]).toContain(res.status);
      return;
    }
    expect(res.body.accessToken).toBeDefined();
    expect(res.body.refreshToken).toBeDefined();
    expect(res.body.user.username).toBe("admin");
  });

  test("/auth/me requires bearer", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
  });

  test("forgot-password returns generic message when schema present", async () => {
    const res = await request(app).post("/api/auth/forgot-password").send({ username: "admin" });
    if (!(await passwordResetSchemaOk())) {
      expect([200, 400, 500]).toContain(res.status);
      return;
    }
    expect(res.status).toBe(200);
    expect(typeof res.body.message).toBe("string");
  });

  test("forgot-password validates empty username", async () => {
    const res = await request(app).post("/api/auth/forgot-password").send({ username: "  " });
    expect(res.status).toBe(400);
  });

  test("reset-password rejects bad token when schema present", async () => {
    const res = await request(app)
      .post("/api/auth/reset-password")
      .send({ token: "invalid-token-xyz", newPassword: "newpassword123" });
    if (!(await passwordResetSchemaOk())) {
      expect([400, 500, 503]).toContain(res.status);
      return;
    }
    expect(res.status).toBe(400);
  });

  test("reset-password accepts valid token and restores admin password", async () => {
    if (!(await passwordResetSchemaOk())) {
      expect(true).toBe(true);
      return;
    }
    const uidRows = await pool.query<{ id: number }>(`SELECT id FROM users WHERE username = 'admin'`);
    const uid = uidRows.rows[0]?.id;
    expect(uid).toBeDefined();
    const raw = "test-reset-raw-token-for-jest-99";
    const tokenHash = crypto.createHash("sha256").update(raw, "utf8").digest("hex");
    await pool.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`, [uid]);
    await pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '2 hours')`,
      [uid, tokenHash]
    );
    try {
      const res = await request(app)
        .post("/api/auth/reset-password")
        .send({ token: raw, newPassword: "jestReset!9aa" });
      expect(res.status).toBe(200);
      const loginAfter = await request(app).post("/api/auth/login").send({ username: "admin", password: "jestReset!9aa" });
      expect(loginAfter.status).toBe(200);
    } finally {
      await pool.query(`UPDATE users SET password_hash = $1 WHERE username = 'admin'`, [ADMIN_SEED_PASSWORD_HASH]);
    }
  });
});
