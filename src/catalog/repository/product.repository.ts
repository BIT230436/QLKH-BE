import type { ProductRow } from "../../shared/types/database.types";
import { pool } from "../../config/database";

export const productRepository = {
  async findById(id: number): Promise<ProductRow | null> {
    const { rows } = await pool.query<ProductRow>(
      `SELECT id, name, unit, price::text AS price FROM products WHERE id = $1`,
      [id]
    );
    return rows[0] ?? null;
  },

  async findAll(): Promise<ProductRow[]> {
    const { rows } = await pool.query<ProductRow>(
      `SELECT id, name, unit, price::text AS price FROM products ORDER BY name ASC`
    );
    return rows;
  },

  /** Một query thay vì N lần findById — tránh race và giảm tải */
  async findExistingIds(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const { rows } = await pool.query<{ id: number }>(
      `SELECT id FROM products WHERE id = ANY($1::int[])`,
      [ids]
    );
    return new Set(rows.map((r) => r.id));
  },
};
