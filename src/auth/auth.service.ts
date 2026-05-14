import crypto from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import type { Pool, PoolClient } from "pg";
import { env } from "../config/env";
import { AppError } from "../shared/types/errors";

export type AuthUser = {
  id: number;
  username: string;
  displayName: string;
  permissions: string[];
};

function hashRefresh(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

function randomRefreshToken(): string {
  return crypto.randomBytes(48).toString("base64url");
}

export async function loadPermissions(pool: Pool, userId: number): Promise<string[]> {
  const r = await pool.query<{ code: string }>(
    `SELECT DISTINCT p.code
     FROM permissions p
     INNER JOIN role_permissions rp ON rp.permission_id = p.id
     INNER JOIN user_roles ur ON ur.role_id = rp.role_id
     WHERE ur.user_id = $1
     ORDER BY p.code`,
    [userId]
  );
  return r.rows.map((x) => x.code);
}

async function insertRefreshToken(client: PoolClient, userId: number, raw: string): Promise<void> {
  const expiresAt = new Date(Date.now() + env.jwtRefreshExpiresSec * 1000);
  await client.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [userId, hashRefresh(raw), expiresAt]
  );
}

function signAccess(user: AuthUser): string {
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      displayName: user.displayName,
      permissions: user.permissions,
    },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessExpiresSec, algorithm: "HS256" }
  );
}

export async function login(pool: Pool, username: string, password: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: AuthUser }> {
  const u = await pool.query<{
    id: number;
    username: string;
    display_name: string;
    password_hash: string;
    is_active: boolean;
  }>(`SELECT id, username, display_name, password_hash, is_active FROM users WHERE username = $1`, [username]);

  const row = u.rows[0];
  if (!row || !row.is_active) {
    throw new AppError(401, "Invalid credentials");
  }
  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) {
    throw new AppError(401, "Invalid credentials");
  }

  const permissions = await loadPermissions(pool, row.id);
  const user: AuthUser = {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    permissions,
  };

  const accessToken = signAccess(user);
  const refreshToken = randomRefreshToken();

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await insertRefreshToken(client, row.id, refreshToken);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }

  return { accessToken, refreshToken, expiresIn: env.jwtAccessExpiresSec, user };
}

export async function refreshSession(pool: Pool, refreshTokenRaw: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: AuthUser }> {
  const th = hashRefresh(refreshTokenRaw);
  const found = await pool.query<{ id: number; user_id: number }>(
    `SELECT id, user_id FROM refresh_tokens
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
    [th]
  );
  const tok = found.rows[0];
  if (!tok) {
    throw new AppError(401, "Invalid refresh token");
  }

  const u = await pool.query<{
    id: number;
    username: string;
    display_name: string;
    is_active: boolean;
  }>(`SELECT id, username, display_name, is_active FROM users WHERE id = $1`, [tok.user_id]);
  const row = u.rows[0];
  if (!row || !row.is_active) {
    throw new AppError(401, "Invalid refresh token");
  }

  const permissions = await loadPermissions(pool, row.id);
  const user: AuthUser = {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    permissions,
  };

  const accessToken = signAccess(user);
  const newRefresh = randomRefreshToken();

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [tok.id]);
    await insertRefreshToken(client, row.id, newRefresh);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }

  return { accessToken, refreshToken: newRefresh, expiresIn: env.jwtAccessExpiresSec, user };
}

export async function logout(pool: Pool, refreshTokenRaw: string | undefined): Promise<void> {
  if (!refreshTokenRaw) return;
  const th = hashRefresh(refreshTokenRaw);
  await pool.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`, [th]);
}

export function verifyAccessToken(token: string): AuthUser {
  try {
    const payload = jwt.verify(token, env.jwtAccessSecret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
    const userId = Number(payload.sub);
    if (!Number.isFinite(userId)) {
      throw new AppError(401, "Unauthorized");
    }
    const username = String(payload.username ?? "");
    const displayName = String(payload.displayName ?? "");
    const permissions = Array.isArray(payload.permissions) ? payload.permissions.map(String) : [];
    return { id: userId, username, displayName, permissions };
  } catch {
    throw new AppError(401, "Unauthorized");
  }
}
