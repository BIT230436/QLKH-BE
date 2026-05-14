import nodemailer from "nodemailer";
import { env } from "../config/env";

type MailPayload = {
  to: string;
  username: string;
  resetUrl: string;
};

/**
 * Gửi email đặt lại mật khẩu qua SMTP nếu đã cấu hình; ngược lại ghi log URL (chỉ khi không phải production).
 */
export async function sendPasswordResetEmail(payload: MailPayload): Promise<void> {
  const { to, username, resetUrl } = payload;
  const subject = "QLKH — Đặt lại mật khẩu";
  const text = [
    `Xin chào ${username},`,
    "",
    "Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản QLKH.",
    "Mở liên kết sau (có hiệu lực trong 60 phút):",
    resetUrl,
    "",
    "Nếu bạn không yêu cầu, hãy bỏ qua email này.",
  ].join("\n");

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:system-ui,Segoe UI,sans-serif;line-height:1.5;color:#0f172a;">
  <p>Xin chào <strong>${escapeHtml(username)}</strong>,</p>
  <p>Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản <strong>QLKH</strong>.</p>
  <p><a href="${escapeAttr(resetUrl)}" style="display:inline-block;padding:10px 18px;background:#0f172a;color:#fff;text-decoration:none;border-radius:8px;">Đặt lại mật khẩu</a></p>
  <p style="font-size:13px;color:#64748b;">Liên kết có hiệu lực trong 60 phút. Nếu không phải bạn, hãy bỏ qua.</p>
  <p style="font-size:12px;color:#94a3b8;word-break:break-all;">${escapeHtml(resetUrl)}</p>
</body>
</html>`;

  if (env.smtp.host) {
    const transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.secure,
      auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
    });
    await transporter.sendMail({
      from: env.smtp.from,
      to,
      subject,
      text,
      html,
    });
    return;
  }

  if (env.nodeEnv !== "production") {
    console.info("[password-reset] SMTP chưa cấu hình — liên kết đặt lại (chỉ môi trường dev/test):\n%s", resetUrl);
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, "&#39;");
}
