import { Router } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";
import { requirePermission } from "../middleware/requirePermission";

export const contractsRouter = Router();

const STATUSES = new Set(["Nháp", "Hiệu lực", "Hết hạn", "Đã đóng", "Tạm dừng"]);

function parseYyyyMmDd(s: unknown): string | null {
  if (s === undefined || s === null || s === "") return null;
  if (typeof s !== "string") throw new AppError(400, "Validation error");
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

function parseOptionalUrl(s: unknown): string | null {
  if (s === undefined || s === null) return null;
  if (typeof s !== "string") throw new AppError(400, "Validation error");
  const t = s.trim();
  if (t === "") return null;
  if (t.length > 2048) throw new AppError(400, "Validation error");
  try {
    const u = new URL(t);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new AppError(400, "Validation error");
  } catch {
    throw new AppError(400, "Validation error");
  }
  return t;
}

function parseMoney(v: unknown): number {
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v < 0) throw new AppError(400, "Validation error");
    return v;
  }
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0) throw new AppError(400, "Validation error");
    return n;
  }
  return 0;
}

async function assertSupplier(id: number): Promise<void> {
  const r = await pool.query(`SELECT 1 FROM suppliers WHERE id = $1`, [id]);
  if (r.rowCount === 0) throw new AppError(400, "Validation error");
}

async function assertOutboundReceipt(id: number): Promise<void> {
  const r = await pool.query(`SELECT 1 FROM outbound_receipts WHERE id = $1`, [id]);
  if (r.rowCount === 0) throw new AppError(400, "Validation error");
}

type Row = Record<string, unknown>;

function mapContractRow(x: Row) {
  return {
    id: x.id as number,
    contractCode: x.contract_code as string,
    title: x.title as string,
    supplierId: x.supplier_id as number,
    supplierName: x.supplier_name as string,
    signedDate: x.signed_date ? String(x.signed_date) : null,
    effectiveFrom: x.effective_from ? String(x.effective_from) : null,
    effectiveTo: x.effective_to ? String(x.effective_to) : null,
    valueAmount: Number(x.value_amount),
    currency: x.currency as string,
    status: x.status as string,
    counterpartyRef: x.counterparty_ref as string,
    note: x.note as string,
    fileUrl: x.file_url ? (x.file_url as string) : null,
    outboundReceiptId: x.outbound_receipt_id != null ? (x.outbound_receipt_id as number) : null,
    outboundReceiptCode: x.outbound_receipt_code ? (x.outbound_receipt_code as string) : null,
    updatedAt: new Date(x.updated_at as string).toISOString(),
  };
}

contractsRouter.get(
  "/",
  requirePermission("contract.read"),
  asyncHandler(async (req, res) => {
    const supplierId = typeof req.query.supplierId === "string" && req.query.supplierId !== "" ? Number(req.query.supplierId) : NaN;
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const sid = Number.isFinite(supplierId) && supplierId > 0 ? supplierId : null;
    const r = await pool.query(
      `SELECT c.id, c.contract_code, c.title, c.supplier_id, s.name AS supplier_name,
              c.signed_date, c.effective_from, c.effective_to,
              c.value_amount, c.currency, c.status, c.counterparty_ref, c.note, c.file_url,
              c.outbound_receipt_id, o.receipt_code AS outbound_receipt_code, c.updated_at
       FROM contracts c
       INNER JOIN suppliers s ON s.id = c.supplier_id
       LEFT JOIN outbound_receipts o ON o.id = c.outbound_receipt_id
       WHERE ($1::int IS NULL OR c.supplier_id = $1)
         AND ($2::text = '' OR c.status = $2)
         AND (
           $3::text = ''
           OR c.contract_code ILIKE '%' || $3 || '%'
           OR c.title ILIKE '%' || $3 || '%'
           OR c.counterparty_ref ILIKE '%' || $3 || '%'
         )
       ORDER BY c.updated_at DESC`,
      [sid, status, search]
    );
    res.json(r.rows.map((row) => mapContractRow(row as Row)));
  })
);

contractsRouter.get(
  "/:id",
  requirePermission("contract.read"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) throw new AppError(400, "Validation error");
    const r = await pool.query(
      `SELECT c.id, c.contract_code, c.title, c.supplier_id, s.name AS supplier_name,
              c.signed_date, c.effective_from, c.effective_to,
              c.value_amount, c.currency, c.status, c.counterparty_ref, c.note, c.file_url,
              c.outbound_receipt_id, o.receipt_code AS outbound_receipt_code, c.updated_at
       FROM contracts c
       INNER JOIN suppliers s ON s.id = c.supplier_id
       LEFT JOIN outbound_receipts o ON o.id = c.outbound_receipt_id
       WHERE c.id = $1`,
      [id]
    );
    if (r.rowCount === 0) throw new AppError(404, "Not found");
    res.json(mapContractRow(r.rows[0] as Row));
  })
);

