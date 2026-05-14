import { Router, type Request } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";
import { requirePermission } from "../middleware/requirePermission";
import { insertBusinessAuditIfAvailable } from "../shared/audit/businessAuditLog";
import { shouldApplyInboundOrderTransition } from "../shared/domain/statusTransitions";
import { insertUserNotification } from "../notifications/notification.repository";

export const inboundOrdersRouter = Router();

function requestActor(req: Request): string {
  const a = req.auth;
  if (!a) return "system";
  return (a.displayName && a.displayName.trim()) || a.username || "system";
}

inboundOrdersRouter.get(
  "/",
  requirePermission("inbound.order.read"),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const fromDate = typeof req.query.fromDate === "string" ? req.query.fromDate : "";
    const toDate = typeof req.query.toDate === "string" ? req.query.toDate : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const orderCode = typeof req.query.orderCode === "string" ? req.query.orderCode.trim() : "";
    const sourceDept = typeof req.query.sourceDept === "string" ? req.query.sourceDept.trim() : "";
    const destWarehouse = typeof req.query.destWarehouse === "string" ? req.query.destWarehouse.trim() : "";
    const r = await pool.query(
      `SELECT id, order_code, source_dept, dest_warehouse_name, total_amount, occurred_at, status
       FROM inbound_orders
       WHERE ($1::text = '' OR status = $1)
         AND ($2::text = '' OR occurred_at::date >= $2::date)
         AND ($3::text = '' OR occurred_at::date <= $3::date)
         AND (
           $4::text = ''
           OR order_code ILIKE '%' || $4 || '%'
           OR source_dept ILIKE '%' || $4 || '%'
           OR dest_warehouse_name ILIKE '%' || $4 || '%'
         )
         AND ($5::text = '' OR order_code ILIKE '%' || $5 || '%')
         AND ($6::text = '' OR source_dept ILIKE '%' || $6 || '%')
         AND ($7::text = '' OR dest_warehouse_name ILIKE '%' || $7 || '%')
       ORDER BY occurred_at DESC`,
      [status, fromDate, toDate, search, orderCode, sourceDept, destWarehouse]
    );
    res.json(
      r.rows.map((x) => ({
        id: x.id as number,
        orderCode: x.order_code as string,
        sourceDept: x.source_dept as string,
        destWarehouse: x.dest_warehouse_name as string,
        amount: Number(x.total_amount),
        at: new Date(x.occurred_at as string).toISOString(),
        status: x.status as string,
      }))
    );
  })
);

