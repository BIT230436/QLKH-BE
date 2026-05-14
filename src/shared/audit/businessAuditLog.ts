import type { Pool } from "pg";
import { isUndefinedTable } from "../utils/pgErrors";

export type BusinessAuditInsert = {
  actorLabel: string;
  entityType: string;
  entityId: number;
  action: string;
  fromStatus: string;
  toStatus: string;
};

/** Ghi nhật ký chuyển trạng thái chứng từ (bảng `business_audit_log`). */
export async function insertBusinessAudit(pool: Pool, row: BusinessAuditInsert): Promise<void> {
  await pool.query(
    `INSERT INTO business_audit_log (actor_label, entity_type, entity_id, action, from_status, to_status)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [row.actorLabel, row.entityType, row.entityId, row.action, row.fromStatus, row.toStatus]
  );
}

/** Ghi audit khi đã migrate; bỏ qua lỗi thiếu bảng để rollout an toàn. */
export async function insertBusinessAuditIfAvailable(pool: Pool, row: BusinessAuditInsert): Promise<void> {
  try {
    await insertBusinessAudit(pool, row);
  } catch (e: unknown) {
    if (isUndefinedTable(e)) return;
    throw e;
  }
}
