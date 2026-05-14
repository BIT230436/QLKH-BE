/** Bộ lọc danh sách phiếu (GET /api/receipts) */
export type ReceiptListFilters = {
  from_date?: string;
  to_date?: string;
  warehouse_id?: number;
  supplier_id?: number;
  receipt_code?: string;
  status?: "draft" | "posted";
};

export type ReceiptListPagination = {
  page: number;
  pageSize: number;
};

export type ReceiptListResult<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};
