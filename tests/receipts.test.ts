import request from "supertest";
import { createApp } from "../src/app";
import { pool } from "../src/config/database";
import type { SupplierRow } from "../src/shared/types/database.types";
import type { ProductRow } from "../src/shared/types/database.types";
import type { WarehouseRow } from "../src/shared/types/database.types";

const app = createApp();

let authHeader: { Authorization: string };

afterAll(async () => {
  await pool.end();
});

const skipReceipts = process.env.SKIP_RECEIPT_TESTS === "1";

(skipReceipts ? describe.skip : describe)("Receipt API", () => {
  let supplierId: number;
  let productId: number;
  let warehouseId: number;
  const docDate = "2026-05-12";
  beforeAll(async () => {
    const login = await request(app).post("/api/auth/login").send({ username: "admin", password: "admin123" });
    expect(login.status).toBe(200);
    const token = (login.body as { accessToken: string }).accessToken;
    authHeader = { Authorization: `Bearer ${token}` };

    const w = await request(app).get("/api/warehouses").set(authHeader).expect(200);
    const s = await request(app).get("/api/suppliers").set(authHeader).expect(200);
    const p = await request(app).get("/api/products").set(authHeader).expect(200);
    const warehouses = w.body as WarehouseRow[];
    const suppliers = s.body as SupplierRow[];
    const products = p.body as ProductRow[];
    expect(warehouses.length).toBeGreaterThan(0);
    expect(suppliers.length).toBeGreaterThan(0);
    expect(products.length).toBeGreaterThan(0);
    warehouseId = warehouses[0].id;
    supplierId = suppliers[0].id;
    productId = products[0].id;
  });

  function basePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      receipt_code: `TEST-${Date.now()}`,
      supplier_id: supplierId,
      warehouse_id: warehouseId,
      document_date: docDate,
      items: [{ product_id: productId, quantity: 2, unit_price: 100 }],
      ...overrides,
    };
  }

  test("creates inbound receipt successfully (201)", async () => {
    const receiptCode = `TEST-${Date.now()}`;
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: receiptCode,
        })
      )
      .expect(201);

    expect(res.body.receipt.receipt_code).toBe(receiptCode);
    expect(res.body.items).toHaveLength(1);
    expect(Number(res.body.receipt.total_amount)).toBe(200);
    expect(typeof res.body.total_amount_in_words).toBe("string");
    expect(res.body.total_amount_in_words.length).toBeGreaterThan(3);
  });

  test("returns validation error for empty items (400)", async () => {
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: "SHOULD-FAIL-ITEMS",
          items: [],
        })
      )
      .expect(400);

    expect(res.body).toEqual({ message: "Validation error" });
  });

  test("returns validation error when quantity is not positive (400)", async () => {
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: "SHOULD-FAIL-QTY",
          items: [{ product_id: productId, quantity: 0, unit_price: 10 }],
        })
      )
      .expect(400);

    expect(res.body).toEqual({ message: "Validation error" });
  });

  test("returns validation error when supplier is missing (400)", async () => {
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send({
        receipt_code: "SHOULD-FAIL-SUP",
        warehouse_id: warehouseId,
        document_date: docDate,
        items: [{ product_id: productId, quantity: 1, unit_price: 10 }],
      })
      .expect(400);

    expect(res.body).toEqual({ message: "Validation error" });
  });

  test("returns validation error when warehouse is missing (400)", async () => {
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send({
        receipt_code: "SHOULD-FAIL-WH",
        supplier_id: supplierId,
        document_date: docDate,
        items: [{ product_id: productId, quantity: 1, unit_price: 10 }],
      })
      .expect(400);

    expect(res.body).toEqual({ message: "Validation error" });
  });

  test("lists receipts with pagination (200)", async () => {
    const res = await request(app).get("/api/receipts?page=1&pageSize=10").set(authHeader).expect(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(typeof res.body.total).toBe("number");
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(10);
  });

  test("returns inbound receipt report totals (200)", async () => {
    const res = await request(app).get("/api/receipts/report-totals?page=1&pageSize=10").set(authHeader).expect(200);
    expect(typeof res.body.totalCount).toBe("number");
    expect(typeof res.body.sumTotalAmount).toBe("string");
    expect(res.body.totalCount).toBeGreaterThanOrEqual(0);
  });

  test("returns receipt detail (200)", async () => {
    const receiptCode = `TEST-DET-${Date.now()}`;
    const created = await request(app).post("/api/receipts").set(authHeader).send(
      basePayload({
        receipt_code: receiptCode,
        items: [{ product_id: productId, quantity: 1, unit_price: 50 }],
      })
    );
    expect(created.status).toBe(201);
    const id = created.body.receipt.id as number;

    const detail = await request(app).get(`/api/receipts/${id}`).set(authHeader).expect(200);
    expect(detail.body.receipt.receipt_code).toBe(receiptCode);
    expect(detail.body.items.length).toBeGreaterThanOrEqual(1);
  });

  test("returns 404 for unknown receipt id", async () => {
    const res = await request(app).get("/api/receipts/999999999").set(authHeader).expect(404);
    expect(res.body).toEqual({ message: "Receipt not found" });
  });

  test("accepts numeric strings in JSON body (coercion)", async () => {
    const receiptCode = `TEST-STR-${Date.now()}`;
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send({
        receipt_code: receiptCode,
        supplier_id: String(supplierId),
        warehouse_id: String(warehouseId),
        document_date: docDate,
        items: [
          {
            product_id: String(productId),
            quantity: "3",
            unit_price: "15.5",
          },
        ],
      })
      .expect(201);

    expect(Number(res.body.receipt.total_amount)).toBeCloseTo(46.5, 2);
  });

  test("subtotal uses quantity_received when doc qty differs", async () => {
    const receiptCode = `TEST-QTY-${Date.now()}`;
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: receiptCode,
          items: [
            {
              product_id: productId,
              quantity_per_doc: 10,
              quantity_received: 8,
              unit_price: 1000,
            },
          ],
        })
      )
      .expect(201);

    expect(Number(res.body.receipt.total_amount)).toBe(8000);
    expect(Number(res.body.items[0].subtotal)).toBe(8000);
  });

  test("rejects non-finite quantity (400)", async () => {
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: `TEST-INF-${Date.now()}`,
          items: [{ product_id: productId, quantity: Number.POSITIVE_INFINITY, unit_price: 1 }],
        })
      )
      .expect(400);

    expect(res.body).toEqual({ message: "Validation error" });
  });

  test("rejects receipt_code longer than 100 chars (400)", async () => {
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: "x".repeat(101),
          items: [{ product_id: productId, quantity: 1, unit_price: 1 }],
        })
      )
      .expect(400);

    expect(res.body).toEqual({ message: "Validation error" });
  });

  test("rejects invalid receipt id on GET (400)", async () => {
    const res = await request(app).get("/api/receipts/not-a-number").set(authHeader).expect(400);
    expect(res.body).toEqual({ message: "Validation error" });
  });

  test("creates draft and confirms to posted", async () => {
    const code = `TEST-DRAFT-${Date.now()}`;
    const created = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: code,
          status: "draft",
          items: [{ product_id: productId, quantity: 1, unit_price: 1 }],
        })
      )
      .expect(201);
    expect(created.body.receipt.status).toBe("draft");
    const id = created.body.receipt.id as number;

    const confirmed = await request(app).post(`/api/receipts/${id}/confirm`).set(authHeader).expect(200);
    expect(confirmed.body.receipt.status).toBe("posted");

    const twice = await request(app).post(`/api/receipts/${id}/confirm`).set(authHeader).expect(409);
    expect(twice.body).toEqual({ message: "Receipt already confirmed" });
  });

  test("deletes draft receipt (204) then GET returns 404", async () => {
    const code = `TEST-DEL-${Date.now()}`;
    const created = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: code,
          status: "draft",
          items: [{ product_id: productId, quantity: 1, unit_price: 1 }],
        })
      )
      .expect(201);
    const id = created.body.receipt.id as number;

    await request(app).delete(`/api/receipts/${id}`).set(authHeader).expect(204);

    const gone = await request(app).get(`/api/receipts/${id}`).set(authHeader).expect(404);
    expect(gone.body).toEqual({ message: "Receipt not found" });
  });

  test("stores attachment URLs on create", async () => {
    const code = `TEST-ATT-${Date.now()}`;
    const res = await request(app)
      .post("/api/receipts")
      .set(authHeader)
      .send(
        basePayload({
          receipt_code: code,
          attachments: [
            { label: "HĐ", file_url: "https://example.com/doc.pdf" },
          ],
        })
      )
      .expect(201);
    expect(res.body.attachments).toHaveLength(1);
    expect(res.body.attachments[0].file_url).toContain("example.com");
  });

  test("returns 409 on duplicate receipt_code", async () => {
    const receiptCode = `TEST-DUP-${Date.now()}`;
    const payload = basePayload({
      receipt_code: receiptCode,
      items: [{ product_id: productId, quantity: 1, unit_price: 10 }],
    });
    await request(app).post("/api/receipts").set(authHeader).send(payload).expect(201);
    const dup = await request(app).post("/api/receipts").set(authHeader).send(payload).expect(409);
    expect(dup.body).toEqual({ message: "Receipt code already exists" });
  });
});
