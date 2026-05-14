import { Router } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";
import { requirePermission } from "../middleware/requirePermission";

export const reportsRouter = Router();

function parseIsoDate(s: string): string | null {
  const t = s.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  return t;
}

function resolvedOutboundWarehouseSql(): string {
  return `COALESCE(
    (SELECT w.id FROM warehouses w
     WHERE NULLIF(TRIM(ob.warehouse_code), '') IS NOT NULL
       AND NULLIF(TRIM(w.code), '') IS NOT NULL
       AND LOWER(TRIM(w.code)) = LOWER(TRIM(ob.warehouse_code))
     LIMIT 1),
    (SELECT w.id FROM warehouses w
     WHERE LOWER(TRIM(w.name)) = LOWER(TRIM(ob.warehouse_name))
     LIMIT 1)
  )`;
}

/**
 * Tồn theo mặt hàng (products) và kho: nhập tích lũy (phiếu posted) trừ xuất thực (Đã xuất) cộng hoàn (Hoàn hàng).
 */
reportsRouter.get(
  "/stock-balance",
  requirePermission("report.inventory.read"),
  asyncHandler(async (req, res) => {
    const asOf = parseIsoDate(typeof req.query.asOf === "string" ? req.query.asOf : "");
    if (!asOf) throw new AppError(400, "Query asOf (YYYY-MM-DD) is required");
    const whRaw = req.query.warehouseId;
    const warehouseId =
      whRaw === undefined || whRaw === "" || whRaw === null ? null : Number(whRaw);
    if (warehouseId != null && !Number.isFinite(warehouseId)) throw new AppError(400, "Invalid warehouseId");

    const widSql = resolvedOutboundWarehouseSql();

    const r = await pool.query<{
      warehouse_id: number;
      warehouse_name: string;
      warehouse_code: string | null;
      product_id: number;
      product_name: string;
      unit: string;
      qty_in: string;
      qty_out: string;
      on_hand: string;
    }>(
      `WITH inbound AS (
         SELECT r.warehouse_id AS wid, ri.product_id AS pid, SUM(ri.quantity_received)::numeric AS qty_in
         FROM receipt_items ri
         INNER JOIN receipts r ON r.id = ri.receipt_id
         WHERE r.status = 'posted' AND r.document_date <= $1::date
           AND ($2::int IS NULL OR r.warehouse_id = $2::int)
         GROUP BY r.warehouse_id, ri.product_id
       ),
       ob_agg AS (
         SELECT
           (${widSql})::int AS wid,
           CASE WHEN TRIM(obl.code) ~ '^[0-9]+$' THEN TRIM(obl.code)::int ELSE NULL END AS pid,
           SUM(
             CASE WHEN ob.status = 'Đã xuất' THEN obl.quantity::numeric
                  WHEN ob.status = 'Hoàn hàng' THEN -obl.quantity::numeric
                  ELSE 0::numeric END
           )::numeric AS qty_out
         FROM outbound_receipt_lines obl
         INNER JOIN outbound_receipts ob ON ob.id = obl.outbound_receipt_id
         WHERE ob.occurred_at::date <= $1::date
           AND ob.status IN ('Đã xuất', 'Hoàn hàng')
           AND (${widSql}) IS NOT NULL
           AND ($2::int IS NULL OR (${widSql}) = $2::int)
         GROUP BY (${widSql}),
                  CASE WHEN TRIM(obl.code) ~ '^[0-9]+$' THEN TRIM(obl.code)::int ELSE NULL END
       ),
       merged AS (
         SELECT wid, pid, SUM(qty_in)::numeric AS qty_in, SUM(qty_out)::numeric AS qty_out
         FROM (
           SELECT wid, pid, qty_in, 0::numeric AS qty_out FROM inbound
           UNION ALL
           SELECT wid, pid, 0::numeric, qty_out FROM ob_agg WHERE pid IS NOT NULL
         ) u
         GROUP BY wid, pid
       )
       SELECT
         m.wid AS warehouse_id,
         wh.name AS warehouse_name,
         wh.code AS warehouse_code,
         m.pid AS product_id,
         p.name AS product_name,
         p.unit,
         COALESCE(m.qty_in, 0)::text AS qty_in,
         COALESCE(m.qty_out, 0)::text AS qty_out,
         (COALESCE(m.qty_in, 0) - COALESCE(m.qty_out, 0))::text AS on_hand
       FROM merged m
       INNER JOIN warehouses wh ON wh.id = m.wid
       INNER JOIN products p ON p.id = m.pid
       WHERE COALESCE(m.qty_in, 0) <> 0 OR COALESCE(m.qty_out, 0) <> 0
       ORDER BY wh.name, p.name`,
      [asOf, warehouseId]
    );

    res.json({
      asOf,
      warehouseId,
      rows: r.rows.map((row) => ({
        warehouseId: row.warehouse_id,
        warehouseName: row.warehouse_name,
        warehouseCode: row.warehouse_code,
        productId: row.product_id,
        productName: row.product_name,
        unit: row.unit,
        qtyIn: Number(row.qty_in),
        qtyOut: Number(row.qty_out),
        onHand: Number(row.on_hand),
      })),
    });
  })
);

