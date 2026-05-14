import { pool } from "../../config/database";
import type { WarehouseRow } from "../../shared/types/database.types";

export const warehouseRepository = {
  async findById(id: number): Promise<WarehouseRow | null> {
    const { rows } = await pool.query<WarehouseRow>(
      `SELECT id, code, name, address FROM warehouses WHERE id = $1`,
      [id]
    );
    return rows[0] ?? null;
  },

  async findAll(): Promise<WarehouseRow[]> {
    const { rows } = await pool.query<WarehouseRow>(
      `SELECT id, code, name, address FROM warehouses ORDER BY name ASC`
    );
    return rows;
  },
};
