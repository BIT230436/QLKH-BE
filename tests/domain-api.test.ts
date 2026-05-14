import request from "supertest";
import { createApp } from "../src/app";
import { pool } from "../src/config/database";

const app = createApp();

const skipDomain = process.env.SKIP_DOMAIN_TESTS === "1";

afterAll(async () => {
  await pool.end();
});

(skipDomain ? describe.skip : describe)("Domain API (catalog, outbound receipts, orders, audits)", () => {
  let authHeader: { Authorization: string };

  beforeAll(async () => {
    const login = await request(app).post("/api/auth/login").send({ username: "admin", password: "admin123" });
    expect(login.status).toBe(200);
    const token = (login.body as { accessToken: string }).accessToken;
    authHeader = { Authorization: `Bearer ${token}` };
  });

  test("GET /api/catalog/sources returns an array", async () => {
    const res = await request(app).get("/api/catalog/sources").set(authHeader).expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  test("POST /api/outbound-receipts with scope internal (201)", async () => {
    const receiptCode = `OUT-R-${Date.now()}`;
    const res = await request(app)
      .post("/api/outbound-receipts")
      .set(authHeader)
      .send({
        receiptCode,
        scope: "internal",
        counterpartyLabel: "Bộ phận nội bộ test",
        lines: [
          {
            name: "Hàng test",
            code: "T-1",
            unit: "Cái",
            unitPrice: 1000,
            quantity: 2,
            discountPct: 0,
            subtotal: 2000,
          },
        ],
      })
      .expect(201);
    expect(typeof (res.body as { id: number }).id).toBe("number");
  });

  test("GET /api/outbound-receipts lists created receipt by search", async () => {
    const receiptCode = `OUT-L-${Date.now()}`;
    await request(app)
      .post("/api/outbound-receipts")
      .set(authHeader)
      .send({
        receiptCode,
        scope: "internal",
        counterpartyLabel: "Đối tác list test",
        lines: [
          {
            name: "Line",
            code: "L1",
            unit: "Cái",
            unitPrice: 1,
            quantity: 1,
            discountPct: 0,
            subtotal: 1,
          },
        ],
      })
      .expect(201);
    const list = await request(app)
      .get(`/api/outbound-receipts?scope=internal&search=${encodeURIComponent(receiptCode)}`)
      .set(authHeader)
      .expect(200);
    const rows = list.body as { code: string }[];
    expect(rows.some((r) => r.code === receiptCode)).toBe(true);
  });

  test("POST /api/inbound-orders (201)", async () => {
    const orderCode = `IN-ORD-${Date.now()}`;
    const res = await request(app)
      .post("/api/inbound-orders")
      .set(authHeader)
      .send({
        orderCode,
        sourceDept: "Chi nhánh test",
        sourceCode: "SRC-T",
        destWarehouse: "Kho tổng",
        lines: [
          {
            name: "Hàng nhập",
            code: "IN-1",
            unit: "kg",
            unitPrice: 10,
            quantity: 5,
            discountPct: 0,
            subtotal: 50,
          },
        ],
      })
      .expect(201);
    expect(typeof (res.body as { id: number }).id).toBe("number");
  });

  test("POST /api/outbound-orders (201)", async () => {
    const orderCode = `OUT-ORD-${Date.now()}`;
    const res = await request(app)
      .post("/api/outbound-orders")
      .set(authHeader)
      .send({
        orderCode,
        destDept: "Bộ phận nhận test",
        destCode: "DST-1",
        warehouse: "Kho tổng",
        lines: [
          {
            name: "Hàng xuất",
            code: "OUT-1",
            unit: "Thùng",
            unitPrice: 100,
            quantity: 1,
            discountPct: 0,
            subtotal: 100,
          },
        ],
      })
      .expect(201);
    expect(typeof (res.body as { id: number }).id).toBe("number");
  });

  test("POST /api/stock-audits (201)", async () => {
    const docCode = `KK-${Date.now()}`;
    const res = await request(app)
      .post("/api/stock-audits")
      .set(authHeader)
      .send({
        docCode,
        warehouseName: "Kho kiểm thử",
        lines: [
          {
            name: "SKU kiểm",
            code: "KK-1",
            unit: "Cái",
            bookQty: 10,
            actualQty: 10,
            note: "",
          },
        ],
      })
      .expect(201);
    expect(typeof (res.body as { id: number }).id).toBe("number");
  });

  test("outbound receipt: double approve and double mark-shipped are idempotent (200)", async () => {
    const receiptCode = `OUT-IDEM-${Date.now()}`;
    const created = await request(app)
      .post("/api/outbound-receipts")
      .set(authHeader)
      .send({
        receiptCode,
        scope: "internal",
        counterpartyLabel: "Idempotent test",
        lines: [
          {
            name: "L1",
            code: "C1",
            unit: "Cái",
            unitPrice: 1,
            quantity: 1,
            discountPct: 0,
            subtotal: 1,
          },
        ],
      })
      .expect(201);
    const id = (created.body as { id: number }).id;
    await request(app).post(`/api/outbound-receipts/${id}/approve`).set(authHeader).expect(200);
    await request(app).post(`/api/outbound-receipts/${id}/approve`).set(authHeader).expect(200);
    await request(app).post(`/api/outbound-receipts/${id}/mark-shipped`).set(authHeader).expect(200);
    await request(app).post(`/api/outbound-receipts/${id}/mark-shipped`).set(authHeader).expect(200);
  });

  test("GET /api/notifications returns array", async () => {
    const res = await request(app).get("/api/notifications").set(authHeader).expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});
