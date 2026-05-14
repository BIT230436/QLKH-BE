import type { NextFunction, Request, Response } from "express";
import { verifyAccessToken } from "../auth/auth.service";
import { AppError } from "../shared/types/errors";

/** Requires `Authorization: Bearer <accessToken>`. Attaches `req.auth`. */
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  try {
    const h = req.headers.authorization;
    const token = h?.startsWith("Bearer ") ? h.slice(7).trim() : "";
    if (!token) {
      throw new AppError(401, "Unauthorized");
    }
    const user = verifyAccessToken(token);
    req.auth = {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      permissions: user.permissions,
    };
    next();
  } catch (err) {
    next(err);
  }
}
