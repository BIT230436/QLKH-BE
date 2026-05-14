import type { Request } from "express";
import { AppError } from "../../shared/types/errors";
import type { ReceiptListFilters, ReceiptListPagination } from "../dto/receiptList";

function single(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (Array.isArray(v)) return typeof v[0] === "string" ? v[0] : undefined;
  return typeof v === "string" ? v : undefined;
}

function parseYyyyMmDd(s: string): string {
  const t = s.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) throw new AppError(400, "Validation error");
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new AppError(400, "Validation error");
  }
  return t;
}

function parseOptionalPositiveInt(v: string | undefined): number | undefined {
  if (v === undefined || v.trim() === "") return undefined;
  const n = Number.parseInt(v, 10);
  if (!Number.isInteger(n) || n <= 0 || n > Number.MAX_SAFE_INTEGER) {
    throw new AppError(400, "Validation error");
  }
  return n;
}

function parsePage(v: string | undefined, def: number): number {
  if (v === undefined || v.trim() === "") return def;
  const n = Number.parseInt(v, 10);
  if (!Number.isInteger(n) || n < 1) throw new AppError(400, "Validation error");
  return n;
}

function parsePageSize(v: string | undefined): number {
  if (v === undefined || v.trim() === "") return 20;
  const n = Number.parseInt(v, 10);
  if (!Number.isInteger(n) || n < 1 || n > 100) throw new AppError(400, "Validation error");
  return n;
}

/** Parse query string GET /api/receipts */
export function parseReceiptListQuery(req: Request): ReceiptListFilters & ReceiptListPagination {
  const from = single(req.query.from_date);
  const to = single(req.query.to_date);
  const wh = single(req.query.warehouse_id);
  const sup = single(req.query.supplier_id);
  const code = single(req.query.receipt_code);
  const st = single(req.query.status);
  const page = parsePage(single(req.query.page), 1);
  const pageSize = parsePageSize(single(req.query.pageSize));

  const filters: ReceiptListFilters = {};
  if (from !== undefined && from !== "") filters.from_date = parseYyyyMmDd(from);
  if (to !== undefined && to !== "") filters.to_date = parseYyyyMmDd(to);
  const wid = parseOptionalPositiveInt(wh);
  if (wid !== undefined) filters.warehouse_id = wid;
  const sid = parseOptionalPositiveInt(sup);
  if (sid !== undefined) filters.supplier_id = sid;
  if (code !== undefined && code.trim() !== "") {
    const c = code.trim();
    if (c.length > 100) throw new AppError(400, "Validation error");
    filters.receipt_code = c;
  }
  if (st !== undefined && st !== "") {
    if (st !== "draft" && st !== "posted") throw new AppError(400, "Validation error");
    filters.status = st;
  }

  return { ...filters, page, pageSize };
}
