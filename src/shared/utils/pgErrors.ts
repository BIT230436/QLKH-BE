import type { DatabaseError } from "pg";

export function isUniqueViolation(err: unknown): boolean {
  return Boolean(
    err && typeof err === "object" && "code" in err && (err as DatabaseError).code === "23505"
  );
}

/** FK violation — ví dụ supplier/product bị xóa giữa lúc validate và insert */
export function isForeignKeyViolation(err: unknown): boolean {
  return Boolean(
    err && typeof err === "object" && "code" in err && (err as DatabaseError).code === "23503"
  );
}

/** Bảng / relation chưa tồn tại (chưa chạy migration). */
export function isUndefinedTable(err: unknown): boolean {
  return Boolean(
    err && typeof err === "object" && "code" in err && (err as DatabaseError).code === "42P01"
  );
}
