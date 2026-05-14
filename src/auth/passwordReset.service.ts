import crypto from "node:crypto";
import bcrypt from "bcrypt";
import type { Pool, PoolClient } from "pg";
import { env } from "../config/env";
import { AppError } from "../shared/types/errors";
import { sendPasswordResetEmail } from "./passwordReset.mailer";

const RESET_TOKEN_BYTES = 32;
const RESET_EXPIRES_MIN = 60;
const REQUEST_COOLDOWN_SEC = 90;

function isPgError(e: unknown, code: string): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === code;
}

function hashResetToken(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

/** Kiểm tra mật khẩu mới; trả về thông báo lỗi tiếng Việt hoặc null nếu hợp lệ. */
export function validateNewPasswordPlain(pw: string): string | null {
  if (pw.length < 8) return "Mật khẩu tối thiểu 8 ký tự.";
  if (pw.length > 128) return "Mật khẩu tối đa 128 ký tự.";
  return null;
}

/**
 * Yêu cầu đặt lại mật khẩu: không tiết lộ tồn tại tài khoản (luôn xử lý giống nhau).
 * Chỉ gửi email khi user hoạt động, có email, và (dev/test hoặc đã cấu hình SMTP ở production).
 */
export async function requestPasswordReset(pool: Pool, usernameRaw: string): Promise<void> {
  const username = usernameRaw.trim();
  if (!username) return;

  let row: { id: number; email: string | null; is_active: boolean } | undefined;
  try {
    const u = await pool.query<{ id: number; email: string | null; is_active: boolean }>(
      `SELECT id, email, is_active FROM users WHERE username = $1`,
      [username]
    );
    row = u.rows[0];
  } catch (e) {
    if (isPgError(e, "42703")) {
      console.warn("[password-reset] Cột users.email chưa có — chạy migration_010 trong init.sql.");
      return;
    }
    throw e;
  }

  const email = row?.email?.trim() ?? "";
  if (!row || !row.is_active || !email) {
    return;
  }

  const smtpConfigured = Boolean(env.smtp.host);
  if (env.nodeEnv === "production" && !smtpConfigured) {
    console.warn("[password-reset] Production: SMTP_HOST chưa cấu hình — bỏ qua yêu cầu (user=%s)", username);
    return;
  }

  let cooldownRows: { n: string }[] = [];
  try {
    const cooldown = await pool.query<{ n: string }>(
      `SELECT 1 AS n FROM password_reset_tokens
       WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()
         AND created_at > NOW() - ($2 * INTERVAL '1 second')
       LIMIT 1`,
      [row.id, REQUEST_COOLDOWN_SEC]
    );
    cooldownRows = cooldown.rows;
  } catch (e) {
    if (isPgError(e, "42P01")) {
      console.warn("[password-reset] Bảng password_reset_tokens chưa có — chạy migration_010 trong init.sql.");
      return;
    }
    throw e;
  }
  if (cooldownRows.length > 0) {
    return;
  }

  const raw = crypto.randomBytes(RESET_TOKEN_BYTES).toString("base64url");
  const tokenHash = hashResetToken(raw);
  const expiresAt = new Date(Date.now() + RESET_EXPIRES_MIN * 60 * 1000);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE password_reset_tokens SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`,
      [row.id]
    );
    await client.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [row.id, tokenHash, expiresAt]
    );
    await client.query("COMMIT");
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    if (isPgError(e, "42P01") || isPgError(e, "42703")) {
      console.warn("[password-reset] DB chưa migrate đầy đủ — chạy migration_010 trong init.sql.");
      return;
    }
    throw e;
  } finally {
    client.release();
  }

  const resetUrl = `${env.appPublicOrigin}/?resetToken=${encodeURIComponent(raw)}`;
  await sendPasswordResetEmail({ to: email, username, resetUrl });
}

async function revokeAllRefreshTokens(client: PoolClient, userId: number): Promise<void> {
  await client.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [
    userId,
  ]);
}

/**
 * Đặt lại mật khẩu bằng token; thu hồi mọi refresh token của user.
 */
export async function completePasswordReset(pool: Pool, tokenRaw: string, newPassword: string): Promise<void> {
  const errMsg = validateNewPasswordPlain(newPassword);
  if (errMsg) {
    throw new AppError(400, errMsg);
  }
  const token = tokenRaw.trim();
  if (!token) {
    throw new AppError(400, "Liên kết không hợp lệ hoặc đã hết hạn.");
  }
  const tokenHash = hashResetToken(token);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ id: number; user_id: number }>(
      `SELECT id, user_id FROM password_reset_tokens
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       FOR UPDATE`,
      [tokenHash]
    );
    const tok = found.rows[0];
    if (!tok) {
      throw new AppError(400, "Liên kết không hợp lệ hoặc đã hết hạn.");
    }

    const u = await client.query<{ is_active: boolean }>(`SELECT is_active FROM users WHERE id = $1 FOR UPDATE`, [
      tok.user_id,
    ]);
    const userRow = u.rows[0];
    if (!userRow?.is_active) {
      throw new AppError(400, "Liên kết không hợp lệ hoặc đã hết hạn.");
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await client.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [passwordHash, tok.user_id]);
    await client.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [tok.id]);
    await revokeAllRefreshTokens(client, tok.user_id);
    await client.query("COMMIT");
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    if (e instanceof AppError) {
      throw e;
    }
    if (isPgError(e, "42P01")) {
      throw new AppError(
        503,
        "Chức năng đặt lại mật khẩu chưa được kích hoạt trên máy chủ. Liên hệ quản trị viên."
      );
    }
    throw e;
  } finally {
    client.release();
  }
}
