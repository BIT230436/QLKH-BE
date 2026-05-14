import { Router, type Request } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";
import { requirePermission } from "../middleware/requirePermission";
import { insertBusinessAuditIfAvailable } from "../shared/audit/businessAuditLog";
import { shouldApplyStockAuditTransition } from "../shared/domain/statusTransitions";

export const stockAuditsRouter = Router();

function requestActor(req: Request): string {
  const a = req.auth;
  if (!a) return "system";
  return (a.displayName && a.displayName.trim()) || a.username || "system";
}

async function patchStockAuditStatus(id: number, action: string, to: string, actorLabel: string): Promise<void> {
  const cur = await pool.query<{ status: string }>(`SELECT status FROM stock_audits WHERE id = $1`, [id]);
  if (cur.rowCount === 0) throw new AppError(404, "Not found");
  const from = cur.rows[0].status;
  if (!shouldApplyStockAuditTransition(from, action, to)) return;
  const approvedNote =
    to === "Hoàn thành" ? "Đã phê duyệt — ký số nội bộ (mẫu)." : to === "Hủy" ? "Đã hủy." : "";
  await pool.query(`UPDATE stock_audits SET status = $2, approved_note = COALESCE(NULLIF($3::text, ''), approved_note) WHERE id = $1`, [
    id,
    to,
    approvedNote,
  ]);
  await insertBusinessAuditIfAvailable(pool, {
    actorLabel,
    entityType: "stock_audit",
    entityId: id,
    action,
    fromStatus: from,
    toStatus: to,
  });
}

stockAuditsRouter.get(
  "/",
  requirePermission("stock.audit.read"),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const r = await pool.query(
      `SELECT a.id, a.doc_code, a.warehouse_name, a.audited_at, a.status, a.prepared_by,
              (SELECT COUNT(*)::int FROM stock_audit_lines l WHERE l.stock_audit_id = a.id) AS line_count
       FROM stock_audits a
       WHERE ($1::text = '' OR a.status = $1)
         AND (
           $2::text = ''
           OR a.doc_code ILIKE '%' || $2 || '%'
           OR a.warehouse_name ILIKE '%' || $2 || '%'
           OR a.prepared_by ILIKE '%' || $2 || '%'
         )
       ORDER BY a.audited_at DESC`,
      [status, search]
    );
    res.json(
      r.rows.map((x) => ({
        id: x.id as number,
        docCode: x.doc_code as string,
        warehouse: x.warehouse_name as string,
        auditedAt: new Date(x.audited_at as string).toISOString(),
        status: x.status as string,
        preparedBy: x.prepared_by as string,
        lineCount: x.line_count as number,
      }))
    );
  })
);

stockAuditsRouter.get(
  "/:id",
  requirePermission("stock.audit.read"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const o = await pool.query(
      `SELECT id, doc_code, warehouse_name, audited_at, status, prepared_by,
              committee_note, header_note, approved_note
       FROM stock_audits WHERE id = $1`,
      [id]
    );
    if (o.rowCount === 0) throw new AppError(404, "Not found");
    const row = o.rows[0];
    const lines = await pool.query(
      `SELECT name, code, unit, book_qty, actual_qty, note
       FROM stock_audit_lines WHERE stock_audit_id = $1 ORDER BY line_no`,
      [id]
    );
    res.json({
      id: row.id as number,
      docCode: row.doc_code as string,
      warehouse: row.warehouse_name as string,
      whCode: `KK_${String(row.id).padStart(4, "0")}`,
      auditedAt: new Date(row.audited_at as string).toISOString(),
      status: row.status as string,
      preparedBy: row.prepared_by as string,
      committeeNote: row.committee_note as string,
      headerNote: row.header_note as string,
      approvedNote: row.approved_note as string,
      lines: lines.rows.map((l) => ({
        name: l.name as string,
        code: l.code as string,
        unit: l.unit as string,
        bookQty: Number(l.book_qty),
        actualQty: Number(l.actual_qty),
        note: l.note as string,
      })),
    });
  })
);

