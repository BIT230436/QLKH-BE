import { Router } from "express";
import { pool } from "../config/database";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { AppError } from "../shared/types/errors";

export const notificationsRouter = Router();

/** Danh sách thông báo của user đăng nhập (mới nhất trước). */
notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const uid = req.auth?.id;
    if (!Number.isFinite(uid) || (uid as number) <= 0) {
      throw new AppError(401, "Unauthorized");
    }
    const limitRaw = req.query.limit != null ? Number(req.query.limit) : 40;
    const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 40;
    const r = await pool.query(
      `SELECT id, kind, title, body, link_path, read_at, created_at
       FROM user_notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [uid, limit]
    );
    res.json(
      r.rows.map((row) => ({
        id: row.id as number,
        kind: row.kind as string,
        title: row.title as string,
        body: row.body as string,
        linkPath: (row.link_path as string) || "",
        readAt: row.read_at ? new Date(row.read_at as string).toISOString() : null,
        createdAt: new Date(row.created_at as string).toISOString(),
      }))
    );
  })
);

/** Đánh dấu đã đọc một thông báo. */
notificationsRouter.patch(
  "/:id/read",
  asyncHandler(async (req, res) => {
    const uid = req.auth?.id;
    if (!Number.isFinite(uid) || (uid as number) <= 0) {
      throw new AppError(401, "Unauthorized");
    }
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) throw new AppError(400, "Validation error");
    const u = await pool.query(
      `UPDATE user_notifications SET read_at = NOW()
       WHERE id = $1 AND user_id = $2 AND read_at IS NULL
       RETURNING id`,
      [id, uid]
    );
    if (u.rowCount === 0) {
      const exists = await pool.query(`SELECT 1 FROM user_notifications WHERE id = $1 AND user_id = $2`, [id, uid]);
      if (exists.rowCount === 0) throw new AppError(404, "Not found");
    }
    res.json({ ok: true });
  })
);

/** Đánh dấu đã đọc toàn bộ. */
notificationsRouter.patch(
  "/read-all",
  asyncHandler(async (req, res) => {
    const uid = req.auth?.id;
    if (!Number.isFinite(uid) || (uid as number) <= 0) {
      throw new AppError(401, "Unauthorized");
    }
    await pool.query(`UPDATE user_notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL`, [uid]);
    res.json({ ok: true });
  })
);
