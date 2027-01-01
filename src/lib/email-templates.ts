// Minimal shared layout for transactional emails.
// Each template returns { subject, html, text } so callers can pass both to sendTransactionalEmail.

const BRAND = "#635BFF";
const TEXT = "#172033";
const MUTED = "#64748B";

function layout(heading: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#F7F8FA;font-family:Inter,Arial,sans-serif;color:${TEXT}">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:18px;font-weight:700;color:${BRAND};letter-spacing:-0.02em">NYX</div>
    <div style="background:#ffffff;border:1px solid #E5E7EB;border-radius:12px;padding:24px;margin-top:16px">
      <h1 style="font-size:18px;margin:0 0 12px">${heading}</h1>
      ${bodyHtml}
    </div>
    <p style="font-size:11px;color:${MUTED};margin-top:16px">NYX Finance · You received this because you have a NYX account. <a href="{{unsubscribe}}" style="color:${MUTED}">Manage email preferences</a></p>
  </div>
</body></html>`;
}

const btn = (href: string, label: string) =>
  `<p style="margin:16px 0"><a href="${href}" style="background:${BRAND};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:13px;font-weight:600">${label}</a></p>`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const welcomeEmail = (name: string, dashboardUrl: string) => ({
  subject: "Welcome to NYX",
  html: layout(`Welcome, ${esc(name)} 👋`, `<p style="font-size:13px;line-height:1.6">Your workspace is ready. Connect a gateway or explore the dashboard to start collecting payments.</p>${btn(dashboardUrl, "Open your dashboard")}`),
  text: `Welcome to NYX, ${name}.\n\nYour workspace is ready. Open your dashboard: ${dashboardUrl}`,
});

export const paymentReceiptEmail = (amount: string, reference: string, invoiceUrl: string) => ({
  subject: `Payment received — ${amount}`,
  html: layout("Payment received", `<p style="font-size:13px;line-height:1.6">We received <strong>${esc(amount)}</strong> (ref ${esc(reference)}). Your invoice and ledger are updated.</p>${btn(invoiceUrl, "View receipt")}`),
  text: `Payment received: ${amount} (ref ${reference}). Receipt: ${invoiceUrl}`,
});

export const dunningEmail = (amount: string, dueDate: string, billingUrl: string) => ({
  subject: `Payment failed — action needed`,
  html: layout("Payment failed", `<p style="font-size:13px;line-height:1.6">We couldn't collect <strong>${esc(amount)}</strong> due ${esc(dueDate)}. Update your payment method to keep your workspace active.</p>${btn(billingUrl, "Update payment method")}`),
  text: `Payment failed: ${amount} due ${dueDate}. Update your payment method: ${billingUrl}`,
});

export const teamInviteEmail = (inviter: string, orgName: string, inviteUrl: string) => ({
  subject: `${inviter} invited you to ${orgName} on NYX`,
  html: layout("You've been invited", `<p style="font-size:13px;line-height:1.6"><strong>${esc(inviter)}</strong> invited you to join <strong>${esc(orgName)}</strong> on NYX.</p>${btn(inviteUrl, "Accept invitation")}`),
  text: `${inviter} invited you to ${orgName} on NYX. Accept: ${inviteUrl}`,
});

export const payoutAlertEmail = (amount: string, reference: string, payoutsUrl: string) => ({
  subject: `Payout initiated — ${amount}`,
  html: layout("Payout initiated", `<p style="font-size:13px;line-height:1.6">A payout of <strong>${esc(amount)}</strong> (ref ${esc(reference)}) has been initiated. It typically settles within 1–2 business days.</p>${btn(payoutsUrl, "View payouts")}`),
  text: `Payout initiated: ${amount} (ref ${reference}). Track it: ${payoutsUrl}`,
});
