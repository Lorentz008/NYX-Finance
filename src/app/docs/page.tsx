"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Copy, Check, BookOpen, ShieldAlert, Webhook } from "lucide-react";
import { toast } from "sonner";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Lang = "curl" | "javascript" | "typescript" | "nodejs";

const EXAMPLES: Record<Lang, string> = {
  curl: `# 1. Create a simulated payment in NYX Test Mode
curl -X POST http://localhost:3000/api/v1/payments \\
  -H "Authorization: Bearer nyx_test_your_api_key" \\
  -H "Idempotency-Key: idem_cli_001" \\
  -H "Content-Type: application/json" \\
  -d '{
    "amountMinor": 149900,
    "currency": "INR",
    "method": "UPI",
    "customerEmail": "buyer@example.com",
    "simulateOutcome": "captured"
  }'

# 2. Cancel an authorized/pending payment
curl -X POST http://localhost:3000/api/v1/payments/<payment_id>/cancel \\
  -H "Authorization: Bearer nyx_test_your_api_key" \\
  -H "Content-Type: application/json" \\
  -d '{"reason": "Order cancelled before capture"}'`,
  javascript: `// Browser / Fetch API example (call from your backend, never expose secret API keys in client code)
const response = await fetch("http://localhost:3000/api/v1/payments", {
  method: "POST",
  headers: {
    "Authorization": "Bearer nyx_test_your_api_key",
    "Idempotency-Key": "idem_order_849201",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    amountMinor: 149900, // ₹1,499.00 in minor units (paise)
    currency: "INR",
    method: "UPI",
    customerName: "Aarav Mehta",
    customerEmail: "aarav@example.com",
    description: "Pro Plan Subscription",
    simulateOutcome: "captured",
  }),
});

const data = await response.json();
console.log(data.payment.id, data.payment.status);`,
  typescript: `interface CreatePaymentResponse {
  payment: { id: string; status: string; amountMinor: number; isSimulated: boolean };
  order: { id: string; receipt: string };
}

async function createNyxPayment(): Promise<CreatePaymentResponse> {
  const res = await fetch("http://localhost:3000/api/v1/payments", {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${process.env.NYX_API_KEY}\`,
      "Idempotency-Key": crypto.randomUUID(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amountMinor: 249900,
      currency: "INR",
      method: "CARD_CREDIT",
      customerEmail: "finance@acme.in",
      simulateOutcome: "captured",
    }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}`,
  nodejs: `// Node.js (v20+) server integration with Idempotency-Key and Refund flow
import crypto from "node:crypto";

const BASE_URL = process.env.NYX_BASE_URL || "http://localhost:3000";
const API_KEY = process.env.NYX_API_KEY;

async function createOrderAndRefundDemo() {
  const orderRes = await fetch(\`\${BASE_URL}/api/v1/orders\`, {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${API_KEY}\`,
      "Idempotency-Key": crypto.randomUUID(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amountMinor: 50000,
      currency: "INR",
      description: "Node SDK Order",
    }),
  });
  if (!orderRes.ok) throw new Error(await orderRes.text());
  return orderRes.json();
}

createOrderAndRefundDemo().then(console.log).catch(console.error);`,
};

const ENDPOINTS = [
  { method: "POST", path: "/api/v1/orders", desc: "Create an order in integer minor units" },
  { method: "POST", path: "/api/v1/payments", desc: "Create / simulate payment with idempotency" },
  { method: "POST", path: "/api/v1/payments/:id/capture", desc: "Capture an AUTHORIZED payment" },
  { method: "POST", path: "/api/v1/payments/:id/cancel", desc: "Cancel CREATED / PENDING / AUTHORIZED payment" },
  { method: "POST", path: "/api/v1/payments/:id/verify", desc: "Verify status with provider adapter" },
  { method: "POST", path: "/api/v1/payments/razorpay/verify", desc: "Verify live Razorpay Checkout signature" },
  { method: "POST", path: "/api/v1/refunds", desc: "Process full or partial refund" },
  { method: "POST", path: "/api/v1/webhooks/events/:eventId/retry", desc: "Redeliver a webhook event" },
  { method: "POST", path: "/api/webhooks/razorpay", desc: "Incoming Razorpay HMAC-signed webhook" },
];

