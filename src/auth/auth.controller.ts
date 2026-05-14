import type { Request, Response } from "express";
import { pool } from "../config/database";
import { verifyAccessToken, login, logout, refreshSession } from "./auth.service";
import { completePasswordReset, requestPasswordReset } from "./passwordReset.service";
import { AppError } from "../shared/types/errors";

const USERNAME_MAX = 100;
const PASSWORD_MAX = 128;
const RESET_TOKEN_MAX = 300;

export const authController = {
  async login(req: Request, res: Response): Promise<void> {
    const username = typeof req.body?.username === "string" ? req.body.username : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const u = username.trim();
    if (!u || !password) {
      throw new AppError(400, "Validation error");
    }
    if (u.length > USERNAME_MAX || password.length > PASSWORD_MAX) {
      throw new AppError(400, "Validation error");
    }
    const out = await login(pool, u, password);
    res.json(out);
  },

  async refresh(req: Request, res: Response): Promise<void> {
    const refreshToken = typeof req.body?.refreshToken === "string" ? req.body.refreshToken : "";
    if (!refreshToken) {
      throw new AppError(400, "Validation error");
    }
    const out = await refreshSession(pool, refreshToken);
    res.json(out);
  },

  async logout(req: Request, res: Response): Promise<void> {
    const refreshToken = typeof req.body?.refreshToken === "string" ? req.body.refreshToken : undefined;
    await logout(pool, refreshToken);
    res.status(204).end();
  },

  async me(req: Request, res: Response): Promise<void> {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) {
      throw new AppError(401, "Unauthorized");
    }
    const user = verifyAccessToken(token);
    res.json({ user });
  },

  /** Luôn 200 + thông điệp chung — tránh lộ tồn tại tài khoản. */
  async forgotPassword(req: Request, res: Response): Promise<void> {
    const username = typeof req.body?.username === "string" ? req.body.username : "";
    const u = username.trim();
    if (!u) {
      throw new AppError(400, "Validation error");
    }
    if (u.length > USERNAME_MAX) {
      throw new AppError(400, "Validation error");
    }
    await requestPasswordReset(pool, u);
    res.json({
      message:
        "Nếu tài khoản tồn tại và có email hợp lệ, hệ thống đã gửi hướng dẫn đặt lại mật khẩu. Kiểm tra hộp thư (cả mục spam).",
    });
  },

  async resetPassword(req: Request, res: Response): Promise<void> {
    const token = typeof req.body?.token === "string" ? req.body.token : "";
    const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    if (!token.trim() || !newPassword) {
      throw new AppError(400, "Validation error");
    }
    if (token.length > RESET_TOKEN_MAX || newPassword.length > PASSWORD_MAX) {
      throw new AppError(400, "Validation error");
    }
    await completePasswordReset(pool, token, newPassword);
    res.json({ ok: true, message: "Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại." });
  },
};
