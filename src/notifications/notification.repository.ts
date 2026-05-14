import type { Pool, PoolClient } from "pg";

export type UserNotificationKind = "info" | "success" | "warning" | "danger";

/**
 * Ghi một thông báo in-app cho người dùng. Gọi sau các sự kiện nghiệp vụ (async, không chặn response nếu bọc try/catch).
 */
export async function insertUserNotification(
  db: Pool | PoolClient,
  params: {
    userId: number;
    kind: UserNotificationKind;
    title: string;
    body: string;
    linkPath?: string;
  }
): Promise<void> {
  if (!Number.isFinite(params.userId) || params.userId <= 0) return;
  const title = params.title.trim().slice(0, 500);
  if (!title) return;
  await db.query(
    `INSERT INTO user_notifications (user_id, kind, title, body, link_path)
     VALUES ($1, $2, $3, $4, $5)`,
    [params.userId, params.kind, title, params.body.trim(), (params.linkPath ?? "").trim().slice(0, 120)]
  );
}
