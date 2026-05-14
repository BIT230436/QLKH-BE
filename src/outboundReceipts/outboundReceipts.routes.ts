import { Router, type Request } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";
import { requirePermission } from "../middleware/requirePermission";
import { insertBusinessAuditIfAvailable } from "../shared/audit/businessAuditLog";
import { shouldApplyOutboundReceiptTransition } from "../shared/domain/statusTransitions";

export const outboundReceiptsRouter = Router();

function requestActor(req: Request): string {
  const a = req.auth;
  if (!a) return "system";
  return (a.displayName && a.displayName.trim()) || a.username || "system";
}

async function patchOutboundReceiptStatus(id: number, action: string, to: string, actorLabel: string): Promise<void> {
  const cur = await pool.query<{ status: string }>(`SELECT status FROM outbound_receipts WHERE id = $1`, [id]);
  if (cur.rowCount === 0) throw new AppError(404, "Not found");
  const from = cur.rows[0].status;
  if (!shouldApplyOutboundReceiptTransition(from, action, to)) return;
  await pool.query(`UPDATE outbound_receipts SET status = $2 WHERE id = $1`, [id, to]);
  await insertBusinessAuditIfAvailable(pool, {
    actorLabel,
    entityType: "outbound_receipt",
    entityId: id,
    action,
    fromStatus: from,
    toStatus: to,
  });
}

outboundReceiptsRouter.get(
  "/",
  requirePermission("outbound.receipt.read"),
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === "string" ? req.query.scope : "ncc";
    if (scope !== "ncc" && scope !== "internal" && scope !== "nvbh") throw new AppError(400, "Validation error");
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const fromDate = typeof req.query.fromDate === "string" ? req.query.fromDate : "";
    const toDate = typeof req.query.toDate === "string" ? req.query.toDate : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const r = await pool.query(
      `SELECT id, receipt_code, counterparty_label, total_amount, occurred_at, status
       FROM outbound_receipts
       WHERE scope = $1
         AND ($2::text = '' OR status = $2)
         AND ($3::text = '' OR occurred_at::date >= $3::date)
         AND ($4::text = '' OR occurred_at::date <= $4::date)
         AND (
           $5::text = ''
           OR receipt_code ILIKE '%' || $5 || '%'
           OR counterparty_label ILIKE '%' || $5 || '%'
         )
       ORDER BY occurred_at DESC`,
      [scope, status, fromDate, toDate, search]
    );
    res.json(
      r.rows.map((x) => ({
        id: x.id as number,
        code: x.receipt_code as string,
        source: x.counterparty_label as string,
        amount: Number(x.total_amount),
        at: new Date(x.occurred_at as string).toISOString(),
        status: x.status as string,
      }))
    );
  })
);

outboundReceiptsRouter.get(
  "/:id",
  requirePermission("outbound.receipt.read"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const o = await pool.query(
      `SELECT id, receipt_code, scope, counterparty_label, total_amount, occurred_at, status,
              source_code, phone, address, inbound_receipt_ref, warehouse_name, warehouse_code,
              reason, contract_summary, created_by, created_at
       FROM outbound_receipts WHERE id = $1`,
      [id]
    );
    if (o.rowCount === 0) throw new AppError(404, "Not found");
    const row = o.rows[0];
    const lines = await pool.query(
      `SELECT name, code, unit, unit_price, quantity, discount_pct, subtotal
       FROM outbound_receipt_lines WHERE outbound_receipt_id = $1 ORDER BY line_no`,
      [id]
    );
    res.json({
      id: row.id as number,
      listCode: row.receipt_code as string,
      listSource: row.counterparty_label as string,
      listAmount: Number(row.total_amount),
      listAt: new Date(row.occurred_at as string).toISOString(),
      listStatus: row.status as string,
      sourceCode: row.source_code as string,
      phone: row.phone as string,
      address: row.address as string,
      receiptCode: row.inbound_receipt_ref as string,
      warehouseName: row.warehouse_name as string,
      warehouseCode: row.warehouse_code as string,
      reason: row.reason as string,
      contractSummary: row.contract_summary as string,
      createdBy: row.created_by as string,
      createdAt: new Date(row.created_at as string).toISOString(),
      scope: row.scope as string,
      lines: lines.rows.map((l) => ({
        name: l.name as string,
        code: l.code as string,
        unit: l.unit as string,
        unitPrice: Number(l.unit_price),
        quantity: Number(l.quantity),
        discountPct: Number(l.discount_pct),
        subtotal: Number(l.subtotal),
      })),
    });
  })
);

