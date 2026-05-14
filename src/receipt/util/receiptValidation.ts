import type { CreateReceiptAttachmentInput, CreateReceiptInput } from "../dto/receipt.dto";
import { AppError } from "../../shared/types/errors";

const RECEIPT_CODE_MAX = 100;
const MAX_LINE_ITEMS = 200;
const NOTE_MAX = 2000;
const MAX_ATTACHMENTS = 20;
const ATTACH_URL_MAX = 2048;

function throwValidation(): never {
  throw new AppError(400, "Validation error");
}

function coerceFinitePositiveNumber(value: unknown, allowIntOnly: boolean): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    if (allowIntOnly && !Number.isInteger(value)) return null;
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (allowIntOnly && !Number.isInteger(n)) return null;
    return n;
  }
  return null;
}

function coercePositiveInt(value: unknown): number | null {
  const n = coerceFinitePositiveNumber(value, true);
  if (n === null) return null;
  if (n > Number.MAX_SAFE_INTEGER) return null;
  return n;
}

function coerceNonNegativeInt(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return null;
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
    return n;
  }
  return null;
}

function coerceQuantity(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
  }
  return null;
}

function parseOptionalTrimmed(value: unknown, maxLen: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throwValidation();
  const t = value.trim();
  if (t === "") return undefined;
  if (t.length > maxLen) throwValidation();
  return t;
}

/** YYYY-MM-DD, kiểm tra tồn tại trên lịch */
function parseDocumentDate(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") throwValidation();
  const s = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throwValidation();
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throwValidation();
  }
  return s;
}

function parseOptionalDate(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return parseDocumentDate(value);
}

function parseAttachments(value: unknown): CreateReceiptAttachmentInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throwValidation();
  if (value.length > MAX_ATTACHMENTS) throwValidation();
  const out: CreateReceiptAttachmentInput[] = [];
  for (const row of value) {
    if (row === null || typeof row !== "object") throwValidation();
    const a = row as Record<string, unknown>;
    const urlRaw = a.file_url;
    if (typeof urlRaw !== "string" || urlRaw.trim() === "") throwValidation();
    const u = urlRaw.trim();
    if (u.length > ATTACH_URL_MAX) throwValidation();
    try {
      const parsed = new URL(u);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throwValidation();
    } catch {
      throwValidation();
    }
    let label: string | undefined;
    if (a.label !== undefined && a.label !== null) {
      if (typeof a.label !== "string") throwValidation();
      const t = a.label.trim();
      if (t.length > 255) throwValidation();
      label = t === "" ? undefined : t;
    }
    out.push({ file_url: u, label });
  }
  return out;
}

export function parseCreateReceiptPayload(body: unknown): CreateReceiptInput {
  if (body === null || typeof body !== "object") throwValidation();

  const o = body as Record<string, unknown>;
  const receipt_code = o.receipt_code;
  const supplier_id = o.supplier_id;
  const warehouse_id = o.warehouse_id;
  const document_date = o.document_date;
  const items = o.items;

  if (typeof receipt_code !== "string" || receipt_code.trim() === "") throwValidation();
  const code = receipt_code.trim();
  if (code.length > RECEIPT_CODE_MAX) throwValidation();

  const supId = coercePositiveInt(supplier_id);
  if (supId === null) throwValidation();

  const whId = coercePositiveInt(warehouse_id);
  if (whId === null) throwValidation();

  const docDate = parseDocumentDate(document_date);

  const org_unit = parseOptionalTrimmed(o.org_unit, 255);
  const department = parseOptionalTrimmed(o.department, 255);
  const debit_account = parseOptionalTrimmed(o.debit_account, 32);
  const credit_account = parseOptionalTrimmed(o.credit_account, 32);
  const deliverer_name = parseOptionalTrimmed(o.deliverer_name, 255);
  const source_doc_no = parseOptionalTrimmed(o.source_doc_no, 100);
  const source_doc_date = o.source_doc_date !== undefined && o.source_doc_date !== null && String(o.source_doc_date).trim() !== ""
    ? parseOptionalDate(o.source_doc_date)
    : undefined;
  const source_doc_issuer = parseOptionalTrimmed(o.source_doc_issuer, 255);
  const source_doc_note = parseOptionalTrimmed(o.source_doc_note, NOTE_MAX);

  let attached = 0;
  if (o.attached_original_count !== undefined && o.attached_original_count !== null) {
    const a = coerceNonNegativeInt(o.attached_original_count);
    if (a === null) throwValidation();
    attached = a;
  }

  if (!Array.isArray(items) || items.length === 0) throwValidation();
  if (items.length > MAX_LINE_ITEMS) throwValidation();

  const parsedItems: CreateReceiptInput["items"] = [];

  for (const row of items) {
    if (row === null || typeof row !== "object") throwValidation();
    const it = row as Record<string, unknown>;

    const productId = coercePositiveInt(it.product_id);
    if (productId === null) throwValidation();

    const qDocRaw = coerceQuantity(it.quantity_per_doc);
    const qRecRaw = coerceQuantity(it.quantity_received);
    const qLegacy = coerceQuantity(it.quantity);

    let quantity_per_doc: number;
    let quantity_received: number;
    if (qDocRaw !== null && qRecRaw !== null) {
      quantity_per_doc = qDocRaw;
      quantity_received = qRecRaw;
    } else if (qLegacy !== null) {
      quantity_per_doc = qLegacy;
      quantity_received = qLegacy;
    } else {
      throwValidation();
    }

    const unit_price = coerceFinitePositiveNumber(it.unit_price, false);
    if (unit_price === null) throwValidation();

    parsedItems.push({
      product_id: productId,
      quantity_per_doc,
      quantity_received,
      unit_price,
    });
  }

  let status: "draft" | "posted" = "posted";
  if (o.status !== undefined && o.status !== null) {
    if (o.status !== "draft" && o.status !== "posted") throwValidation();
    status = o.status;
  }

  const attachments = parseAttachments(o.attachments);

  return {
    receipt_code: code,
    supplier_id: supId,
    warehouse_id: whId,
    document_date: docDate,
    org_unit,
    department,
    debit_account,
    credit_account,
    deliverer_name,
    source_doc_no,
    source_doc_date,
    source_doc_issuer,
    source_doc_note,
    attached_original_count: attached,
    status,
    attachments,
    items: parsedItems,
  };
}
