import { logStructured } from "@/lib/audit";

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  previewUrl?: string;
  fromOverride?: string | null;
  replyTo?: string | null;
}): Promise<{ delivered: boolean; mode: "resend" | "sandbox_log" }> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = params.fromOverride?.trim() || process.env.EMAIL_FROM || "NYX <noreply@nyxpay.dev>";

  if (!apiKey) {
    logStructured("info", "transactional_email_sandbox_preview", {
      to: params.to,
      subject: params.subject,
      hasPreviewUrl: Boolean(params.previewUrl),
    });
    return { delivered: false, mode: "sandbox_log" };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        ...(params.replyTo?.trim() ? { reply_to: params.replyTo.trim() } : {}),
        subject: params.subject,
        html: params.html,
        ...(params.text ? { text: params.text } : {}),
      }),
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) {
      logStructured("warn", "transactional_email_failed", {
        status: res.status,
      });
      return { delivered: false, mode: "resend" };
    }
    return { delivered: true, mode: "resend" };
  } catch (err) {
    logStructured("error", "transactional_email_error", {
      message: err instanceof Error ? err.message : "unknown",
    });
    return { delivered: false, mode: "resend" };
  }
}
