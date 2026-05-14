import { Router } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";
import { requirePermission } from "../middleware/requirePermission";

const KINDS = new Set(["Xuất", "Nhập", "Xuất / Nhập"]);
const SOURCE_STATUSES = new Set(["Đang dùng", "Tạm ngưng", "Nháp"]);
const GROUP_STATUSES = new Set(["Hoạt động", "Khóa"]);
const SKU_STATUSES = new Set(["Đang bán", "Ngưng bán"]);

export const catalogMgmtRouter = Router();

catalogMgmtRouter.get(
  "/sources",
  requirePermission("catalog.source.read"),
  asyncHandler(async (req, res) => {
    const kind = typeof req.query.kind === "string" ? req.query.kind : "";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const r = await pool.query(
      `SELECT id, code, name, kind, status, updated_at
       FROM catalog_sources
       WHERE ($1::text = '' OR kind = $1)
         AND ($2::text = '' OR status = $2)
         AND (
           $3::text = ''
           OR code ILIKE '%' || $3 || '%'
           OR name ILIKE '%' || $3 || '%'
         )
       ORDER BY updated_at DESC`,
      [kind, status, search]
    );
    res.json(
      r.rows.map((x) => ({
        id: x.id as number,
        code: x.code as string,
        name: x.name as string,
        kind: x.kind as string,
        status: x.status as string,
        updatedAt: new Date(x.updated_at as string).toISOString(),
      }))
    );
  })
);

catalogMgmtRouter.post(
  "/sources",
  requirePermission("catalog.source.write"),
  asyncHandler(async (req, res) => {
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const kind = typeof req.body?.kind === "string" ? req.body.kind : "";
    const status = typeof req.body?.status === "string" ? req.body.status : "";
    if (!code || !name || !KINDS.has(kind) || !SOURCE_STATUSES.has(status)) {
      throw new AppError(400, "Validation error");
    }
    try {
      const ins = await pool.query(
        `INSERT INTO catalog_sources (code, name, kind, status)
         VALUES ($1, $2, $3, $4)
         RETURNING id, code, name, kind, status, updated_at`,
        [code, name, kind, status]
      );
      const x = ins.rows[0];
      res.status(201).json({
        id: x.id as number,
        code: x.code as string,
        name: x.name as string,
        kind: x.kind as string,
        status: x.status as string,
        updatedAt: new Date(x.updated_at as string).toISOString(),
      });
    } catch (e: unknown) {
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "Source code already exists");
      }
      throw e;
    }
  })
);

catalogMgmtRouter.put(
  "/sources/:id",
  requirePermission("catalog.source.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const kind = typeof req.body?.kind === "string" ? req.body.kind : "";
    const status = typeof req.body?.status === "string" ? req.body.status : "";
    if (!code || !name || !KINDS.has(kind) || !SOURCE_STATUSES.has(status)) {
      throw new AppError(400, "Validation error");
    }
    const u = await pool.query(
      `UPDATE catalog_sources SET code = $2, name = $3, kind = $4, status = $5, updated_at = NOW()
       WHERE id = $1
       RETURNING id, code, name, kind, status, updated_at`,
      [id, code, name, kind, status]
    );
    if (u.rowCount === 0) throw new AppError(404, "Not found");
    const x = u.rows[0];
    res.json({
      id: x.id as number,
      code: x.code as string,
      name: x.name as string,
      kind: x.kind as string,
      status: x.status as string,
      updatedAt: new Date(x.updated_at as string).toISOString(),
    });
  })
);

catalogMgmtRouter.delete(
  "/sources/:id",
  requirePermission("catalog.source.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const d = await pool.query(`DELETE FROM catalog_sources WHERE id = $1`, [id]);
    if (d.rowCount === 0) throw new AppError(404, "Not found");
    res.status(204).end();
  })
);

catalogMgmtRouter.get(
  "/product-groups",
  requirePermission("catalog.group.read"),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const owner = typeof req.query.owner === "string" ? req.query.owner.trim() : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const r = await pool.query(
      `SELECT g.id, g.group_code, g.group_name, g.owner_label, g.status, g.updated_at,
              (SELECT COUNT(*)::int FROM product_skus s WHERE s.group_id = g.id) AS sku_count
       FROM product_groups g
       WHERE ($1::text = '' OR g.status = $1)
         AND ($2::text = '' OR g.owner_label ILIKE '%' || $2 || '%')
         AND (
           $3::text = ''
           OR g.group_code ILIKE '%' || $3 || '%'
           OR g.group_name ILIKE '%' || $3 || '%'
         )
       ORDER BY g.updated_at DESC`,
      [status, owner, search]
    );
    res.json(
      r.rows.map((x) => ({
        id: x.id as number,
        groupCode: x.group_code as string,
        groupName: x.group_name as string,
        owner: x.owner_label as string,
        status: x.status as string,
        updatedAt: new Date(x.updated_at as string).toISOString(),
        skuCount: x.sku_count as number,
      }))
    );
  })
);