/**
 * XNT: tồn đầu (đến hết ngày trước `from`), nhập/xuất trong kỳ, tồn cuối.
 */
reportsRouter.get(
  "/stock-io",
  requirePermission("report.inventory.read"),
  asyncHandler(async (req, res) => {
    const from = parseIsoDate(typeof req.query.from === "string" ? req.query.from : "");
    const to = parseIsoDate(typeof req.query.to === "string" ? req.query.to : "");
    if (!from || !to) throw new AppError(400, "Query from and to (YYYY-MM-DD) are required");
    if (from > to) throw new AppError(400, "from must be <= to");
    const whRaw = req.query.warehouseId;
    const warehouseId =
      whRaw === undefined || whRaw === "" || whRaw === null ? null : Number(whRaw);
    if (warehouseId != null && !Number.isFinite(warehouseId)) throw new AppError(400, "Invalid warehouseId");

    const openEnd = new Date(from + "T12:00:00Z");
    openEnd.setUTCDate(openEnd.getUTCDate() - 1);
    const asOfOpen = openEnd.toISOString().slice(0, 10);

    const widSql = resolvedOutboundWarehouseSql();

    const r = await pool.query<{
      warehouse_id: number;
      warehouse_name: string;
      warehouse_code: string | null;
      product_id: number;
      product_name: string;
      unit: string;
      opening: string;
      period_in: string;
      period_out: string;
      closing: string;
    }>(
      `WITH params AS (
         SELECT $1::date AS d_from, $2::date AS d_to, $3::int AS wh_filter, $4::date AS d_open_end
       ),
       inbound_daily AS (
         SELECT r.warehouse_id AS wid, ri.product_id AS pid, r.document_date::date AS doc_date, SUM(ri.quantity_received)::numeric AS qty
         FROM receipt_items ri
         INNER JOIN receipts r ON r.id = ri.receipt_id
         CROSS JOIN params p
         WHERE r.status = 'posted'
           AND r.document_date <= p.d_to
           AND (p.wh_filter IS NULL OR r.warehouse_id = p.wh_filter)
         GROUP BY r.warehouse_id, ri.product_id, r.document_date
       ),
       out_moves AS (
         SELECT
           ob.occurred_at::date AS doc_date,
           (${widSql})::int AS wid,
           CASE WHEN TRIM(obl.code) ~ '^[0-9]+$' THEN TRIM(obl.code)::int ELSE NULL END AS pid,
           CASE WHEN ob.status = 'Đã xuất' THEN obl.quantity::numeric
                WHEN ob.status = 'Hoàn hàng' THEN -obl.quantity::numeric
                ELSE 0::numeric END AS qty_signed
         FROM outbound_receipt_lines obl
         INNER JOIN outbound_receipts ob ON ob.id = obl.outbound_receipt_id
         CROSS JOIN params p
         WHERE ob.status IN ('Đã xuất', 'Hoàn hàng')
           AND ob.occurred_at::date <= p.d_to
           AND (${widSql}) IS NOT NULL
           AND (p.wh_filter IS NULL OR (${widSql}) = p.wh_filter)
       ),
       keys AS (
         SELECT DISTINCT wid, pid FROM inbound_daily WHERE pid IS NOT NULL
         UNION
         SELECT DISTINCT wid, pid FROM out_moves WHERE pid IS NOT NULL
       ),
       in_open AS (
         SELECT d.wid, d.pid, SUM(d.qty)::numeric AS qty
         FROM inbound_daily d
         CROSS JOIN params p
         WHERE d.doc_date <= p.d_open_end
         GROUP BY d.wid, d.pid
       ),
       out_open AS (
         SELECT m.wid, m.pid, SUM(m.qty_signed)::numeric AS qty
         FROM out_moves m
         CROSS JOIN params p
         WHERE m.doc_date <= p.d_open_end AND m.pid IS NOT NULL
         GROUP BY m.wid, m.pid
       ),
       in_period AS (
         SELECT d.wid, d.pid, SUM(d.qty)::numeric AS qty
         FROM inbound_daily d
         CROSS JOIN params p
         WHERE d.doc_date >= p.d_from AND d.doc_date <= p.d_to
         GROUP BY d.wid, d.pid
       ),
       out_period AS (
         SELECT m.wid, m.pid, SUM(m.qty_signed)::numeric AS qty
         FROM out_moves m
         CROSS JOIN params p
         WHERE m.doc_date >= p.d_from AND m.doc_date <= p.d_to AND m.pid IS NOT NULL
         GROUP BY m.wid, m.pid
       ),
       merged AS (
         SELECT
           k.wid,
           k.pid,
           COALESCE(io.qty, 0) - COALESCE(oo.qty, 0) AS opening,
           COALESCE(ip.qty, 0) AS period_in,
           COALESCE(op.qty, 0) AS period_out
         FROM keys k
         LEFT JOIN in_open io ON io.wid = k.wid AND io.pid = k.pid
         LEFT JOIN out_open oo ON oo.wid = k.wid AND oo.pid = k.pid
         LEFT JOIN in_period ip ON ip.wid = k.wid AND ip.pid = k.pid
         LEFT JOIN out_period op ON op.wid = k.wid AND op.pid = k.pid
       )
       SELECT
         m.wid AS warehouse_id,
         wh.name AS warehouse_name,
         wh.code AS warehouse_code,
         m.pid AS product_id,
         p.name AS product_name,
         p.unit,
         m.opening::text,
         m.period_in::text,
         m.period_out::text,
         (m.opening + m.period_in - m.period_out)::text AS closing
       FROM merged m
       INNER JOIN warehouses wh ON wh.id = m.wid
       INNER JOIN products p ON p.id = m.pid
       WHERE m.opening <> 0 OR m.period_in <> 0 OR m.period_out <> 0 OR (m.opening + m.period_in - m.period_out) <> 0
       ORDER BY wh.name, p.name`,
      [from, to, warehouseId, asOfOpen]
    );

    res.json({
      from,
      to,
      asOfOpen,
      warehouseId,
      rows: r.rows.map((row) => ({
        warehouseId: row.warehouse_id,
        warehouseName: row.warehouse_name,
        warehouseCode: row.warehouse_code,
        productId: row.product_id,
        productName: row.product_name,
        unit: row.unit,
        opening: Number(row.opening),
        periodIn: Number(row.period_in),
        periodOut: Number(row.period_out),
        closing: Number(row.closing),
      })),
    });
  })
);
