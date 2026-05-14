/** Request body when creating an inbound warehouse receipt (mở rộng 01-VT) */

export type CreateReceiptAttachmentInput = {
  label?: string;
  file_url: string;
};

export type CreateReceiptItemInput = {
  product_id: number;
  /** SL theo chứng từ (mẫu cột 1) */
  quantity_per_doc: number;
  /** SL thực nhập (mẫu cột 2); thành tiền = quantity_received × unit_price */
  quantity_received: number;
  unit_price: number;
};

export type CreateReceiptInput = {
  receipt_code: string;
  supplier_id: number;
  warehouse_id: number;
  /** Ngày chứng từ YYYY-MM-DD */
  document_date: string;
  org_unit?: string;
  department?: string;
  debit_account?: string;
  credit_account?: string;
  deliverer_name?: string;
  source_doc_no?: string;
  source_doc_date?: string;
  source_doc_issuer?: string;
  source_doc_note?: string;
  attached_original_count?: number;
  /** draft = nháp (chưa xác nhận), posted = đã ghi nhận */
  status?: "draft" | "posted";
  /** Liên kết file chứng từ (URL https) — không upload binary trong MVP */
  attachments?: CreateReceiptAttachmentInput[];
  items: CreateReceiptItemInput[];
};
