/** Hàng bảng liên quan phiếu nhập kho */

export type ReceiptRow = {
  id: number;
  receipt_code: string;
  supplier_id: number;
  warehouse_id: number;
  document_date: string; // DATE as string YYYY-MM-DD
  org_unit: string | null;
  department: string | null;
  debit_account: string | null;
  credit_account: string | null;
  deliverer_name: string | null;
  source_doc_no: string | null;
  source_doc_date: string | null;
  source_doc_issuer: string | null;
  source_doc_note: string | null;
  attached_original_count: number;
  status: string;
  created_at: Date;
  total_amount: string;
};

export type ReceiptAttachmentRow = {
  id: number;
  receipt_id: number;
  label: string | null;
  file_url: string;
  sort_order: number;
};

export type ReceiptItemRow = {
  id: number;
  receipt_id: number;
  product_id: number;
  quantity_per_doc: string;
  quantity_received: string;
  unit_price: string;
  subtotal: string;
};