catalogMgmtRouter.post(
  "/product-groups",
  requirePermission("catalog.group.write"),
  asyncHandler(async (req, res) => {
    const groupCode = typeof req.body?.groupCode === "string" ? req.body.groupCode.trim() : "";
    const groupName = typeof req.body?.groupName === "string" ? req.body.groupName.trim() : "";
    const ownerLabel = typeof req.body?.ownerLabel === "string" ? req.body.ownerLabel.trim() : "";
    const status = typeof req.body?.status === "string" ? req.body.status : "";
    if (!groupCode || !groupName || !GROUP_STATUSES.has(status)) {
      throw new AppError(400, "Validation error");
    }
    try {
      const ins = await pool.query(
        `INSERT INTO product_groups (group_code, group_name, owner_label, status)
         VALUES ($1, $2, $3, $4)
         RETURNING id, group_code, group_name, owner_label, status, updated_at`,
        [groupCode, groupName, ownerLabel, status]
      );
      const x = ins.rows[0];
      res.status(201).json({
        id: x.id as number,
        groupCode: x.group_code as string,
        groupName: x.group_name as string,
        owner: x.owner_label as string,
        status: x.status as string,
        updatedAt: new Date(x.updated_at as string).toISOString(),
        skuCount: 0,
      });
    } catch (e: unknown) {
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "Group code already exists");
      }
      throw e;
    }
  })
);

catalogMgmtRouter.put(
  "/product-groups/:id",
  requirePermission("catalog.group.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const groupCode = typeof req.body?.groupCode === "string" ? req.body.groupCode.trim() : "";
    const groupName = typeof req.body?.groupName === "string" ? req.body.groupName.trim() : "";
    const ownerLabel = typeof req.body?.ownerLabel === "string" ? req.body.ownerLabel.trim() : "";
    const status = typeof req.body?.status === "string" ? req.body.status : "";
    if (!groupCode || !groupName || !GROUP_STATUSES.has(status)) {
      throw new AppError(400, "Validation error");
    }
    const u = await pool.query(
      `UPDATE product_groups SET group_code = $2, group_name = $3, owner_label = $4, status = $5, updated_at = NOW()
       WHERE id = $1
       RETURNING id, group_code, group_name, owner_label, status, updated_at`,
      [id, groupCode, groupName, ownerLabel, status]
    );
    if (u.rowCount === 0) throw new AppError(404, "Not found");
    const x = u.rows[0];
    const c = await pool.query(`SELECT COUNT(*)::int AS c FROM product_skus WHERE group_id = $1`, [id]);
    res.json({
      id: x.id as number,
      groupCode: x.group_code as string,
      groupName: x.group_name as string,
      owner: x.owner_label as string,
      status: x.status as string,
      updatedAt: new Date(x.updated_at as string).toISOString(),
      skuCount: c.rows[0].c as number,
    });
  })
);

catalogMgmtRouter.delete(
  "/product-groups/:id",
  requirePermission("catalog.group.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const d = await pool.query(`DELETE FROM product_groups WHERE id = $1`, [id]);
    if (d.rowCount === 0) throw new AppError(404, "Not found");
    res.status(204).end();
  })
);

catalogMgmtRouter.get(
  "/skus",
  requirePermission("catalog.sku.read"),
  asyncHandler(async (req, res) => {
    const parsedGroupId = req.query.groupId != null && req.query.groupId !== "" ? Number(req.query.groupId) : NaN;
    let gid: number | null = Number.isFinite(parsedGroupId) ? parsedGroupId : null;
    const groupCode = typeof req.query.groupCode === "string" ? req.query.groupCode.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (gid === null && !groupCode) {
      throw new AppError(400, "Validation error");
    }
    if (gid === null && groupCode) {
      const g = await pool.query<{ id: number }>(`SELECT id FROM product_groups WHERE group_code = $1`, [groupCode]);
      const found = g.rows[0]?.id;
      if (found === undefined) {
        res.json([]);
        return;
      }
      gid = found;
    }
    if (gid === null) {
      throw new AppError(400, "Validation error");
    }
    const r = await pool.query(
      `SELECT s.id, s.sku_code, s.name, s.unit, s.retail_price, s.wholesale_price, s.vat_pct, s.barcode, s.note,
              s.status, s.updated_at, g.group_code
       FROM product_skus s
       INNER JOIN product_groups g ON g.id = s.group_id
       WHERE s.group_id = $1
         AND ($2::text = '' OR s.status = $2)
         AND (
           $3::text = ''
           OR s.sku_code ILIKE '%' || $3 || '%'
           OR s.name ILIKE '%' || $3 || '%'
         )
       ORDER BY s.updated_at DESC`,
      [gid, status, search]
    );
    res.json(
      r.rows.map((x) => ({
        id: x.id as number,
        skuCode: x.sku_code as string,
        name: x.name as string,
        unit: x.unit as string,
        retailPrice: Number(x.retail_price),
        wholesalePrice: Number(x.wholesale_price),
        vatPct: Number(x.vat_pct),
        barcode: x.barcode as string,
        note: x.note as string,
        groupCode: x.group_code as string,
        status: x.status as string,
        updatedAt: new Date(x.updated_at as string).toISOString(),
      }))
    );
  })
);

