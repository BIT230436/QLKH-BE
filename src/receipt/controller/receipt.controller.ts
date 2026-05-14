import type { Request, Response } from "express";
import { AppError } from "../../shared/types/errors";
import { receiptService } from "../service/receipt.service";

export const receiptController = {
  async list(req: Request, res: Response): Promise<void> {
    const data = await receiptService.listReceipts(req);
    res.json(data);
  },

  async reportTotals(req: Request, res: Response): Promise<void> {
    const data = await receiptService.receiptReportTotals(req);
    res.json(data);
  },

  async detail(req: Request, res: Response): Promise<void> {
    const raw = req.params.id ?? "";
    if (!/^\d+$/.test(raw)) {
      throw new AppError(400, "Validation error");
    }
    const id = Number.parseInt(raw, 10);
    if (id > Number.MAX_SAFE_INTEGER) {
      throw new AppError(400, "Validation error");
    }
    const data = await receiptService.getReceiptById(id);
    res.json(data);
  },

  async create(req: Request, res: Response): Promise<void> {
    const created = await receiptService.createReceipt(req.body);
    res.status(201).json(created);
  },

  async confirm(req: Request, res: Response): Promise<void> {
    const raw = req.params.id ?? "";
    const data = await receiptService.confirmReceipt(raw);
    res.json(data);
  },

  async remove(req: Request, res: Response): Promise<void> {
    const raw = req.params.id ?? "";
    await receiptService.deleteReceipt(raw);
    res.status(204).end();
  },
};