stockAuditsRouter.post(
  "/",
  requirePermission("stock.audit.write"),
  asyncHandler(async (req, res) => {
    const docCode = typeof req.body?.docCode === "string" ? req.body.docCode.trim() : "";
    const warehouseName = typeof req.body?.warehouseName === "string" ? req.body.warehouseName.trim() : "";
    const warehouseId = req.body?.warehouseId != null ? Number(req.body.warehouseId) : null;
    const auditedAt = typeof req.body?.auditedAt === "string" ? req.body.auditedAt : new Date().toISOString();
    const preparedBy = typeof req.body?.preparedBy === "string" ? req.body.preparedBy : (req.auth?.displayName ?? "");
    const committeeNote = typeof req.body?.committeeNote === "string" ? req.body.committeeNote : "";
    const headerNote = typeof req.body?.headerNote === "string" ? req.body.headerNote : "";
    const linesIn = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!docCode || !warehouseName || linesIn.length === 0) {
      throw new AppError(400, "Validation error");
    }
    const lines: Array<{ name: string; code: string; unit: string; book_qty: number; actual_qty: number; note: string }> = [];
    for (const raw of linesIn as Record<string, unknown>[]) {
      const name = typeof raw.name === "string" ? raw.name : "";
      const code = typeof raw.code === "string" ? raw.code : "";
      const unit = typeof raw.unit === "string" ? raw.unit : "";
      const bookQty = Number(raw.bookQty);
      const actualQty = Number(raw.actualQty);
      const note = typeof raw.note === "string" ? raw.note : "";
      if (!name || !unit || !Number.isFinite(bookQty) || !Number.isFinite(actualQty)) {
        throw new AppError(400, "Validation error");
      }
      lines.push({ name, code, unit, book_qty: bookQty, actual_qty: actualQty, note });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const ins = await client.query(
        `INSERT INTO stock_audits (
           doc_code, warehouse_id, warehouse_name, audited_at, status, prepared_by, committee_note, header_note, approved_note
         ) VALUES ($1,$2,$3,$4,'Nháp',$5,$6,$7,'')
         RETURNING id`,
        [
          docCode,
          Number.isFinite(warehouseId as number) ? warehouseId : null,
          warehouseName,
          auditedAt,
          preparedBy || "system",
          committeeNote,
          headerNote,
        ]
      );
      const newId = ins.rows[0].id as number;
      for (let i = 0; i < lines.length; i += 1) {
        const ln = lines[i];
        if (!ln) continue;
        await client.query(
          `INSERT INTO stock_audit_lines (stock_audit_id, line_no, name, code, unit, book_qty, actual_qty, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [newId, i + 1, ln.name, ln.code, ln.unit, ln.book_qty, ln.actual_qty, ln.note]
        );
      }
      await client.query("COMMIT");
      res.status(201).json({ id: newId });
    } catch (e: unknown) {
      await client.query("ROLLBACK");
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "Document code already exists");
      }
      throw e;
    } finally {
      client.release();
    }
  })
);

stockAuditsRouter.post(
  "/:id/submit",
  requirePermission("stock.audit.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchStockAuditStatus(id, "submit", "Chờ duyệt", requestActor(req));
    res.json({ ok: true });
  })
);

stockAuditsRouter.post(
  "/:id/approve",
  requirePermission("stock.audit.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchStockAuditStatus(id, "approve", "Hoàn thành", requestActor(req));
    res.json({ ok: true });
  })
);

stockAuditsRouter.post(
  "/:id/cancel",
  requirePermission("stock.audit.approve"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    await patchStockAuditStatus(id, "cancel", "Hủy", requestActor(req));
    res.json({ ok: true });
  })
);

stockAuditsRouter.delete(
  "/:id",
  requirePermission("stock.audit.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const cur = await pool.query<{ status: string }>(`SELECT status FROM stock_audits WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new AppError(404, "Not found");
    if (cur.rows[0].status !== "Nháp") {
      throw new AppError(409, "Cannot delete audit in current status");
    }
    await pool.query(`DELETE FROM stock_audits WHERE id = $1`, [id]);
    res.status(204).end();
  })
);
