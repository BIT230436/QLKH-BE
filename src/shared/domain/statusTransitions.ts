import { AppError } from "../types/errors";

/** Bộ ba (trạng thái hiện tại, hành động, trạng thái đích) — dùng chung cho chứng từ có vòng đời. */
export type StatusTransition = readonly [from: string, action: string, to: string];

function assertTransition(allowed: readonly StatusTransition[], from: string, action: string, to: string): void {
  for (const t of allowed) {
    if (t[0] === from && t[1] === action && t[2] === to) return;
  }
  throw new AppError(409, "Invalid status transition");
}

const OUTBOUND_RECEIPT: readonly StatusTransition[] = [
  ["Chờ duyệt", "approve", "Đã duyệt"],
  ["Chờ duyệt", "reject", "Từ chối"],
  ["Đã duyệt", "mark-shipped", "Đã xuất"],
  ["Đã xuất", "mark-returned", "Hoàn hàng"],
];

const INBOUND_ORDER: readonly StatusTransition[] = [
  ["Chờ duyệt", "approve", "Đã duyệt"],
  ["Chờ duyệt", "reject", "Từ chối"],
  ["Đã duyệt", "start-receiving", "Đang nhập"],
  ["Đang nhập", "complete", "Hoàn thành"],
];

const OUTBOUND_ORDER: readonly StatusTransition[] = [
  ["Chờ duyệt", "approve", "Đã duyệt"],
  ["Chờ duyệt", "reject", "Từ chối"],
  ["Đã duyệt", "start-shipping", "Đang xuất"],
  ["Đang xuất", "complete", "Hoàn thành"],
];

const STOCK_AUDIT: readonly StatusTransition[] = [
  ["Nháp", "submit", "Chờ duyệt"],
  ["Chờ duyệt", "approve", "Hoàn thành"],
  ["Nháp", "cancel", "Hủy"],
  ["Chờ duyệt", "cancel", "Hủy"],
];

export function assertOutboundReceiptTransition(from: string, action: string, to: string): void {
  assertTransition(OUTBOUND_RECEIPT, from, action, to);
}

export function assertInboundOrderTransition(from: string, action: string, to: string): void {
  assertTransition(INBOUND_ORDER, from, action, to);
}

export function assertOutboundOrderTransition(from: string, action: string, to: string): void {
  assertTransition(OUTBOUND_ORDER, from, action, to);
}

export function assertStockAuditTransition(from: string, action: string, to: string): void {
  assertTransition(STOCK_AUDIT, from, action, to);
}

/** Đã ở trạng thái đích → không UPDATE (idempotent). Ngược lại kiểm tra bảng chuyển trạng thái. */
export function shouldApplyOutboundReceiptTransition(from: string, action: string, to: string): boolean {
  if (from === to) return false;
  assertOutboundReceiptTransition(from, action, to);
  return true;
}

export function shouldApplyInboundOrderTransition(from: string, action: string, to: string): boolean {
  if (from === to) return false;
  assertInboundOrderTransition(from, action, to);
  return true;
}

export function shouldApplyOutboundOrderTransition(from: string, action: string, to: string): boolean {
  if (from === to) return false;
  assertOutboundOrderTransition(from, action, to);
  return true;
}

export function shouldApplyStockAuditTransition(from: string, action: string, to: string): boolean {
  if (from === to) return false;
  assertStockAuditTransition(from, action, to);
  return true;
}
