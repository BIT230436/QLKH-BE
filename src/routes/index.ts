import { Router } from "express";
import { authenticate } from "../middleware/authenticate";
import { authPublicRouter } from "../auth/auth.routes";
import { catalogRouter } from "../catalog/routes/catalog.routes";
import { receiptRouter } from "../receipt/routes/receipt.routes";
import { catalogMgmtRouter } from "../catalogMgmt/catalogMgmt.routes";
import { inboundOrdersRouter } from "../inboundOrders/inboundOrders.routes";
import { outboundOrdersRouter } from "../outboundOrders/outboundOrders.routes";
import { outboundReceiptsRouter } from "../outboundReceipts/outboundReceipts.routes";
import { stockAuditsRouter } from "../stockAudits/stockAudits.routes";
import { dashboardRouter } from "../dashboard/dashboard.routes";
import { contractsRouter } from "../contracts/contracts.routes";
import { reportsRouter } from "../reports/reports.routes";
import { notificationsRouter } from "../notifications/notifications.routes";

export const apiRouter = Router();

apiRouter.use("/auth", authPublicRouter);

const securedApi = Router();
securedApi.use(authenticate);
securedApi.use("/receipts", receiptRouter);
securedApi.use("/", catalogRouter);
securedApi.use("/catalog", catalogMgmtRouter);
securedApi.use("/inbound-orders", inboundOrdersRouter);
securedApi.use("/outbound-orders", outboundOrdersRouter);
securedApi.use("/outbound-receipts", outboundReceiptsRouter);
securedApi.use("/stock-audits", stockAuditsRouter);
securedApi.use("/dashboard", dashboardRouter);
securedApi.use("/contracts", contractsRouter);
securedApi.use("/reports", reportsRouter);
securedApi.use("/notifications", notificationsRouter);

apiRouter.use(securedApi);
