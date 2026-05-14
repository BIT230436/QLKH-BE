import type { NextFunction, Request, Response } from "express";
import { AppError } from "../shared/types/errors";

type ErrorBody = {
  message: string;
};

/**
 * Central JSON error handler — always `{ message: string }` for API consumers.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorMiddleware(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    const body: ErrorBody = { message: err.message };
    res.status(err.statusCode).json(body);
    return;
  }

  const body: ErrorBody = { message: "Internal server error" };
  // eslint-disable-next-line no-console
  console.error(err);
  res.status(500).json(body);
}
