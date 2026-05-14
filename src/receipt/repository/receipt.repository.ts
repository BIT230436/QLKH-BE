import type { PoolClient } from "pg";
import type { ReceiptAttachmentRow, ReceiptItemRow, ReceiptRow } from "../entity/receipt.entity";
import type { CreateReceiptInput } from "../dto/receipt.dto";
import type { ReceiptListFilters, ReceiptListResult } from "../dto/receiptList";
import { pool } from "../../config/database";
import { lineSubtotalMoney, sumLineSubtotals } from "../../shared/utils/money";

export type ReceiptListRow = ReceiptRow & { supplier_name: string; warehouse_name: string };

export type ReceiptDetail = {
  receipt: ReceiptRow & { supplier_name: string; warehouse_name: string };
  items: (ReceiptItemRow & { product_name: string; product_unit: string })[];
  attachments: ReceiptAttachmentRow[];
};

const receiptSelectList = `r.id, r.receipt_code, r.supplier_id, r.warehouse_id,
              r.document_date::text AS document_date,
              r.org_unit, r.department, r.debit_account, r.credit_account,
              r.deliverer_name, r.source_doc_no, r.source_doc_date::text AS source_doc_date,
              r.source_doc_issuer, r.source_doc_note,
              r.attached_original_count, r.status,
              r.created_at, r.total_amount::text AS total_amount,
              s.name AS supplier_name, w.name AS warehouse_name`;

function buildFilterSql(
  filters: ReceiptListFilters
): { extraWhere: string; params: unknown[] } {
  const params: unknown[] = [];
  const parts: string[] = [];
  let i = 1;
  if (filters.from_date) {
    parts.push(`r.document_date >= $${i}::date`);
    params.push(filters.from_date);
    i += 1;
  }
  if (filters.to_date) {
    parts.push(`r.document_date <= $${i}::date`);
    params.push(filters.to_date);
    i += 1;
  }
  if (filters.warehouse_id !== undefined) {
    parts.push(`r.warehouse_id = $${i}`);
    params.push(filters.warehouse_id);
    i += 1;
  }
  if (filters.supplier_id !== undefined) {
    parts.push(`r.supplier_id = $${i}`);
    params.push(filters.supplier_id);
    i += 1;
  }
  if (filters.receipt_code) {
    parts.push(`r.receipt_code ILIKE $${i}`);
    params.push(`%${filters.receipt_code}%`);
    i += 1;
  }
  if (filters.status) {
    parts.push(`r.status = $${i}`);
    params.push(filters.status);
    i += 1;
  }
  const extraWhere = parts.length ? ` AND ${parts.join(" AND ")}` : "";
  return { extraWhere, params };
}

