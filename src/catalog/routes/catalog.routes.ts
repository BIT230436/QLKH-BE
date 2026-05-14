import { Router } from "express";
import { asyncHandler } from "../../shared/utils/asyncHandler";
import { catalogController } from "../controller/catalog.controller";
import { requirePermission } from "../../middleware/requirePermission";

export const catalogRouter = Router();

catalogRouter.get("/suppliers", requirePermission("supplier.read"), asyncHandler(catalogController.suppliers));
catalogRouter.get("/products", requirePermission("product.read"), asyncHandler(catalogController.products));
catalogRouter.get("/warehouses", requirePermission("warehouse.read"), asyncHandler(catalogController.warehouses));
