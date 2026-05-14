import { Router, type Request } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";
import { requirePermission } from "../middleware/requirePermission";
import { insertBusinessAuditIfAvailable } from "../shared/audit/businessAuditLog";
import { shouldApplyOutboundOrderTransition } from "../shared/domain/statusTransitions";

export const outboundOrdersRouter = Router();

function requestActor(req: Request): string {
  const a = req.auth;
  if (!a) return "system";
  return (a.displayName && a.displayName.trim()) || a.username || "system";
}

async function patchOutboundOrderStatus(id: number, action: string, to: string, actorLabel: string): Promise<void> {
  const cur = await pool.query<{ status: string }>(`SELECT status FROM outbound_orders WHERE id = $1`, [id]);
  if (cur.rowCount === 0) throw new AppError(404, "Not found");
  const from = cur.rows[0].status;
  if (!shouldApplyOutboundOrderTransition(from, action, to)) return;
  await pool.query(`UPDATE outbound_orders SET status = $2 WHERE id = $1`, [id, to]);
  await insertBusinessAuditIfAvailable(pool, {
    actorLabel,
    entityType: "outbound_order",
    entityId: id,
    action,
    fromStatus: from,
    toStatus: to,
  });
}

outboundOrdersRouter.get(
  "/",
  requirePermission("outbound.order.read"),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const fromDate = typeof req.query.fromDate === "string" ? req.query.fromDate : "";
    const toDate = typeof req.query.toDate === "string" ? req.query.toDate : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const orderCode = typeof req.query.orderCode === "string" ? req.query.orderCode.trim() : "";
    const destDept = typeof req.query.destDept === "string" ? req.query.destDept.trim() : "";
    const warehouse = typeof req.query.warehouse === "string" ? req.query.warehouse.trim() : "";
    const r = await pool.query(
      `SELECT id, order_code, dest_dept, warehouse_name, total_amount, occurred_at, status
       FROM outbound_orders
       WHERE ($1::text = '' OR status = $1)
         AND ($2::text = '' OR occurred_at::date >= $2::date)
         AND ($3::text = '' OR occurred_at::date <= $3::date)
         AND (
           $4::text = ''
           OR order_code ILIKE '%' || $4 || '%'
           OR dest_dept ILIKE '%' || $4 || '%'
           OR warehouse_name ILIKE '%' || $4 || '%'
         )
         AND ($5::text = '' OR order_code ILIKE '%' || $5 || '%')
         AND ($6::text = '' OR dest_dept ILIKE '%' || $6 || '%')
         AND ($7::text = '' OR warehouse_name ILIKE '%' || $7 || '%')
       ORDER BY occurred_at DESC`,
      [status, fromDate, toDate, search, orderCode, destDept, warehouse]
    );
    res.json(
      r.rows.map((x) => ({
        id: x.id as number,
        orderCode: x.order_code as string,
        destDept: x.dest_dept as string,
        warehouse: x.warehouse_name as string,
        amount: Number(x.total_amount),
        at: new Date(x.occurred_at as string).toISOString(),
        status: x.status as string,
      }))
    );
  })
);

