import type { SupplierRow } from "../../shared/types/database.types";
import { pool } from "../../config/database";

export const supplierRepository = {
  async findById(id: number): Promise<SupplierRow | null> {
    const { rows } = await pool.query<SupplierRow>(
      `SELECT id, name, address, phone FROM suppliers WHERE id = $1`,
      [id]
    );
    return rows[0] ?? null;
  },

  async findAll(): Promise<SupplierRow[]> {
    const { rows } = await pool.query<SupplierRow>(
      `SELECT id, name, address, phone FROM suppliers ORDER BY name ASC`
    );
    return rows;
  },
};
