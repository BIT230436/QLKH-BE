import { Router } from "express";
import { asyncHandler } from "../../shared/utils/asyncHandler";
import { receiptController } from "../controller/receipt.controller";
import { requirePermission } from "../../middleware/requirePermission";

export const receiptRouter = Router();

receiptRouter.get("/", requirePermission("receipt.read"), asyncHandler(receiptController.list));
receiptRouter.get("/report-totals", requirePermission("receipt.read"), asyncHandler(receiptController.reportTotals));
receiptRouter.post("/", requirePermission("receipt.write"), asyncHandler(receiptController.create));
receiptRouter.post("/:id/confirm", requirePermission("receipt.confirm"), asyncHandler(receiptController.confirm));
receiptRouter.delete("/:id", requirePermission("receipt.write"), asyncHandler(receiptController.remove));
receiptRouter.get("/:id", requirePermission("receipt.read"), asyncHandler(receiptController.detail));
