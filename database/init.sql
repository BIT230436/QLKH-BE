-- =============================================================================
-- Inventory / QLKH — PostgreSQL: một file cài đặt đầy đủ (schema + RBAC + seed)
--
--   createdb inventory_db
--   psql -v ON_ERROR_STOP=1 -U postgres -d inventory_db -f database/init.sql
--
-- Thứ tự: phiếu nhập cơ bản → nâng cấp legacy → domain/RBAC → hợp đồng/báo cáo/audit
-- =============================================================================


-- >>> schema.sql <<<

-- Inventory inbound receipts — PostgreSQL schema (phiếu nhập — mở rộng theo mẫu 01-VT)
-- Run after: CREATE DATABASE inventory_db;

CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  address TEXT,
  phone VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS warehouses (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50),
  name VARCHAR(255) NOT NULL,
  address TEXT
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  unit VARCHAR(50) NOT NULL,
  price NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (price >= 0)
);

CREATE TABLE IF NOT EXISTS receipts (
  id SERIAL PRIMARY KEY,
  receipt_code VARCHAR(100) NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers (id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses (id) ON DELETE RESTRICT,
  document_date DATE NOT NULL,
  org_unit VARCHAR(255),
  department VARCHAR(255),
  debit_account VARCHAR(32),
  credit_account VARCHAR(32),
  deliverer_name VARCHAR(255),
  source_doc_no VARCHAR(100),
  source_doc_date DATE,
  source_doc_issuer VARCHAR(255),
  source_doc_note TEXT,
  attached_original_count INTEGER NOT NULL DEFAULT 0 CHECK (attached_original_count >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'posted' CHECK (status IN ('draft', 'posted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_amount NUMERIC(16, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_receipts_supplier ON receipts (supplier_id);
CREATE INDEX IF NOT EXISTS idx_receipts_warehouse ON receipts (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_receipts_document_date ON receipts (document_date DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_created_at ON receipts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_status ON receipts (status);

CREATE TABLE IF NOT EXISTS receipt_attachments (
  id SERIAL PRIMARY KEY,
  receipt_id INTEGER NOT NULL REFERENCES receipts (id) ON DELETE CASCADE,
  label VARCHAR(255),
  file_url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_receipt_attachments_receipt ON receipt_attachments (receipt_id);

CREATE TABLE IF NOT EXISTS receipt_items (
  id SERIAL PRIMARY KEY,
  receipt_id INTEGER NOT NULL REFERENCES receipts (id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  quantity_per_doc NUMERIC(14, 3) NOT NULL CHECK (quantity_per_doc > 0),
  quantity_received NUMERIC(14, 3) NOT NULL CHECK (quantity_received > 0),
  unit_price NUMERIC(14, 2) NOT NULL CHECK (unit_price > 0),
  subtotal NUMERIC(16, 2) NOT NULL CHECK (subtotal >= 0)
);

CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt ON receipt_items (receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_items_product ON receipt_items (product_id);

-- >>> migration_002_form_01vt.sql <<<

-- Bổ sung theo biểu mẫu phiếu nhập kho (01-VT) — chạy MỘT LẦN trên DB đã có dữ liệu cũ.
-- Sau đó dùng schema.sql cho môi trường mới hoặc giữ migration làm tài liệu.

CREATE TABLE IF NOT EXISTS warehouses (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50),
  name VARCHAR(255) NOT NULL,
  address TEXT
);

INSERT INTO warehouses (code, name, address)
SELECT 'KHO-01', 'Kho chính', 'Khu công nghiệp — địa điểm mặc định'
WHERE NOT EXISTS (SELECT 1 FROM warehouses LIMIT 1);

-- Ngày chứng từ (tách khỏi thời điểm lưu)
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS document_date DATE;
UPDATE receipts SET document_date = (created_at AT TIME ZONE 'UTC')::date WHERE document_date IS NULL;
ALTER TABLE receipts ALTER COLUMN document_date SET NOT NULL;

-- Kho nhập
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS warehouse_id INTEGER REFERENCES warehouses (id);
UPDATE receipts SET warehouse_id = (SELECT id FROM warehouses ORDER BY id LIMIT 1) WHERE warehouse_id IS NULL;
ALTER TABLE receipts ALTER COLUMN warehouse_id SET NOT NULL;

-- Header mẫu 01-VT (nullable)
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS org_unit VARCHAR(255);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS department VARCHAR(255);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS debit_account VARCHAR(32);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS credit_account VARCHAR(32);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS deliverer_name VARCHAR(255);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS source_doc_no VARCHAR(100);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS source_doc_date DATE;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS source_doc_issuer VARCHAR(255);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS source_doc_note TEXT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS attached_original_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_attached_original_count_check;
ALTER TABLE receipts ADD CONSTRAINT receipts_attached_original_count_check
  CHECK (attached_original_count >= 0);

-- created_at = thời điểm hệ thống (bỏ ghi đè từ client nếu trước đây có)
ALTER TABLE receipts ALTER COLUMN created_at SET DEFAULT NOW();

-- Hai cột số lượng theo mẫu
ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS quantity_per_doc NUMERIC(14, 3);
ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS quantity_received NUMERIC(14, 3);
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'receipt_items'
      AND column_name = 'quantity'
  ) THEN
    EXECUTE $legacy_quantity$
      UPDATE receipt_items
      SET
        quantity_per_doc = COALESCE(quantity_per_doc, quantity),
        quantity_received = COALESCE(quantity_received, quantity)
      WHERE quantity_per_doc IS NULL OR quantity_received IS NULL
    $legacy_quantity$;
  END IF;
END $$;
ALTER TABLE receipt_items ALTER COLUMN quantity_per_doc SET NOT NULL;
ALTER TABLE receipt_items ALTER COLUMN quantity_received SET NOT NULL;
ALTER TABLE receipt_items DROP COLUMN IF EXISTS quantity;

CREATE INDEX IF NOT EXISTS idx_receipts_warehouse ON receipts (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_receipts_document_date ON receipts (document_date DESC);

-- >>> migration_003_expert_features.sql <<<

-- Trạng thái phiếu + file đính kèm (URL) — chạy một lần trên DB đã có.

ALTER TABLE receipts ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'posted';
ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_status_check;
ALTER TABLE receipts ADD CONSTRAINT receipts_status_check
  CHECK (status IN ('draft', 'posted'));

CREATE TABLE IF NOT EXISTS receipt_attachments (
  id SERIAL PRIMARY KEY,
  receipt_id INTEGER NOT NULL REFERENCES receipts (id) ON DELETE CASCADE,
  label VARCHAR(255),
  file_url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_receipt_attachments_receipt ON receipt_attachments (receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipts_status ON receipts (status);

-- >>> migration_004_fe_be_alignment.sql <<<

-- FE/BE alignment: auth/RBAC, catalog management, operational domains, supporting tables.
-- Apply after base schema + prior migrations exist (warehouses/suppliers/products/receipts).

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name VARCHAR(255) NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  code VARCHAR(120) NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INT NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  permission_id INT NOT NULL REFERENCES permissions (id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens (user_id);

CREATE TABLE IF NOT EXISTS catalog_sources (
  id SERIAL PRIMARY KEY,
  code VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  kind VARCHAR(30) NOT NULL,
  status VARCHAR(30) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_groups (
  id SERIAL PRIMARY KEY,
  group_code VARCHAR(50) NOT NULL UNIQUE,
  group_name VARCHAR(255) NOT NULL,
  owner_label VARCHAR(255) NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_skus (
  id SERIAL PRIMARY KEY,
  group_id INT NOT NULL REFERENCES product_groups (id) ON DELETE CASCADE,
  sku_code VARCHAR(100) NOT NULL,
  name VARCHAR(255) NOT NULL,
  unit VARCHAR(50) NOT NULL,
  retail_price NUMERIC(16, 2) NOT NULL,
  wholesale_price NUMERIC(16, 2) NOT NULL,
  vat_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  barcode VARCHAR(100) NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status VARCHAR(30) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, sku_code)
);

CREATE INDEX IF NOT EXISTS idx_product_skus_group ON product_skus (group_id);

CREATE TABLE IF NOT EXISTS inbound_orders (
  id SERIAL PRIMARY KEY,
  order_code VARCHAR(100) NOT NULL UNIQUE,
  source_dept VARCHAR(255) NOT NULL,
  source_code VARCHAR(100) NOT NULL DEFAULT '',
  warehouse_id INT REFERENCES warehouses (id) ON DELETE SET NULL,
  dest_warehouse_name VARCHAR(255) NOT NULL,
  total_amount NUMERIC(16, 2) NOT NULL DEFAULT 0,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(30) NOT NULL,
  need_by_date DATE,
  phone VARCHAR(50) NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  approval_note TEXT NOT NULL DEFAULT '',
  evidence_note TEXT NOT NULL DEFAULT '',
  created_by VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inbound_order_lines (
  id SERIAL PRIMARY KEY,
  inbound_order_id INT NOT NULL REFERENCES inbound_orders (id) ON DELETE CASCADE,
  line_no INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(100) NOT NULL DEFAULT '',
  unit VARCHAR(50) NOT NULL,
  unit_price NUMERIC(16, 2) NOT NULL,
  quantity NUMERIC(14, 3) NOT NULL,
  discount_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(16, 2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inbound_order_lines_order ON inbound_order_lines (inbound_order_id);

CREATE TABLE IF NOT EXISTS outbound_orders (
  id SERIAL PRIMARY KEY,
  order_code VARCHAR(100) NOT NULL UNIQUE,
  dest_dept VARCHAR(255) NOT NULL,
  dest_code VARCHAR(100) NOT NULL DEFAULT '',
  warehouse_id INT REFERENCES warehouses (id) ON DELETE SET NULL,
  warehouse_name VARCHAR(255) NOT NULL,
  total_amount NUMERIC(16, 2) NOT NULL DEFAULT 0,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(30) NOT NULL,
  need_by_date DATE,
  phone VARCHAR(50) NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  approval_note TEXT NOT NULL DEFAULT '',
  created_by VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outbound_order_lines (
  id SERIAL PRIMARY KEY,
  outbound_order_id INT NOT NULL REFERENCES outbound_orders (id) ON DELETE CASCADE,
  line_no INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(100) NOT NULL DEFAULT '',
  unit VARCHAR(50) NOT NULL,
  unit_price NUMERIC(16, 2) NOT NULL,
  quantity NUMERIC(14, 3) NOT NULL,
  discount_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(16, 2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_outbound_order_lines_order ON outbound_order_lines (outbound_order_id);

CREATE TABLE IF NOT EXISTS outbound_receipts (
  id SERIAL PRIMARY KEY,
  receipt_code VARCHAR(100) NOT NULL UNIQUE,
  scope VARCHAR(20) NOT NULL DEFAULT 'ncc' CHECK (scope IN ('ncc', 'internal')),
  counterparty_label VARCHAR(255) NOT NULL,
  total_amount NUMERIC(16, 2) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(30) NOT NULL,
  source_code VARCHAR(100) NOT NULL DEFAULT '',
  phone VARCHAR(50) NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  inbound_receipt_ref VARCHAR(100) NOT NULL DEFAULT '',
  warehouse_name VARCHAR(255) NOT NULL DEFAULT '',
  warehouse_code VARCHAR(100) NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  contract_summary TEXT NOT NULL DEFAULT '',
  created_by VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outbound_receipt_lines (
  id SERIAL PRIMARY KEY,
  outbound_receipt_id INT NOT NULL REFERENCES outbound_receipts (id) ON DELETE CASCADE,
  line_no INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(100) NOT NULL DEFAULT '',
  unit VARCHAR(50) NOT NULL,
  unit_price NUMERIC(16, 2) NOT NULL,
  quantity NUMERIC(14, 3) NOT NULL,
  discount_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(16, 2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_outbound_receipt_lines_receipt ON outbound_receipt_lines (outbound_receipt_id);

CREATE TABLE IF NOT EXISTS stock_audits (
  id SERIAL PRIMARY KEY,
  doc_code VARCHAR(100) NOT NULL UNIQUE,
  warehouse_id INT REFERENCES warehouses (id) ON DELETE SET NULL,
  warehouse_name VARCHAR(255) NOT NULL,
  audited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(30) NOT NULL,
  prepared_by VARCHAR(255) NOT NULL DEFAULT '',
  committee_note TEXT NOT NULL DEFAULT '',
  header_note TEXT NOT NULL DEFAULT '',
  approved_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stock_audit_lines (
  id SERIAL PRIMARY KEY,
  stock_audit_id INT NOT NULL REFERENCES stock_audits (id) ON DELETE CASCADE,
  line_no INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(100) NOT NULL DEFAULT '',
  unit VARCHAR(50) NOT NULL,
  book_qty NUMERIC(14, 3) NOT NULL,
  actual_qty NUMERIC(14, 3) NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_stock_audit_lines_audit ON stock_audit_lines (stock_audit_id);

-- >>> migration_005_receipts_status.sql <<<

-- Cột status (draft | posted) cho phiếu nhập — DB cũ có thể thiếu nếu tạo trước khi schema.sql bổ sung.
-- Chạy một lần khi gặp lỗi: column r.status does not exist

ALTER TABLE receipts ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'posted';
ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_status_check;
ALTER TABLE receipts ADD CONSTRAINT receipts_status_check CHECK (status IN ('draft', 'posted'));
CREATE INDEX IF NOT EXISTS idx_receipts_status ON receipts (status);

-- >>> migration_006_outbound_receipt_scope_nvbh.sql <<<

-- Mở rộng scope phiếu xuất: thêm kênh NVBH (nhân viên bán hàng).
-- Chạy một lần sau migration_004.

ALTER TABLE outbound_receipts DROP CONSTRAINT IF EXISTS outbound_receipts_scope_check;
ALTER TABLE outbound_receipts ADD CONSTRAINT outbound_receipts_scope_check
  CHECK (scope IN ('ncc', 'internal', 'nvbh'));

-- >>> migration_007_contracts.sql <<<

-- Hợp đồng (master data) liên kết NCC và tùy chọn phiếu xuất kho.
-- Chạy sau migration_006.

CREATE TABLE IF NOT EXISTS contracts (
  id SERIAL PRIMARY KEY,
  contract_code VARCHAR(100) NOT NULL UNIQUE,
  title VARCHAR(500) NOT NULL,
  supplier_id INT NOT NULL REFERENCES suppliers (id) ON DELETE RESTRICT,
  signed_date DATE,
  effective_from DATE,
  effective_to DATE,
  value_amount NUMERIC(16, 2) NOT NULL DEFAULT 0 CHECK (value_amount >= 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'VND',
  status VARCHAR(30) NOT NULL,
  counterparty_ref VARCHAR(200) NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  file_url TEXT,
  outbound_receipt_id INT REFERENCES outbound_receipts (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contracts_status_check CHECK (
    status IN ('Nháp', 'Hiệu lực', 'Hết hạn', 'Đã đóng', 'Tạm dừng')
  )
);

CREATE INDEX IF NOT EXISTS idx_contracts_supplier ON contracts (supplier_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts (status);
CREATE INDEX IF NOT EXISTS idx_contracts_outbound ON contracts (outbound_receipt_id);

INSERT INTO permissions (code, description)
VALUES
  ('contract.read', 'Contracts list/detail'),
  ('contract.write', 'Create/update/delete contracts')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('contract.read', 'contract.write')
WHERE r.name = 'admin'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO contracts (
  contract_code,
  title,
  supplier_id,
  signed_date,
  effective_from,
  effective_to,
  value_amount,
  currency,
  status,
  counterparty_ref,
  note
)
SELECT
  'HD-DEMO-001',
  'Hợp đồng khung cung ứng thiết bị (demo)',
  s.id,
  CURRENT_DATE - 30,
  CURRENT_DATE - 30,
  CURRENT_DATE + 335,
  500000000,
  'VND',
  'Hiệu lực',
  'SO-NCC-2024-88',
  'Bản ghi minh họa sau migration — có thể xóa trong môi trường production.'
FROM suppliers s
WHERE NOT EXISTS (SELECT 1 FROM contracts c WHERE c.contract_code = 'HD-DEMO-001')
ORDER BY s.id
LIMIT 1;

-- >>> migration_008_report_inventory.sql <<<

-- Báo cáo tồn / XNT: quyền đọc API tổng hợp (tính từ receipts + outbound_receipts, không cần bảng tồn riêng).

INSERT INTO permissions (code, description)
VALUES ('report.inventory.read', 'Báo cáo tồn kho và xuất nhập tồn (đọc)')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'report.inventory.read'
WHERE r.name = 'admin'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- >>> migration_009_business_audit.sql <<<

-- Nhật ký chuyển trạng thái chứng từ (hệ thống nội bộ — không tách quyền theo vai trò kho).

CREATE TABLE IF NOT EXISTS business_audit_log (
  id BIGSERIAL PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_label TEXT NOT NULL DEFAULT '',
  entity_type VARCHAR(64) NOT NULL,
  entity_id INT NOT NULL,
  action VARCHAR(64) NOT NULL,
  from_status VARCHAR(64) NOT NULL,
  to_status VARCHAR(64) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_business_audit_entity ON business_audit_log (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_business_audit_occurred ON business_audit_log (occurred_at DESC);

-- >>> migration_010_drop_outbound_fulfill_permission.sql <<<

-- Dọn permission tách kho (fulfill) nếu DB đã chạy bản migration 009 trước khi gộp quyền nội bộ.

DELETE FROM role_permissions
WHERE permission_id IN (SELECT id FROM permissions WHERE code = 'outbound.receipt.fulfill');

DELETE FROM permissions WHERE code = 'outbound.receipt.fulfill';

-- >>> seed.sql <<<

-- Sample data for local demo / frontend dropdowns (idempotent)

INSERT INTO warehouses (code, name, address)
SELECT 'KHO-01', 'Kho chính', 'Khu công nghiệp — địa điểm mặc định'
WHERE NOT EXISTS (SELECT 1 FROM warehouses LIMIT 1);

INSERT INTO suppliers (name, address, phone)
SELECT 'Công ty TNHH Alpha', '123 Lê Lợi, Q1, TP.HCM', '0901000001'
WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE name = 'Công ty TNHH Alpha');

INSERT INTO suppliers (name, address, phone)
SELECT 'Nhập khẩu Beta', '45 Trần Hưng Đạo, Hà Nội', '0987000002'
WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE name = 'Nhập khẩu Beta');

INSERT INTO products (name, unit, price)
SELECT 'Gạo ST25', 'kg', 18000
WHERE NOT EXISTS (SELECT 1 FROM products WHERE name = 'Gạo ST25');

INSERT INTO products (name, unit, price)
SELECT 'Dầu ăn Neptune', 'chai', 45000
WHERE NOT EXISTS (SELECT 1 FROM products WHERE name = 'Dầu ăn Neptune');

INSERT INTO products (name, unit, price)
SELECT 'Đường cát', 'kg', 15000
WHERE NOT EXISTS (SELECT 1 FROM products WHERE name = 'Đường cát');

-- >>> seed_rbac_and_demo.sql <<<

-- RBAC seed + demo catalog / operations data (idempotent where possible).
-- Nằm trong init.sql — chạy sau các bảng domain trong cùng file.

INSERT INTO permissions (code, description)
VALUES
  ('supplier.read', 'Dropdown: suppliers'),
  ('product.read', 'Dropdown: products'),
  ('warehouse.read', 'Dropdown: warehouses'),
  ('receipt.read', 'List/detail receipts'),
  ('receipt.write', 'Create/update receipts'),
  ('receipt.confirm', 'Confirm draft receipts'),
  ('catalog.source.read', 'List catalog sources'),
  ('catalog.source.write', 'Manage catalog sources'),
  ('catalog.group.read', 'List product groups'),
  ('catalog.group.write', 'Manage product groups'),
  ('catalog.sku.read', 'List SKUs'),
  ('catalog.sku.write', 'Manage SKUs'),
  ('inbound.order.read', 'Inbound orders read'),
  ('inbound.order.write', 'Inbound orders write/delete'),
  ('inbound.order.approve', 'Inbound order transitions'),
  ('outbound.order.read', 'Outbound orders read'),
  ('outbound.order.write', 'Outbound orders write/delete'),
  ('outbound.order.approve', 'Outbound order transitions'),
  ('outbound.receipt.read', 'Outbound receipts read'),
  ('outbound.receipt.write', 'Outbound receipts write/delete'),
  ('outbound.receipt.approve', 'Outbound receipt transitions'),
  ('stock.audit.read', 'Stock audits read'),
  ('stock.audit.write', 'Stock audits write/delete'),
  ('stock.audit.approve', 'Stock audit approve/cancel transitions'),
  ('dashboard.read', 'Dashboard summary'),
  ('report.inventory.read', 'Báo cáo tồn kho và xuất nhập tồn (đọc)')
ON CONFLICT (code) DO NOTHING;

INSERT INTO roles (name, description)
VALUES ('admin', 'Full access')
ON CONFLICT (name) DO NOTHING;

INSERT INTO users (username, password_hash, display_name)
VALUES (
  'admin',
  '$2b$10$UfmVDnkasHW/Gmr11Vo7duf/LnWD3QfkHkSrGW8fa1jFWiBEfH7ci',
  'Administrator'
)
ON CONFLICT (username) DO UPDATE
SET
  password_hash = EXCLUDED.password_hash,
  display_name = EXCLUDED.display_name,
  is_active = TRUE;

INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM users u
JOIN roles r ON r.name = 'admin'
WHERE u.username = 'admin'
ON CONFLICT (user_id, role_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'admin'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO catalog_sources (code, name, kind, status, updated_at)
SELECT v.code, v.name, v.kind, v.status, v.updated_at::timestamptz
FROM (
  VALUES
    ('NG-NCC-01', 'Nhà cung cấp thiết bị A', 'Nhập', 'Đang dùng', '2022-11-10 10:00:00+00'),
    ('NG-NB-HN', 'Chi nhánh Hà Nội (nội bộ)', 'Xuất / Nhập', 'Đang dùng', '2022-11-09 14:20:00+00'),
    ('NG-NB-HCM', 'ĐLC1 — TP.HCM', 'Xuất / Nhập', 'Đang dùng', '2022-11-08 09:15:00+00')
) AS v(code, name, kind, status, updated_at)
WHERE NOT EXISTS (SELECT 1 FROM catalog_sources s WHERE s.code = v.code);

INSERT INTO product_groups (group_code, group_name, owner_label, status, updated_at)
SELECT v.gc, v.gn, v.owner, v.st, v.updated_at::timestamptz
FROM (
  VALUES
    ('NH-DT', 'Điện thoại di động', 'BP Hàng tiêu dùng', 'Hoạt động', '2022-11-12 09:00:00+00'),
    ('NH-PK', 'Phụ kiện — Tai nghe & loa', 'BP Phụ kiện', 'Hoạt động', '2022-11-11 14:30:00+00')
) AS v(gc, gn, owner, st, updated_at)
WHERE NOT EXISTS (SELECT 1 FROM product_groups g WHERE g.group_code = v.gc);

INSERT INTO product_skus (group_id, sku_code, name, unit, retail_price, wholesale_price, vat_pct, barcode, note, status, updated_at)
SELECT g.id, 'NH-DT-SMZ-FL', 'Điện thoại Samsung Galaxy Z Fold', 'Cái', 32990000, 30200000, 10, '8930001001001', '', 'Đang bán', NOW()
FROM product_groups g
WHERE g.group_code = 'NH-DT'
  AND NOT EXISTS (SELECT 1 FROM product_skus s WHERE s.sku_code = 'NH-DT-SMZ-FL');

INSERT INTO product_skus (group_id, sku_code, name, unit, retail_price, wholesale_price, vat_pct, barcode, note, status, updated_at)
SELECT g.id, 'NH-PK-TN-XM', 'Tai nghe không dây Xiaomi Buds', 'Cái', 890000, 720000, 10, '8930001102001', '', 'Đang bán', NOW()
FROM product_groups g
WHERE g.group_code = 'NH-PK'
  AND NOT EXISTS (SELECT 1 FROM product_skus s WHERE s.sku_code = 'NH-PK-TN-XM');

INSERT INTO inbound_orders (
  order_code, source_dept, source_code, warehouse_id, dest_warehouse_name, total_amount, occurred_at, status,
  need_by_date, phone, address, reason, approval_note, evidence_note, created_by, created_at
)
SELECT
  'LNK-DEMO-001',
  'Chi nhánh Hà Nội',
  'NG_001',
  w.id,
  COALESCE(w.name, 'Kho tổng'),
  88500000,
  '2022-11-13 14:20:00+00',
  'Chờ duyệt',
  '2022-11-13',
  '0912345678',
  'Địa chỉ mẫu',
  'Nhập điều chuyển nội bộ',
  'Đề xuất phê duyệt',
  '—',
  'Nguyễn Trần Minh Hoa',
  NOW()
FROM warehouses w
WHERE NOT EXISTS (SELECT 1 FROM inbound_orders o WHERE o.order_code = 'LNK-DEMO-001')
ORDER BY w.id
LIMIT 1;

INSERT INTO inbound_order_lines (inbound_order_id, line_no, name, code, unit, unit_price, quantity, discount_pct, subtotal)
SELECT o.id, 1, 'Hàng theo lệnh nhập', 'LN-01', 'Cái', 88500000, 1, 0, 88500000
FROM inbound_orders o
WHERE o.order_code = 'LNK-DEMO-001'
  AND NOT EXISTS (SELECT 1 FROM inbound_order_lines l WHERE l.inbound_order_id = o.id);

INSERT INTO outbound_orders (
  order_code, dest_dept, dest_code, warehouse_id, warehouse_name, total_amount, occurred_at, status,
  need_by_date, phone, address, reason, approval_note, created_by, created_at
)
SELECT
  'LXK-DEMO-001',
  'Đại lý cấp 1 — Miền Nam',
  'BP_001',
  w.id,
  COALESCE(w.name, 'Kho tổng'),
  125000000,
  '2022-11-13 16:10:00+00',
  'Chờ duyệt',
  '2022-11-13',
  '0901456789',
  'Địa chỉ mẫu',
  'Xuất điều chuyển',
  'Đề xuất phê duyệt',
  'Nguyễn Trần Minh Hoa',
  NOW()
FROM warehouses w
WHERE NOT EXISTS (SELECT 1 FROM outbound_orders o WHERE o.order_code = 'LXK-DEMO-001')
ORDER BY w.id
LIMIT 1;

INSERT INTO outbound_order_lines (outbound_order_id, line_no, name, code, unit, unit_price, quantity, discount_pct, subtotal)
SELECT o.id, 1, 'Hàng theo lệnh', 'LX-01', 'Cái', 125000000, 1, 0, 125000000
FROM outbound_orders o
WHERE o.order_code = 'LXK-DEMO-001'
  AND NOT EXISTS (SELECT 1 FROM outbound_order_lines l WHERE l.outbound_order_id = o.id);

INSERT INTO outbound_receipts (
  receipt_code, scope, counterparty_label, total_amount, occurred_at, status,
  source_code, phone, address, inbound_receipt_ref, warehouse_name, warehouse_code, reason, contract_summary, created_by, created_at
)
SELECT
  'PXK-DEMO-NCC-001',
  'ncc',
  'Nhà cung cấp A',
  50000000,
  '2022-11-13 15:30:00+00',
  'Chờ duyệt',
  'NCCA_9843',
  '0985424661',
  '446 Minh Khai, Q2, HCM',
  'PN-REF-001',
  'Kho tổng',
  'KT_5467',
  'Xuất hàng mới về',
  'Hợp đồng mẫu',
  'Nguyễn Văn A',
  NOW()
WHERE NOT EXISTS (SELECT 1 FROM outbound_receipts r WHERE r.receipt_code = 'PXK-DEMO-NCC-001');

INSERT INTO outbound_receipt_lines (outbound_receipt_id, line_no, name, code, unit, unit_price, quantity, discount_pct, subtotal)
SELECT r.id, 1, 'Hàng mẫu', 'SP-X', 'Cái', 5000000, 10, 0, 50000000
FROM outbound_receipts r
WHERE r.receipt_code = 'PXK-DEMO-NCC-001'
  AND NOT EXISTS (SELECT 1 FROM outbound_receipt_lines l WHERE l.outbound_receipt_id = r.id);

INSERT INTO outbound_receipts (
  receipt_code, scope, counterparty_label, total_amount, occurred_at, status,
  source_code, phone, address, inbound_receipt_ref, warehouse_name, warehouse_code, reason, contract_summary, created_by, created_at
)
SELECT
  'PXK-DEMO-INT-001',
  'internal',
  'Chi nhánh Hà Nội',
  12000000,
  '2022-11-12 10:00:00+00',
  'Đã duyệt',
  'NB_HN_01',
  '0900000001',
  'Hà Nội',
  '—',
  'Kho Bắc',
  'KB_01',
  'Xuất nội bộ',
  '—',
  'Trần Văn B',
  NOW()
WHERE NOT EXISTS (SELECT 1 FROM outbound_receipts r WHERE r.receipt_code = 'PXK-DEMO-INT-001');

INSERT INTO outbound_receipt_lines (outbound_receipt_id, line_no, name, code, unit, unit_price, quantity, discount_pct, subtotal)
SELECT r.id, 1, 'Hàng nội bộ', 'NB-01', 'Cái', 12000000, 1, 0, 12000000
FROM outbound_receipts r
WHERE r.receipt_code = 'PXK-DEMO-INT-001'
  AND NOT EXISTS (SELECT 1 FROM outbound_receipt_lines l WHERE l.outbound_receipt_id = r.id);

INSERT INTO stock_audits (
  doc_code, warehouse_id, warehouse_name, audited_at, status, prepared_by,
  committee_note, header_note, approved_note, created_at
)
SELECT
  'BBKK-DEMO-001',
  w.id,
  COALESCE(w.name, 'Kho tổng'),
  '2022-11-14 09:00:00+00',
  'Chờ duyệt',
  'Nguyễn Trần Minh Hoa',
  'Hội đồng kiểm kê mẫu',
  'Biên bản định kỳ',
  '—',
  NOW()
FROM warehouses w
WHERE NOT EXISTS (SELECT 1 FROM stock_audits a WHERE a.doc_code = 'BBKK-DEMO-001')
ORDER BY w.id
LIMIT 1;

INSERT INTO stock_audit_lines (stock_audit_id, line_no, name, code, unit, book_qty, actual_qty, note)
SELECT a.id, 1, 'ĐT Samsung Galaxy Z', 'SP-001', 'Cái', 120, 118, 'Thiếu 2'
FROM stock_audits a
WHERE a.doc_code = 'BBKK-DEMO-001'
  AND NOT EXISTS (SELECT 1 FROM stock_audit_lines l WHERE l.stock_audit_id = a.id);

-- >>> migration_009_user_notifications.sql <<<
-- Hộp thư thông báo theo người dùng (in-app). Realtime: client polling; sau này có thể bổ sung SSE/WebSocket.

CREATE TABLE IF NOT EXISTS user_notifications (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind VARCHAR(20) NOT NULL DEFAULT 'info' CHECK (kind IN ('info', 'success', 'warning', 'danger')),
  title VARCHAR(500) NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link_path VARCHAR(120) NOT NULL DEFAULT '',
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created ON user_notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_notifications_user_unread ON user_notifications (user_id) WHERE read_at IS NULL;

INSERT INTO user_notifications (user_id, kind, title, body, link_path)
SELECT u.id, 'info', 'Chào mừng đến QLKH',
       'Trung tâm thông báo giúp theo dõi nghiệp vụ (lệnh nhập, duyệt…). Có thể mở rộng tích hợp realtime sau.',
       'home'
FROM users u
WHERE u.username = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM user_notifications n WHERE n.user_id = u.id AND n.title = 'Chào mừng đến QLKH'
  );

INSERT INTO user_notifications (user_id, kind, title, body, link_path, read_at)
SELECT u.id, 'success', 'Mẫu: lệnh nhập chờ duyệt',
       'Đây là thông báo mẫu (đã đọc). Khi tạo lệnh nhập kho, hệ thống sẽ gửi thông báo tương tự cho người tạo.',
       'inbound-orders',
       NOW()
FROM users u
WHERE u.username = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM user_notifications n WHERE n.user_id = u.id AND n.title = 'Mẫu: lệnh nhập chờ duyệt'
  );

-- >>> migration_010_password_reset.sql <<<
-- Quên mật khẩu: token băm SHA-256, một lần dùng, hết hạn; cần email trên users + SMTP (xem README backend).

ALTER TABLE users
ADD COLUMN IF NOT EXISTS email VARCHAR(255) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_normalized ON users (LOWER(TRIM(email)))
WHERE
  email IS NOT NULL
  AND TRIM(email) <> '';

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_hash ON password_reset_tokens (token_hash);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_unused ON password_reset_tokens (user_id)
WHERE
  used_at IS NULL;

UPDATE users
SET
  email = 'admin@example.local'
WHERE
  username = 'admin'
  AND (
    email IS NULL
    OR TRIM(email) = ''
  );
