/** Đọc số nguyên dương (VND) sang chữ — dùng hiển thị “bằng chữ” trên phiếu */

const CH = [
  "không",
  "một",
  "hai",
  "ba",
  "bốn",
  "năm",
  "sáu",
  "bảy",
  "tám",
  "chín",
] as const;

function readTriple(n: number, showZero: boolean): string {
  const hundred = Math.floor(n / 100);
  const ten = Math.floor((n % 100) / 10);
  const unit = n % 10;
  const parts: string[] = [];

  if (hundred > 0) {
    parts.push(`${CH[hundred]} trăm`);
  } else if (showZero && (ten > 0 || unit > 0)) {
    parts.push("không trăm");
  }

  if (ten > 1) {
    parts.push(`${CH[ten]} mươi`);
    if (unit === 1) parts.push("mốt");
    else if (unit === 5) parts.push("lăm");
    else if (unit > 0) parts.push(CH[unit]);
  } else if (ten === 1) {
    parts.push("mười");
    if (unit === 5) parts.push("lăm");
    else if (unit > 0) parts.push(CH[unit]);
  } else if (ten === 0 && unit > 0) {
    if (hundred > 0 || showZero) parts.push("lẻ");
    if (unit === 5) parts.push("năm");
    else parts.push(CH[unit]);
  }

  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function readInteger(n: number): string {
  if (n === 0) return "không";
  const scales = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ", "tỷ tỷ"];
  const parts: string[] = [];
  let rest = n;
  for (let i = 0; i < scales.length && rest > 0; i += 1) {
    const triple = rest % 1000;
    rest = Math.floor(rest / 1000);
    if (triple > 0) {
      const head = readTriple(triple, rest > 0);
      const scale = scales[i];
      parts.unshift(scale ? `${head} ${scale}` : head);
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Làm tròn đồng, đọc tiếng Việt; phần lẻ < 1 đồng bỏ qua theo thông lệ chứng từ */
export function amountToVietnameseWords(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) {
    return "Không xác định";
  }
  const dong = Math.round(amount);
  if (dong === 0) {
    return "Không đồng";
  }
  const head = readInteger(dong);
  const capitalized = head.charAt(0).toUpperCase() + head.slice(1);
  return `${capitalized} đồng`;
}
