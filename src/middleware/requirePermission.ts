import type { NextFunction, Request, RequestHandler, Response } from "express";
import { AppError } from "../shared/types/errors";

/** Ensures JWT permission list contains `code`. Run after `authenticate`. */
export function requirePermission(code: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const perms = req.auth?.permissions ?? [];
    if (!perms.includes(code)) {
      next(new AppError(403, "Forbidden"));
      return;
    }
    next();
  };
}