export const receiptRepository = {
  async countReceipts(filters: ReceiptListFilters): Promise<number> {
    const { extraWhere, params } = buildFilterSql(filters);
    const { rows } = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c
         FROM receipts r
         INNER JOIN suppliers s ON s.id = r.supplier_id
         INNER JOIN warehouses w ON w.id = r.warehouse_id
         WHERE 1 = 1${extraWhere}`,
      params
    );
    return Number(rows[0]?.c ?? 0);
  },

  /** Tổng số phiếu và tổng thành tiền theo cùng bộ lọc danh sách (báo cáo). */
  async aggregateReceiptTotals(
    filters: ReceiptListFilters
  ): Promise<{ totalCount: number; sumTotalAmount: string }> {
    const { extraWhere, params } = buildFilterSql(filters);
    const { rows } = await pool.query<{ c: string; s: string }>(
      `SELECT COUNT(*)::text AS c, COALESCE(SUM(r.total_amount), 0)::text AS s
         FROM receipts r
         INNER JOIN suppliers s ON s.id = r.supplier_id
         INNER JOIN warehouses w ON w.id = r.warehouse_id
         WHERE 1 = 1${extraWhere}`,
      params
    );
    return {
      totalCount: Number(rows[0]?.c ?? 0),
      sumTotalAmount: rows[0]?.s ?? "0",
    };
  },

  async searchReceipts(
    filters: ReceiptListFilters,
    page: number,
    pageSize: number
  ): Promise<ReceiptListResult<ReceiptListRow>> {
    const { extraWhere, params } = buildFilterSql(filters);
    const offset = (page - 1) * pageSize;
    const limitParam = params.length + 1;
    const offsetParam = params.length + 2;
    const { rows } = await pool.query<ReceiptListRow>(
      `SELECT ${receiptSelectList}
         FROM receipts r
         INNER JOIN suppliers s ON s.id = r.supplier_id
         INNER JOIN warehouses w ON w.id = r.warehouse_id
         WHERE 1 = 1${extraWhere}
         ORDER BY r.id DESC
         LIMIT $${limitParam} OFFSET $${offsetParam}`,
      [...params, pageSize, offset]
    );
    const total = await receiptRepository.countReceipts(filters);
    return { items: rows, total, page, pageSize };
  },

  async getReceiptById(id: number): Promise<ReceiptDetail | null> {
    const r = await pool.query<ReceiptRow & { supplier_name: string; warehouse_name: string }>(
      `SELECT ${receiptSelectList}
         FROM receipts r
         INNER JOIN suppliers s ON s.id = r.supplier_id
         INNER JOIN warehouses w ON w.id = r.warehouse_id
         WHERE r.id = $1`,
      [id]
    );
    const receipt = r.rows[0];
    if (!receipt) return null;

    const it = await pool.query<ReceiptItemRow & { product_name: string; product_unit: string }>(
      `SELECT ri.id, ri.receipt_id, ri.product_id,
              ri.quantity_per_doc::text AS quantity_per_doc,
              ri.quantity_received::text AS quantity_received,
              ri.unit_price::text AS unit_price, ri.subtotal::text AS subtotal,
              p.name AS product_name, p.unit AS product_unit
         FROM receipt_items ri
         INNER JOIN products p ON p.id = ri.product_id
         WHERE ri.receipt_id = $1
         ORDER BY ri.id ASC`,
      [id]
    );

    const att = await pool.query<ReceiptAttachmentRow>(
      `SELECT id, receipt_id, label, file_url, sort_order
         FROM receipt_attachments
         WHERE receipt_id = $1
         ORDER BY sort_order ASC, id ASC`,
      [id]
    );

    return { receipt, items: it.rows, attachments: att.rows };
  },

  async createReceiptWithItems(input: CreateReceiptInput): Promise<number> {
    const client: PoolClient = await pool.connect();
    try {
      await client.query("BEGIN");

      const totalAmount = sumLineSubtotals(input.items);
      const status = input.status ?? "posted";

      const inserted = await client.query<{ id: number }>(
        `INSERT INTO receipts (
           receipt_code, supplier_id, warehouse_id, document_date,
           org_unit, department, debit_account, credit_account,
           deliverer_name, source_doc_no, source_doc_date, source_doc_issuer, source_doc_note,
           attached_original_count, status, total_amount
         ) VALUES (
           $1, $2, $3, $4::date,
           $5, $6, $7, $8,
           $9, $10, $11::date, $12, $13,
           $14, $15, $16::numeric
         )
         RETURNING id`,
        [
          input.receipt_code,
          input.supplier_id,
          input.warehouse_id,
          input.document_date,
          input.org_unit ?? null,
          input.department ?? null,
          input.debit_account ?? null,
          input.credit_account ?? null,
          input.deliverer_name ?? null,
          input.source_doc_no ?? null,
          input.source_doc_date ?? null,
          input.source_doc_issuer ?? null,
          input.source_doc_note ?? null,
          input.attached_original_count ?? 0,
          status,
          totalAmount,
        ]
      );
      const receiptId = inserted.rows[0]?.id;
      if (receiptId === undefined) {
        throw new Error("Failed to create receipt row");
      }

      for (const line of input.items) {
        const subtotal = lineSubtotalMoney(line.quantity_received, line.unit_price);
        await client.query(
          `INSERT INTO receipt_items (
             receipt_id, product_id, quantity_per_doc, quantity_received, unit_price, subtotal
           ) VALUES ($1, $2, $3::numeric, $4::numeric, $5::numeric, $6::numeric)`,
          [
            receiptId,
            line.product_id,
            line.quantity_per_doc,
            line.quantity_received,
            line.unit_price,
            subtotal,
          ]
        );
      }

      const atts = input.attachments ?? [];
      for (let idx = 0; idx < atts.length; idx += 1) {
        const a = atts[idx];
        await client.query(
          `INSERT INTO receipt_attachments (receipt_id, label, file_url, sort_order)
           VALUES ($1, $2, $3, $4)`,
          [receiptId, a.label ?? null, a.file_url, idx]
        );
      }

      await client.query("COMMIT");
      return receiptId;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  },

  /** Xác nhận phiếu nháp → posted */
  async confirmReceipt(id: number): Promise<"ok" | "not_found" | "already_posted"> {
    const u = await pool.query<{ id: number }>(
      `UPDATE receipts SET status = 'posted' WHERE id = $1 AND status = 'draft' RETURNING id`,
      [id]
    );
    if (u.rowCount && u.rowCount > 0) return "ok";
    const ex = await pool.query<{ status: string }>(
      `SELECT status FROM receipts WHERE id = $1`,
      [id]
    );
    if (ex.rows.length === 0) return "not_found";
    return "already_posted";
  },

  /** Chỉ xóa phiếu trạng thái nháp (cascade receipt_items, receipt_attachments). */
  async deleteReceipt(id: number): Promise<"ok" | "not_found" | "not_draft"> {
    const del = await pool.query<{ id: number }>(
      `DELETE FROM receipts WHERE id = $1 AND status = 'draft' RETURNING id`,
      [id]
    );
    if (del.rowCount && del.rowCount > 0) return "ok";
    const ex = await pool.query<{ id: number }>(`SELECT id FROM receipts WHERE id = $1`, [id]);
    if (ex.rows.length === 0) return "not_found";
    return "not_draft";
  },
};
