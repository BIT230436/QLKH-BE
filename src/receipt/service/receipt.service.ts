import type { Request } from "express";
import { productRepository } from "../../catalog/repository/product.repository";
import { supplierRepository } from "../../catalog/repository/supplier.repository";
import { warehouseRepository } from "../../catalog/repository/warehouse.repository";
import { AppError } from "../../shared/types/errors";
import { isForeignKeyViolation, isUniqueViolation } from "../../shared/utils/pgErrors";
import type { ReceiptDetailApiResponse } from "../dto/receipt.api";
import type { ReceiptListResult } from "../dto/receiptList";
import { receiptRepository, type ReceiptListRow } from "../repository/receipt.repository";
import { parseReceiptListQuery } from "../util/receiptListQuery";
import { parseCreateReceiptPayload } from "../util/receiptValidation";
import { amountToVietnameseWords } from "../util/vietnameseAmountWords";

function toApiDetail(detail: NonNullable<Awaited<ReturnType<typeof receiptRepository.getReceiptById>>>): ReceiptDetailApiResponse {
  const total = Number(detail.receipt.total_amount);
  return {
    ...detail,
    total_amount_in_words: amountToVietnameseWords(total),
  };
}

export const receiptService = {
  async listReceipts(req: Request): Promise<ReceiptListResult<ReceiptListRow>> {
    const q = parseReceiptListQuery(req);
    const { page, pageSize, ...filters } = q;
    return receiptRepository.searchReceipts(filters, page, pageSize);
  },

  async receiptReportTotals(req: Request): Promise<{ totalCount: number; sumTotalAmount: string }> {
    const q = parseReceiptListQuery(req);
    const { page: _p, pageSize: _ps, ...filters } = q;
    return receiptRepository.aggregateReceiptTotals(filters);
  },

  async getReceiptById(id: number): Promise<ReceiptDetailApiResponse> {
    if (!Number.isInteger(id) || id <= 0 || id > Number.MAX_SAFE_INTEGER) {
      throw new AppError(400, "Validation error");
    }
    const detail = await receiptRepository.getReceiptById(id);
    if (!detail) {
      throw new AppError(404, "Receipt not found");
    }
    return toApiDetail(detail);
  },

  async createReceipt(body: unknown): Promise<ReceiptDetailApiResponse> {
    const input = parseCreateReceiptPayload(body);

    const supplier = await supplierRepository.findById(input.supplier_id);
    if (!supplier) {
      throw new AppError(400, "Validation error");
    }

    const warehouse = await warehouseRepository.findById(input.warehouse_id);
    if (!warehouse) {
      throw new AppError(400, "Validation error");
    }

    const productIds = input.items.map((l) => l.product_id);
    const existing = await productRepository.findExistingIds(productIds);
    for (const pid of productIds) {
      if (!existing.has(pid)) {
        throw new AppError(400, "Validation error");
      }
    }

    try {
      const id = await receiptRepository.createReceiptWithItems(input);
      const created = await receiptRepository.getReceiptById(id);
      if (!created) {
        throw new AppError(500, "Internal server error");
      }
      return toApiDetail(created);
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new AppError(409, "Receipt code already exists");
      }
      if (isForeignKeyViolation(e)) {
        throw new AppError(400, "Validation error");
      }
      throw e;
    }
  },

  async confirmReceipt(rawId: string): Promise<ReceiptDetailApiResponse> {
    if (!/^\d+$/.test(rawId)) {
      throw new AppError(400, "Validation error");
    }
    const id = Number.parseInt(rawId, 10);
    if (id > Number.MAX_SAFE_INTEGER) {
      throw new AppError(400, "Validation error");
    }
    const result = await receiptRepository.confirmReceipt(id);
    if (result === "not_found") {
      throw new AppError(404, "Receipt not found");
    }
    if (result === "already_posted") {
      throw new AppError(409, "Receipt already confirmed");
    }
    const updated = await receiptRepository.getReceiptById(id);
    if (!updated) {
      throw new AppError(500, "Internal server error");
    }
    return toApiDetail(updated);
  },

  async deleteReceipt(rawId: string): Promise<void> {
    if (!/^\d+$/.test(rawId)) {
      throw new AppError(400, "Validation error");
    }
    const id = Number.parseInt(rawId, 10);
    if (id > Number.MAX_SAFE_INTEGER) {
      throw new AppError(400, "Validation error");
    }
    const result = await receiptRepository.deleteReceipt(id);
    if (result === "not_found") {
      throw new AppError(404, "Receipt not found");
    }
    if (result === "not_draft") {
      throw new AppError(409, "Cannot delete receipt in current status");
    }
  },
};