outboundOrdersRouter.get(
  "/:id",
  requirePermission("outbound.order.read"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const o = await pool.query(
      `SELECT o.id, o.order_code, o.dest_dept, o.dest_code, o.warehouse_name, o.total_amount, o.occurred_at, o.status,
              o.need_by_date, o.phone, o.address, o.reason, o.approval_note, o.created_by, o.created_at,
              COALESCE(w.code, '') AS warehouse_lookup_code
       FROM outbound_orders o
       LEFT JOIN warehouses w ON w.id = o.warehouse_id
       WHERE o.id = $1`,
      [id]
    );
    if (o.rowCount === 0) throw new AppError(404, "Not found");
    const row = o.rows[0];
    const lines = await pool.query(
      `SELECT name, code, unit, unit_price, quantity, discount_pct, subtotal
       FROM outbound_order_lines WHERE outbound_order_id = $1 ORDER BY line_no`,
      [id]
    );
    const needBy = row.need_by_date ? new Date(row.need_by_date as string).toISOString().slice(0, 10) : "";
    res.json({
      id: row.id as number,
      orderCode: row.order_code as string,
      destDept: row.dest_dept as string,
      destCode: row.dest_code as string,
      warehouse: row.warehouse_name as string,
      warehouseCode: row.warehouse_lookup_code as string,
      listAmount: Number(row.total_amount),
      listAt: new Date(row.occurred_at as string).toISOString(),
      listStatus: row.status as string,
      needByDate: needBy,
      phone: row.phone as string,
      address: row.address as string,
      reason: row.reason as string,
      approvalNote: row.approval_note as string,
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

outboundOrdersRouter.post(
  "/",
  requirePermission("outbound.order.write"),
  asyncHandler(async (req, res) => {
    const orderCode = typeof req.body?.orderCode === "string" ? req.body.orderCode.trim() : "";
    const destDept = typeof req.body?.destDept === "string" ? req.body.destDept.trim() : "";
    const destCode = typeof req.body?.destCode === "string" ? req.body.destCode.trim() : "";
    const warehouseName = typeof req.body?.warehouse === "string" ? req.body.warehouse.trim() : "";
    const warehouseId = req.body?.warehouseId != null ? Number(req.body.warehouseId) : null;
    const listAt = typeof req.body?.listAt === "string" ? req.body.listAt : new Date().toISOString();
    const needByDate = typeof req.body?.needByDate === "string" ? req.body.needByDate : null;
    const phone = typeof req.body?.phone === "string" ? req.body.phone : "";
    const address = typeof req.body?.address === "string" ? req.body.address : "";
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const approvalNote = typeof req.body?.approvalNote === "string" ? req.body.approvalNote : "";
    const createdBy = typeof req.body?.createdBy === "string" ? req.body.createdBy : (req.auth?.displayName ?? "");
    const linesIn = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!orderCode || !destDept || !warehouseName || linesIn.length === 0) {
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
        `INSERT INTO outbound_orders (
           order_code, dest_dept, dest_code, warehouse_id, warehouse_name, total_amount, occurred_at, status,
           need_by_date, phone, address, reason, approval_note, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Chờ duyệt',$8,$9,$10,$11,$12,$13)
         RETURNING id`,
        [
          orderCode,
          destDept,
          destCode,
          Number.isFinite(warehouseId as number) ? warehouseId : null,
          warehouseName,
          total,
          listAt,
          needByDate,
          phone,
          address,
          reason,
          approvalNote,
          createdBy || "system",
        ]
      );
      const newId = ins.rows[0].id as number;
      for (let i = 0; i < lines.length; i += 1) {
        const ln = lines[i];
        if (!ln) continue;
        await client.query(
          `INSERT INTO outbound_order_lines (outbound_order_id, line_no, name, code, unit, unit_price, quantity, discount_pct, subtotal)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [newId, i + 1, ln.name, ln.code, ln.unit, ln.unit_price, ln.quantity, ln.discount_pct, ln.subtotal]
        );
      }
      await client.query("COMMIT");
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

outboundOrdersRouter.post(
  "/:id/approve",
  requirePermission("outbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundOrderStatus(id, "approve", "Đã duyệt", requestActor(req));
    res.json({ ok: true });
  })
);

outboundOrdersRouter.post(
  "/:id/reject",
  requirePermission("outbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundOrderStatus(id, "reject", "Từ chối", requestActor(req));
    res.json({ ok: true });
  })
);

outboundOrdersRouter.post(
  "/:id/start-shipping",
  requirePermission("outbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundOrderStatus(id, "start-shipping", "Đang xuất", requestActor(req));
    res.json({ ok: true });
  })
);

outboundOrdersRouter.post(
  "/:id/complete",
  requirePermission("outbound.order.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchOutboundOrderStatus(id, "complete", "Hoàn thành", requestActor(req));
    res.json({ ok: true });
  })
);

outboundOrdersRouter.delete(
  "/:id",
  requirePermission("outbound.order.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const cur = await pool.query<{ status: string }>(`SELECT status FROM outbound_orders WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new AppError(404, "Not found");
    const st = cur.rows[0].status;
    if (st !== "Chờ duyệt" && st !== "Từ chối") {
      throw new AppError(409, "Cannot delete order in current status");
    }
    await pool.query(`DELETE FROM outbound_orders WHERE id = $1`, [id]);
    res.status(204).end();
  })
);