catalogMgmtRouter.post(
  "/skus",
  requirePermission("catalog.sku.write"),
  asyncHandler(async (req, res) => {
    const groupId = Number(req.body?.groupId);
    const skuCode = typeof req.body?.skuCode === "string" ? req.body.skuCode.trim() : "";
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const unit = typeof req.body?.unit === "string" ? req.body.unit.trim() : "";
    const retailPrice = Number(req.body?.retailPrice);
    const wholesalePrice = Number(req.body?.wholesalePrice);
    const vatPct = req.body?.vatPct != null ? Number(req.body.vatPct) : 0;
    const barcode = typeof req.body?.barcode === "string" ? req.body.barcode : "";
    const note = typeof req.body?.note === "string" ? req.body.note : "";
    const status = typeof req.body?.status === "string" ? req.body.status : "";
    if (!Number.isFinite(groupId) || !skuCode || !name || !unit || !Number.isFinite(retailPrice) || !Number.isFinite(wholesalePrice) || !SKU_STATUSES.has(status)) {
      throw new AppError(400, "Validation error");
    }
    const gc = await pool.query(`SELECT group_code FROM product_groups WHERE id = $1`, [groupId]);
    if (gc.rowCount === 0) throw new AppError(400, "Validation error");
    try {
      const ins = await pool.query(
        `INSERT INTO product_skus (group_id, sku_code, name, unit, retail_price, wholesale_price, vat_pct, barcode, note, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, sku_code, name, unit, retail_price, wholesale_price, vat_pct, barcode, note, status, updated_at`,
        [groupId, skuCode, name, unit, retailPrice, wholesalePrice, vatPct, barcode, note, status]
      );
      const x = ins.rows[0];
      res.status(201).json({
        id: x.id as number,
        skuCode: x.sku_code as string,
        name: x.name as string,
        unit: x.unit as string,
        retailPrice: Number(x.retail_price),
        wholesalePrice: Number(x.wholesale_price),
        vatPct: Number(x.vat_pct),
        barcode: x.barcode as string,
        note: x.note as string,
        groupCode: gc.rows[0].group_code as string,
        status: x.status as string,
        updatedAt: new Date(x.updated_at as string).toISOString(),
      });
    } catch (e: unknown) {
      if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "23505") {
        throw new AppError(409, "SKU code already exists in group");
      }
      throw e;
    }
  })
);

catalogMgmtRouter.put(
  "/skus/:id",
  requirePermission("catalog.sku.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const skuCode = typeof req.body?.skuCode === "string" ? req.body.skuCode.trim() : "";
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const unit = typeof req.body?.unit === "string" ? req.body.unit.trim() : "";
    const retailPrice = Number(req.body?.retailPrice);
    const wholesalePrice = Number(req.body?.wholesalePrice);
    const vatPct = req.body?.vatPct != null ? Number(req.body.vatPct) : 0;
    const barcode = typeof req.body?.barcode === "string" ? req.body.barcode : "";
    const note = typeof req.body?.note === "string" ? req.body.note : "";
    const status = typeof req.body?.status === "string" ? req.body.status : "";
    if (!skuCode || !name || !unit || !Number.isFinite(retailPrice) || !Number.isFinite(wholesalePrice) || !SKU_STATUSES.has(status)) {
      throw new AppError(400, "Validation error");
    }
    const u = await pool.query(
      `UPDATE product_skus SET sku_code = $2, name = $3, unit = $4, retail_price = $5, wholesale_price = $6,
         vat_pct = $7, barcode = $8, note = $9, status = $10, updated_at = NOW()
       WHERE id = $1
       RETURNING id, group_id, sku_code, name, unit, retail_price, wholesale_price, vat_pct, barcode, note, status, updated_at`,
      [id, skuCode, name, unit, retailPrice, wholesalePrice, vatPct, barcode, note, status]
    );
    if (u.rowCount === 0) throw new AppError(404, "Not found");
    const x = u.rows[0];
    const gc = await pool.query(`SELECT group_code FROM product_groups WHERE id = $1`, [x.group_id]);
    res.json({
      id: x.id as number,
      skuCode: x.sku_code as string,
      name: x.name as string,
      unit: x.unit as string,
      retailPrice: Number(x.retail_price),
      wholesalePrice: Number(x.wholesale_price),
      vatPct: Number(x.vat_pct),
      barcode: x.barcode as string,
      note: x.note as string,
      groupCode: gc.rows[0].group_code as string,
      status: x.status as string,
      updatedAt: new Date(x.updated_at as string).toISOString(),
    });
  })
);

catalogMgmtRouter.delete(
  "/skus/:id",
  requirePermission("catalog.sku.write"),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new AppError(400, "Validation error");
    const d = await pool.query(`DELETE FROM product_skus WHERE id = $1`, [id]);
    if (d.rowCount === 0) throw new AppError(404, "Not found");
    res.status(204).end();
  })
);