const ERROR_CODES = [
  { code: "UNAUTHORIZED", status: "401", desc: "Missing or invalid session or API key token." },
  { code: "INSUFFICIENT_PERMISSIONS", status: "403", desc: "Authenticated member role lacks required RBAC scope." },
  { code: "VALIDATION_ERROR", status: "400", desc: "Request payload failed Zod schema validation." },
  { code: "IDEMPOTENCY_CONFLICT", status: "409", desc: "Idempotency-Key reused with a different request body." },
  { code: "RATE_LIMIT_EXCEEDED", status: "429", desc: "Organization or IP exceeded sliding-window rate limit." },
  { code: "LIVE_PROVIDER_NOT_CONFIGURED", status: "503", desc: "Live mode selected without authorized PSP credentials." },
];

export default function DocsPage() {
  const [lang, setLang] = useState<Lang>("curl");
  const [copied, setCopied] = useState(false);

  function copyCode() {
    navigator.clipboard.writeText(EXAMPLES[lang]);
    setCopied(true);
    toast.success("Copied snippet to clipboard");
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E7EB] pb-7">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
              <BookOpen className="h-4 w-4" /> NYX API Reference
            </div>
            <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Documentation &amp; SDK Guides</h1>
            <p className="mt-2 text-sm text-[#64748B]">
              Authenticate using Bearer API keys generated in your Developer Portal. Never embed secret keys in client-side code.
            </p>
          </div>
          <Button asChild>
            <Link href="/dashboard/api-keys">Generate API key</Link>
          </Button>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0F172A] text-slate-100 shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
                <div className="flex gap-1.5">
                  {(["curl", "javascript", "typescript", "nodejs"] as Lang[]).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setLang(l)}
                      className={cn(
                        "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                        lang === l
                          ? "bg-[#635BFF] text-white font-semibold"
                          : "bg-slate-800/70 text-slate-300 hover:text-white"
                      )}
                    >
                      {l === "curl"
                        ? "cURL"
                        : l === "nodejs"
                          ? "Node.js"
                          : l === "typescript"
                            ? "TypeScript"
                            : "JavaScript"}
                    </button>
                  ))}
                </div>
                <Button variant="ghost" size="sm" className="text-slate-300 hover:bg-slate-800 hover:text-white" onClick={copyCode}>
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>

              <pre className="overflow-x-auto p-5 font-mono text-xs leading-relaxed text-slate-100">
                <code>{EXAMPLES[lang]}</code>
              </pre>
            </div>

            <Card>
              <CardContent className="p-6">
                <h2 className="text-sm font-semibold text-[#172033]">Implemented REST Endpoints</h2>
                <div className="mt-3 space-y-2">
                  {ENDPOINTS.map((ep) => (
                    <div
                      key={ep.path}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="mr-2 rounded bg-[#635BFF]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#635BFF]">
                          {ep.method}
                        </span>
                        <span className="font-mono text-[#172033]">{ep.path}</span>
                      </div>
                      <span className="text-[#64748B]">{ep.desc}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
                  <Webhook className="h-4 w-4 text-[#635BFF]" /> Webhook Signature Verification
                </div>
                <p className="mt-2 text-xs text-[#64748B]">
                  NYX signs webhook payloads using{" "}
                  <code className="rounded bg-[#F1F3F6] px-1.5 py-0.5 font-mono text-[#172033]">
                    X-Nyx-Signature: t=&lt;unix_ts&gt;,v1=&lt;hmac_sha256&gt;
                  </code>
                  . Always verify signatures with constant-time comparison before trusting an event.
                </p>
                <pre className="mt-4 overflow-x-auto rounded-lg bg-[#0F172A] p-4 font-mono text-xs leading-relaxed text-slate-100">
{`import crypto from "crypto";

function verifyNyxSignature(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  const expected = crypto
    .createHmac("sha256", secret)
    .update(\`\${parts.t}.\${rawBody}\`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));
}`}
                </pre>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
                  <ShieldAlert className="h-4 w-4 text-[#D97706]" /> Error Codes
                </div>
                <div className="mt-4 space-y-2.5">
                  {ERROR_CODES.map((e) => (
                    <div key={e.code} className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
                      <div className="flex items-center justify-between">
                        <code className="font-mono text-[11px] font-semibold text-[#635BFF]">
                          {e.code}
                        </code>
                        <span className="font-mono text-[10px] text-[#64748B]">HTTP {e.status}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">{e.desc}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
