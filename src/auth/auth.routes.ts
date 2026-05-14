import { Router } from "express";
import { asyncHandler } from "../shared/utils/asyncHandler";
import { authController } from "./auth.controller";

export const authPublicRouter = Router();

authPublicRouter.post("/login", asyncHandler(authController.login));
authPublicRouter.post("/refresh", asyncHandler(authController.refresh));
authPublicRouter.post("/logout", asyncHandler(authController.logout));
authPublicRouter.get("/me", asyncHandler(authController.me));
authPublicRouter.post("/forgot-password", asyncHandler(authController.forgotPassword));
authPublicRouter.post("/reset-password", asyncHandler(authController.resetPassword));
