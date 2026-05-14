import { Router } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { requirePermission } from "../middleware/requirePermission";

export const dashboardRouter = Router();

dashboardRouter.get(
  "/summary",
  requirePermission("dashboard.read"),
  asyncHandler(async (_req, res) => {
    const inboundStatuses = await pool.query(`SELECT status, COUNT(*)::int AS c FROM inbound_orders GROUP BY status`);
    const outboundOrderStatuses = await pool.query(`SELECT status, COUNT(*)::int AS c FROM outbound_orders GROUP BY status`);
    const outboundReceiptStatuses = await pool.query(`SELECT status, COUNT(*)::int AS c FROM outbound_receipts GROUP BY status`);
    const stockAuditStatuses = await pool.query(`SELECT status, COUNT(*)::int AS c FROM stock_audits GROUP BY status`);
    const receipts = await pool.query(`SELECT status, COUNT(*)::int AS c FROM receipts GROUP BY status`);
    const toMap = (rows: { status: string; c: number }[]): Record<string, number> => {
      const o: Record<string, number> = {};
      for (const r of rows) {
        o[r.status] = r.c;
      }
      return o;
    };
    const receiptMap = toMap(receipts.rows as { status: string; c: number }[]);
    const receiptTotal = Object.values(receiptMap).reduce((a, b) => a + b, 0);
    const outboundReceiptMap = toMap(outboundReceiptStatuses.rows as { status: string; c: number }[]);
    const outboundReceiptTotal = Object.values(outboundReceiptMap).reduce((a, b) => a + b, 0);

    res.json({
      receiptsByStatus: receiptMap,
      receiptTotal,
      inboundOrdersByStatus: toMap(inboundStatuses.rows as { status: string; c: number }[]),
      outboundOrdersByStatus: toMap(outboundOrderStatuses.rows as { status: string; c: number }[]),
      outboundReceiptsByStatus: outboundReceiptMap,
      outboundReceiptTotal,
      stockAuditsByStatus: toMap(stockAuditStatuses.rows as { status: string; c: number }[]),
      catalogSources: (await pool.query(`SELECT COUNT(*)::int AS c FROM catalog_sources`)).rows[0].c as number,
      productGroups: (await pool.query(`SELECT COUNT(*)::int AS c FROM product_groups`)).rows[0].c as number,
    });
  })
);
