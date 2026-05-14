import request from "supertest";
import { createApp } from "../src/app";
import { pool } from "../src/config/database";

const app = createApp();

afterAll(async () => {
  await pool.end();
});

const skip = process.env.SKIP_CONTRACT_TESTS === "1";

(skip ? describe.skip : describe)("Contracts API", () => {
  let authHeader: { Authorization: string };
  let supplierId: number;

  beforeAll(async () => {
    const login = await request(app).post("/api/auth/login").send({ username: "admin", password: "admin123" });
    expect(login.status).toBe(200);
    const token = (login.body as { accessToken: string }).accessToken;
    authHeader = { Authorization: `Bearer ${token}` };
    const s = await request(app).get("/api/suppliers").set(authHeader).expect(200);
    const suppliers = s.body as { id: number }[];
    expect(suppliers.length).toBeGreaterThan(0);
    supplierId = suppliers[0].id;
  });

  test("GET /api/contracts returns array (200)", async () => {
    const res = await request(app).get("/api/contracts").set(authHeader).expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  test("POST and GET /api/contracts/:id (201, 200)", async () => {
    const code = `HD-T-${Date.now()}`;
    const created = await request(app)
      .post("/api/contracts")
      .set(authHeader)
      .send({
        contractCode: code,
        title: "Hợp đồng thử nghiệm",
        supplierId,
        status: "Nháp",
        valueAmount: 1_000_000,
        counterpartyRef: "REF-1",
      })
      .expect(201);
    expect((created.body as { contractCode: string }).contractCode).toBe(code);
    const id = (created.body as { id: number }).id;
    const one = await request(app).get(`/api/contracts/${id}`).set(authHeader).expect(200);
    expect((one.body as { id: number }).id).toBe(id);
    await request(app).delete(`/api/contracts/${id}`).set(authHeader).expect(204);
  });

  test("rejects invalid status (400)", async () => {
    const res = await request(app)
      .post("/api/contracts")
      .set(authHeader)
      .send({
        contractCode: `HD-BAD-${Date.now()}`,
        title: "x",
        supplierId,
        status: "Không tồn tại",
      })
      .expect(400);
    expect(res.body).toEqual({ message: "Validation error" });
  });
});