inboundOrdersRouter.get(
  "/:id",
  requirePermission("inbound.order.read"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const o = await pool.query(
      `SELECT o.id, o.order_code, o.source_dept, o.source_code, o.dest_warehouse_name, o.total_amount, o.occurred_at, o.status,
              o.need_by_date, o.phone, o.address, o.reason, o.approval_note, o.evidence_note, o.created_by, o.created_at,
              COALESCE(w.code, '') AS dest_warehouse_code
       FROM inbound_orders o
       LEFT JOIN warehouses w ON w.id = o.warehouse_id
       WHERE o.id = $1`,
      [id]
    );
    if (o.rowCount === 0) throw new AppError(404, "Not found");
    const row = o.rows[0];
    const lines = await pool.query(
      `SELECT name, code, unit, unit_price, quantity, discount_pct, subtotal
       FROM inbound_order_lines WHERE inbound_order_id = $1 ORDER BY line_no`,
      [id]
    );
    const needBy = row.need_by_date ? new Date(row.need_by_date as string).toISOString().slice(0, 10) : "";
    res.json({
      id: row.id as number,
      orderCode: row.order_code as string,
      sourceDept: row.source_dept as string,
      sourceCode: row.source_code as string,
      destWarehouse: row.dest_warehouse_name as string,
      destWhCode: row.dest_warehouse_code as string,
      listAmount: Number(row.total_amount),
      listAt: new Date(row.occurred_at as string).toISOString(),
      listStatus: row.status as string,
      needByDate: needBy,
      phone: row.phone as string,
      address: row.address as string,
      reason: row.reason as string,
      approvalNote: row.approval_note as string,
      evidenceNote: row.evidence_note as string,
      createdBy: row.created_by as string,
      createdAt: new Date(row.created_at as string).toISOString(),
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

inboundOrdersRouter.post(
  "/",
  requirePermission("inbound.order.write"),
  asyncHandler(async (req, res) => {
    const orderCode = typeof req.body?.orderCode === "string" ? req.body.orderCode.trim() : "";
    const sourceDept = typeof req.body?.sourceDept === "string" ? req.body.sourceDept.trim() : "";
    const sourceCode = typeof req.body?.sourceCode === "string" ? req.body.sourceCode.trim() : "";
    const destWarehouse = typeof req.body?.destWarehouse === "string" ? req.body.destWarehouse.trim() : "";
    const warehouseId = req.body?.warehouseId != null ? Number(req.body.warehouseId) : null;
    const listAt = typeof req.body?.listAt === "string" ? req.body.listAt : new Date().toISOString();
    const needByDate = typeof req.body?.needByDate === "string" ? req.body.needByDate : null;
    const phone = typeof req.body?.phone === "string" ? req.body.phone : "";
    const address = typeof req.body?.address === "string" ? req.body.address : "";
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const approvalNote = typeof req.body?.approvalNote === "string" ? req.body.approvalNote : "";
    const evidenceNote = typeof req.body?.evidenceNote === "string" ? req.body.evidenceNote : "";
    const createdBy = typeof req.body?.createdBy === "string" ? req.body.createdBy : (req.auth?.displayName ?? "");
    const linesIn = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!orderCode || !sourceDept || !destWarehouse || linesIn.length === 0) {
      throw new AppError(400, "Validation error");
    }
    let lineNo = 0;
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
      lineNo += 1;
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
        `INSERT INTO inbound_orders (
           order_code, source_dept, source_code, warehouse_id, dest_warehouse_name, total_amount, occurred_at, status,
           need_by_date, phone, address, reason, approval_note, evidence_note, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Chờ duyệt',$8,$9,$10,$11,$12,$13,$14)
         RETURNING id`,
        [
          orderCode,
          sourceDept,
          sourceCode,
          Number.isFinite(warehouseId as number) ? warehouseId : null,
          destWarehouse,
          total,
          listAt,
          needByDate,
          phone,
          address,
          reason,
          approvalNote,
          evidenceNote,
          createdBy || "system",
        ]
      );
      const newId = ins.rows[0].id as number;
      for (let i = 0; i < lines.length; i += 1) {
        const ln = lines[i];
        if (!ln) continue;
        await client.query(
          `INSERT INTO inbound_order_lines (inbound_order_id, line_no, name, code, unit, unit_price, quantity, discount_pct, subtotal)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [newId, i + 1, ln.name, ln.code, ln.unit, ln.unit_price, ln.quantity, ln.discount_pct, ln.subtotal]
        );
      }
      await client.query("COMMIT");
      const actorId = req.auth?.id;
      if (Number.isFinite(actorId) && (actorId as number) > 0) {
        void insertUserNotification(pool, {
          userId: actorId as number,
          kind: "success",
          title: "Đã tạo lệnh nhập kho",
          body: `Mã ${orderCode} — trạng thái Chờ duyệt.`,
          linkPath: "inbound-orders",
        }).catch(() => undefined);
      }
      res.status(201).json({ id: newId });
    } catch (e: unknown) {
      await client.query("ROLLBACK");
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "Order code already exists");
      }
      throw e;
    } finally {
      client.release();
    }
  })
);

async function patchInboundStatus(id: number, action: string, to: string, actorLabel: string): Promise<void> {
  const cur = await pool.query<{ status: string }>(`SELECT status FROM inbound_orders WHERE id = $1`, [id]);
  if (cur.rowCount === 0) throw new AppError(404, "Not found");
  const from = cur.rows[0].status;
  if (!shouldApplyInboundOrderTransition(from, action, to)) return;
  await pool.query(`UPDATE inbound_orders SET status = $2 WHERE id = $1`, [id, to]);
  await insertBusinessAuditIfAvailable(pool, {
    actorLabel,
    entityType: "inbound_order",
    entityId: id,
    action,
    fromStatus: from,
    toStatus: to,
  });
}

inboundOrdersRouter.post(
  "/:id/approve",
  requirePermission("inbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchInboundStatus(id, "approve", "Đã duyệt", requestActor(req));
    res.json({ ok: true });
  })
);

inboundOrdersRouter.post(
  "/:id/reject",
  requirePermission("inbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchInboundStatus(id, "reject", "Từ chối", requestActor(req));
    res.json({ ok: true });
  })
);

inboundOrdersRouter.post(
  "/:id/start-receiving",
  requirePermission("inbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchInboundStatus(id, "start-receiving", "Đang nhập", requestActor(req));
    res.json({ ok: true });
  })
);

inboundOrdersRouter.post(
  "/:id/complete",
  requirePermission("inbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchInboundStatus(id, "complete", "Hoàn thành", requestActor(req));
    res.json({ ok: true });
  })
);

inboundOrdersRouter.delete(
  "/:id",
  requirePermission("inbound.order.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const cur = await pool.query<{ status: string }>(`SELECT status FROM inbound_orders WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new AppError(404, "Not found");
    const st = cur.rows[0].status;
    if (st !== "Chờ duyệt" && st !== "Từ chối") {
      throw new AppError(409, "Cannot delete order in current status");
    }
    await pool.query(`DELETE FROM inbound_orders WHERE id = $1`, [id]);
    res.status(204).end();
  })
);
