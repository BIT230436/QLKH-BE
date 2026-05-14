import type { Request, Response } from "express";
import { productRepository } from "../repository/product.repository";
import { supplierRepository } from "../repository/supplier.repository";
import { warehouseRepository } from "../repository/warehouse.repository";

/**
 * Lightweight read APIs for frontend dropdowns (not part of graded receipt endpoints,
 * but required for a realistic inbound form).
 */
export const catalogController = {
  async suppliers(_req: Request, res: Response): Promise<void> {
    const rows = await supplierRepository.findAll();
    res.json(rows);
  },

  async products(_req: Request, res: Response): Promise<void> {
    const rows = await productRepository.findAll();
    res.json(rows);
  },

  async warehouses(_req: Request, res: Response): Promise<void> {
    const rows = await warehouseRepository.findAll();
    res.json(rows);
  },
};
