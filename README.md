<<<<<<< HEAD
# Inventory Management — Backend

REST API nhập kho (phiếu nhập) với **Node.js**, **Express**, **TypeScript**, **PostgreSQL** (`pg`). Kiến trúc **theo mô-đun tính năng** (feature folders): mỗi domain có `controller`, `dto`, `repository`, `service` (và `entity` / `util` khi cần).

## Cấu trúc thư mục

```
src/
├── catalog/                 # Danh mục (NCC, kho, hàng) — API đọc cho form
│   ├── controller/
│   ├── repository/
│   └── routes/
├── receipt/                 # Phiếu nhập kho
│   ├── controller/
│   ├── dto/
│   ├── entity/
│   ├── repository/
│   ├── routes/
│   ├── service/
│   └── util/
├── shared/                  # Dùng chung giữa các mô-đun
│   ├── types/
│   └── utils/
├── config/
├── middleware/
├── routes/                  # Gắn router API (`index.ts`)
├── app.ts
└── index.ts
tests/
database/
```

## Chuẩn bị PostgreSQL

1. Tạo database:

```sql
CREATE DATABASE inventory_db;
```

2. Cài schema + RBAC + dữ liệu mẫu (**một file**):

```bash
psql -v ON_ERROR_STOP=1 -U postgres -d inventory_db -f database/init.sql
```

File `database/init.sql` gồm toàn bộ: phiếu nhập cơ bản, các bổ sung legacy (02–03), auth/domain (04–10), seed kho/NCC/SKU và seed RBAC + demo.

3. **Biến môi trường JWT** (production): đặt `JWT_ACCESS_SECRET` và `JWT_REFRESH_SECRET` (chuỗi ≥ 16 ký tự). Xem `.env.example` nếu có.

4. **DB đã tồn tại từ trước** (nâng cấp): vẫn có thể chạy `init.sql` — hầu hết lệnh dùng `IF NOT EXISTS` / `ON CONFLICT DO NOTHING`; nên **sao lưu** trước khi chạy trên production.

## Cấu hình môi trường

```bash
cp .env.example .env
```

Chỉnh `PG*` cho đúng instance local của bạn.

## Chạy local

```bash
npm install
npm run dev
```

API: **http://localhost:3000**  
Health: **GET /health**

## Đăng nhập demo (sau seed RBAC)

Sau khi đã chạy `database/init.sql`, có thể đăng nhập qua `POST /api/auth/login` hoặc màn hình đăng nhập frontend:

| | |
|--|--|
| **Tên đăng nhập** | `admin` |
| **Mật khẩu** | `admin123` |

Chỉ dùng cho **môi trường phát triển**; production cần đổi mật khẩu hoặc không dùng tài khoản mặc định này.

Sau `migration_010`, user `admin` có email mẫu `admin@example.local` (đổi trong DB trước khi gửi mail thật).

### Quên mật khẩu

- API: `POST /api/auth/forgot-password` `{ "username": "..." }` — luôn trả `200` + thông điệp chung (không lộ tồn tại tài khoản).
- API: `POST /api/auth/reset-password` `{ "token": "...", "newPassword": "..." }` — token từ liên kết `APP_PUBLIC_ORIGIN/?resetToken=...` trong email.
- **Production**: cần `SMTP_HOST` (và các biến SMTP trong `.env.example`); nếu thiếu SMTP, yêu cầu quên mật khẩu được bỏ qua im lặng (an toàn, không tạo token vô ích).
- **Development**: không SMTP thì URL đặt lại được in ra console server.

## Endpoint chính (theo yêu cầu)

| Method | Path | Mô tả |
|--------|------|------|
| POST | `/api/receipts` | Tạo phiếu (transaction, tính `total_amount`; `status` draft/posted; `attachments` URL https) |
| GET | `/api/receipts` | Danh sách có lọc/phân trang: `{ items, total, page, pageSize }` |
| POST | `/api/receipts/:id/confirm` | Xác nhận phiếu nháp → đã ghi nhận |
| GET | `/api/receipts/:id` | Chi tiết phiếu + dòng + đính kèm |

Bổ trợ giao diện (dropdown):

| Method | Path |
|--------|------|
| GET | `/api/suppliers` |
| GET | `/api/products` |
| GET | `/api/warehouses` |

**Tạo phiếu:** bắt buộc `warehouse_id`, `document_date` (YYYY-MM-DD). Mỗi dòng có `quantity_per_doc`, `quantity_received` (hoặc gửi `quantity` — gán cho cả hai). **Thành tiền dòng** = `quantity_received × unit_price`. Phản hồi chi tiết có thêm `total_amount_in_words`.

## Lỗi API

Mọi lỗi trả JSON:

```json
{ "message": "Validation error" }
```

## Scripts

| Script | Ý nghĩa |
|--------|---------|
| `npm run dev` | Chạy `tsx watch` |
| `npm run build` | Build `dist/` |
| `npm run start` | Chạy bản build |
| `npm test` | Jest: nếu chưa có bảng `users`, nhóm **Receipt API** và **Domain API** sẽ **skip**; sau khi chạy `database/init.sql`, chạy lại để chạy đủ |

## Unit / integration tests

Tests gọi HTTP thật qua `supertest`. Cần PostgreSQL đã chạy **`database/init.sql`** (schema + RBAC + seed đầy đủ). Nếu bảng `users` chưa tồn tại, `tests/jest-global-setup.ts` đặt `SKIP_RECEIPT_TESTS=1` và `SKIP_DOMAIN_TESTS=1` — nhóm **Receipt API** và **Domain API** bị bỏ qua.

```bash
cp .env.example .env   # nếu chưa có
npm test
```

Ví dụ request: xem [`docs/API_EXAMPLES.http`](docs/API_EXAMPLES.http).

## Nghiệp vụ tạo phiếu

- Một phiếu gắn **một** `supplier_id`.
- Nhiều dòng `receipt_items` (sản phẩm, số lượng, đơn giá).
- `total_amount` = tổng các `quantity * unit_price`.
- Repository dùng **BEGIN / COMMIT / ROLLBACK** qua một `PoolClient`.

## Validation (tóm tắt)

- `supplier_id` bắt buộc, tồn tại trong DB.
- `items` không rỗng; mỗi dòng có `product_id` tồn tại.
- `quantity > 0`, `unit_price > 0`.
=======
# QLKH-BE
>>>>>>> 8925009a30b37987d7d2beec0045090f015a515b