outboundReceiptsRouter.post(
  "/",
  requirePermission("outbound.receipt.write"),
  asyncHandler(async (req, res) => {
    const receiptCode = typeof req.body?.receiptCode === "string" ? req.body.receiptCode.trim() : "";
    const scope = typeof req.body?.scope === "string" ? req.body.scope : "ncc";
    if (scope !== "ncc" && scope !== "internal" && scope !== "nvbh") throw new AppError(400, "Validation error");
    const counterpartyLabel = typeof req.body?.counterpartyLabel === "string" ? req.body.counterpartyLabel.trim() : "";
    const occurredAt = typeof req.body?.occurredAt === "string" ? req.body.occurredAt : new Date().toISOString();
    const sourceCode = typeof req.body?.sourceCode === "string" ? req.body.sourceCode : "";
    const phone = typeof req.body?.phone === "string" ? req.body.phone : "";
    const address = typeof req.body?.address === "string" ? req.body.address : "";
    const inboundReceiptRef = typeof req.body?.inboundReceiptRef === "string" ? req.body.inboundReceiptRef : "";
    const warehouseName = typeof req.body?.warehouseName === "string" ? req.body.warehouseName : "";
    const warehouseCode = typeof req.body?.warehouseCode === "string" ? req.body.warehouseCode : "";
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const contractSummary = typeof req.body?.contractSummary === "string" ? req.body.contractSummary : "";
    const createdBy = typeof req.body?.createdBy === "string" ? req.body.createdBy : (req.auth?.displayName ?? "");
    const linesIn = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!receiptCode || !counterpartyLabel || linesIn.length === 0) {
      throw new AppError(400, "Validation error");
    }
    let total = 0;
    const lines: Array<{
      name: string;
      code: string;
      unit: string;
      unit_price: number;
      quantity: number;
      discount_pct: number;
      subtotal: number;
    }> = [];
    for (const raw of linesIn as Record<string, unknown>[]) {
      const name = typeof raw.name === "string" ? raw.name : "";
      const code = typeof raw.code === "string" ? raw.code : "";
      const unit = typeof raw.unit === "string" ? raw.unit : "";
      const unitPrice = Number(raw.unitPrice);
      const quantity = Number(raw.quantity);
      const discountPct = raw.discountPct != null ? Number(raw.discountPct) : 0;
      const subtotal = Number(raw.subtotal);
      if (!name || !unit || !Number.isFinite(unitPrice) || !Number.isFinite(quantity) || !Number.isFinite(subtotal)) {
        throw new AppError(400, "Validation error");
      }
      total += subtotal;
      lines.push({ name, code, unit, unit_price: unitPrice, quantity, discount_pct: discountPct, subtotal });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const ins = await client.query(
        `INSERT INTO outbound_receipts (
           receipt_code, scope, counterparty_label, total_amount, occurred_at, status,
           source_code, phone, address, inbound_receipt_ref, warehouse_name, warehouse_code,
           reason, contract_summary, created_by
         ) VALUES ($1,$2,$3,$4,$5,'Chờ duyệt',$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING id`,
        [
          receiptCode,
          scope,
          counterpartyLabel,
          total,
          occurredAt,
          sourceCode,
          phone,
          address,
          inboundReceiptRef,
          warehouseName,
          warehouseCode,
          reason,
          contractSummary,
          createdBy || "system",
        ]
      );
      const newId = ins.rows[0].id as number;
      for (let i = 0; i < lines.length; i += 1) {
        const ln = lines[i];
        if (!ln) continue;
        await client.query(
          `INSERT INTO outbound_receipt_lines (outbound_receipt_id, line_no, name, code, unit, unit_price, quantity, discount_pct, subtotal)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [newId, i + 1, ln.name, ln.code, ln.unit, ln.unit_price, ln.quantity, ln.discount_pct, ln.subtotal]
        );
      }
      await client.query("COMMIT");
      res.status(201).json({ id: newId });
    } catch (e: unknown) {
      await client.query("ROLLBACK");
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "Receipt code already exists");
      }
      throw e;
    } finally {
      client.release();
    }
  })
);

outboundReceiptsRouter.post(
  "/:id/approve",
  requirePermission("outbound.receipt.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundReceiptStatus(id, "approve", "Đã duyệt", requestActor(req));
    res.json({ ok: true });
  })
);

outboundReceiptsRouter.post(
  "/:id/reject",
  requirePermission("outbound.receipt.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundReceiptStatus(id, "reject", "Từ chối", requestActor(req));
    res.json({ ok: true });
  })
);

outboundReceiptsRouter.post(
  "/:id/mark-shipped",
  requirePermission("outbound.receipt.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundReceiptStatus(id, "mark-shipped", "Đã xuất", requestActor(req));
    res.json({ ok: true });
  })
);

outboundReceiptsRouter.post(
  "/:id/mark-returned",
  requirePermission("outbound.receipt.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundReceiptStatus(id, "mark-returned", "Hoàn hàng", requestActor(req));
    res.json({ ok: true });
  })
);

outboundReceiptsRouter.delete(
  "/:id",
  requirePermission("outbound.receipt.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const cur = await pool.query<{ status: string }>(`SELECT status FROM outbound_receipts WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new AppError(404, "Not found");
    const st = cur.rows[0].status;
    if (st !== "Chờ duyệt" && st !== "Từ chối") {
      throw new AppError(409, "Cannot delete receipt in current status");
    }
    await pool.query(`DELETE FROM outbound_receipts WHERE id = $1`, [id]);
    res.status(204).end();
  })
);
