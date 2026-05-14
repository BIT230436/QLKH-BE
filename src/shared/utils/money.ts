/**
 * Thành tiền dòng = SL thực nhập × đơn giá — làm tròn 2 chữ số (NUMERIC trong DB).
 */
export function lineSubtotalMoney(quantityReceived: number, unitPrice: number): number {
  return parseFloat((quantityReceived * unitPrice).toFixed(2));
}

export function sumLineSubtotals(
  lines: { quantity_received: number; unit_price: number }[]
): number {
  const raw = lines.reduce((s, l) => s + lineSubtotalMoney(l.quantity_received, l.unit_price), 0);
  return parseFloat(raw.toFixed(2));
}
