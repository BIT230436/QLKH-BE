/** Hàng bảng dùng chung (danh mục / catalog) */

export type SupplierRow = {
  id: number;
  name: string;
  address: string | null;
  phone: string | null;
};

export type WarehouseRow = {
  id: number;
  code: string | null;
  name: string;
  address: string | null;
};

export type ProductRow = {
  id: number;
  name: string;
  unit: string;
  price: string;
};