contractsRouter.post(
  "/",
  requirePermission("contract.write"),
  asyncHandler(async (req, res) => {
    const b = req.body as Record<string, unknown>;
    const contractCode = typeof b.contractCode === "string" ? b.contractCode.trim() : "";
    const title = typeof b.title === "string" ? b.title.trim() : "";
    const supplierId = Number(b.supplierId);
    const status = typeof b.status === "string" ? b.status : "";
    if (!contractCode || contractCode.length > 100 || !title || title.length > 500) throw new AppError(400, "Validation error");
    if (!Number.isFinite(supplierId) || supplierId <= 0) throw new AppError(400, "Validation error");
    if (!STATUSES.has(status)) throw new AppError(400, "Validation error");
    await assertSupplier(supplierId);

    const signedDate = parseYyyyMmDd(b.signedDate);
    const effectiveFrom = parseYyyyMmDd(b.effectiveFrom);
    const effectiveTo = parseYyyyMmDd(b.effectiveTo);
    const valueAmount = parseMoney(b.valueAmount);
    const currency =
      typeof b.currency === "string" && b.currency.trim() !== "" ? b.currency.trim().slice(0, 10) : "VND";
    const counterpartyRef =
      typeof b.counterpartyRef === "string" ? b.counterpartyRef.trim().slice(0, 200) : "";
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 4000) : "";
    const fileUrl = parseOptionalUrl(b.fileUrl);
    let outboundReceiptId: number | null = null;
    if (b.outboundReceiptId != null && String(b.outboundReceiptId).trim() !== "") {
      const oid = Number(b.outboundReceiptId);
      if (!Number.isFinite(oid) || oid <= 0) throw new AppError(400, "Validation error");
      await assertOutboundReceipt(oid);
      outboundReceiptId = oid;
    }

    try {
      const ins = await pool.query(
        `INSERT INTO contracts (
           contract_code, title, supplier_id, signed_date, effective_from, effective_to,
           value_amount, currency, status, counterparty_ref, note, file_url, outbound_receipt_id
         )
         VALUES ($1, $2, $3, $4::date, $5::date, $6::date, $7, $8, $9, $10, $11, $12, $13)
         RETURNING id, contract_code, title, supplier_id,
           (SELECT name FROM suppliers WHERE id = supplier_id) AS supplier_name,
           signed_date, effective_from, effective_to, value_amount, currency, status,
           counterparty_ref, note, file_url, outbound_receipt_id,
           (SELECT receipt_code FROM outbound_receipts WHERE id = outbound_receipt_id) AS outbound_receipt_code,
           updated_at`,
        [
          contractCode,
          title,
          supplierId,
          signedDate,
          effectiveFrom,
          effectiveTo,
          valueAmount,
          currency,
          status,
          counterpartyRef,
          note,
          fileUrl,
          outboundReceiptId,
        ]
      );
      res.status(201).json(mapContractRow(ins.rows[0] as Row));
    } catch (e: unknown) {
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "Contract code already exists");
      }
      throw e;
    }
  })
);

contractsRouter.put(
  "/:id",
  requirePermission("contract.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) throw new AppError(400, "Validation error");
    const b = req.body as Record<string, unknown>;
    const contractCode = typeof b.contractCode === "string" ? b.contractCode.trim() : "";
    const title = typeof b.title === "string" ? b.title.trim() : "";
    const supplierId = Number(b.supplierId);
    const status = typeof b.status === "string" ? b.status : "";
    if (!contractCode || contractCode.length > 100 || !title || title.length > 500) throw new AppError(400, "Validation error");
    if (!Number.isFinite(supplierId) || supplierId <= 0) throw new AppError(400, "Validation error");
    if (!STATUSES.has(status)) throw new AppError(400, "Validation error");
    await assertSupplier(supplierId);

    const signedDate = parseYyyyMmDd(b.signedDate);
    const effectiveFrom = parseYyyyMmDd(b.effectiveFrom);
    const effectiveTo = parseYyyyMmDd(b.effectiveTo);
    const valueAmount = parseMoney(b.valueAmount);
    const currency =
      typeof b.currency === "string" && b.currency.trim() !== "" ? b.currency.trim().slice(0, 10) : "VND";
    const counterpartyRef =
      typeof b.counterpartyRef === "string" ? b.counterpartyRef.trim().slice(0, 200) : "";
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 4000) : "";
    const fileUrl = parseOptionalUrl(b.fileUrl);
    let outboundReceiptId: number | null = null;
    if (b.outboundReceiptId != null && String(b.outboundReceiptId).trim() !== "") {
      const oid = Number(b.outboundReceiptId);
      if (!Number.isFinite(oid) || oid <= 0) throw new AppError(400, "Validation error");
      await assertOutboundReceipt(oid);
      outboundReceiptId = oid;
    }

    try {
      const u = await pool.query(
        `UPDATE contracts SET
           contract_code = $2, title = $3, supplier_id = $4,
           signed_date = $5::date, effective_from = $6::date, effective_to = $7::date,
           value_amount = $8, currency = $9, status = $10, counterparty_ref = $11, note = $12,
           file_url = $13, outbound_receipt_id = $14, updated_at = NOW()
         WHERE id = $1
         RETURNING id, contract_code, title, supplier_id,
           (SELECT name FROM suppliers WHERE id = supplier_id) AS supplier_name,
           signed_date, effective_from, effective_to, value_amount, currency, status,
           counterparty_ref, note, file_url, outbound_receipt_id,
           (SELECT receipt_code FROM outbound_receipts WHERE id = outbound_receipt_id) AS outbound_receipt_code,
           updated_at`,
        [
          id,
          contractCode,
          title,
          supplierId,
          signedDate,
          effectiveFrom,
          effectiveTo,
          valueAmount,
          currency,
          status,
          counterpartyRef,
          note,
          fileUrl,
          outboundReceiptId,
        ]
      );
      if (u.rowCount === 0) throw new AppError(404, "Not found");
      res.json(mapContractRow(u.rows[0] as Row));
    } catch (e: unknown) {
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "Contract code already exists");
      }
      throw e;
    }
  })
);

contractsRouter.delete(
  "/:id",
  requirePermission("contract.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) throw new AppError(400, "Validation error");
    const d = await pool.query(`DELETE FROM contracts WHERE id = $1`, [id]);
    if (d.rowCount === 0) throw new AppError(404, "Not found");
    res.status(204).end();
  })
);
