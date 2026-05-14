import type { ReceiptDetail } from "../repository/receipt.repository";

/** Payload trả về GET/POST chi tiết — thêm tiền bằng chữ */
export type ReceiptDetailApiResponse = ReceiptDetail & {
  total_amount_in_words: string;
};
