"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, Mail, QrCode, CheckCircle2, Ban, ExternalLink } from "lucide-react";
import { formatMoney, parseMajorToMinor } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { QrCodeVisual } from "@/components/ui/qr-code-visual";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface InvoiceDetailResponse {
  invoice: {
    id: string;
    invoiceNumber: string;
    subtotalMinor: number;
    discountMinor: number;
    taxMinor: number;
    amountMinor: number;
    amountPaidMinor: number;
    currency: string;
    invoiceStatus: string;
    issueDate: string;
    dueAt: string | null;
    paymentTerms: string | null;
    notes: string | null;
    isSimulated: boolean;
    customer: { id: string; name: string; email: string; taxId?: string | null } | null;
    items: Array<{
      id: string;
      description: string;
      quantityMilli: number;
      unitPriceMinor: number;
      taxRateBps: number;
      taxMinor: number;
      lineTotalMinor: number;
    }>;
    invoicePayments: Array<{
      id: string;
      allocatedMinor: number;
      currency: string;
      note: string | null;
      recordedAt: string;
      externalTransaction: {
        id: string;
        provider: string;
        externalTransactionId: string;
      } | null;
    }>;
    qrCodes: Array<{
      id: string;
      title: string;
      qrImageUrl: string | null;
      qrPayload: string | null;
      providerShortUrl: string | null;
      status: string;
    }>;
  };
  paymentLink: { id: string; shortCode: string; providerUrl: string | null; status: string } | null;
}

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [amountMajor, setAmountMajor] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<InvoiceDetailResponse>({
    queryKey: ["invoice-detail", id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/invoices/${id}`);
      if (!res.ok) throw new Error("Failed to load invoice");
      return res.json();
    },
  });

  async function runAction(action: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/invoices/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Action failed");
      await queryClient.invalidateQueries({ queryKey: ["invoice-detail", id] });
      toast.success("Invoice updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update invoice");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendEmail() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/invoices/${id}/send`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to send invoice");
      await queryClient.invalidateQueries({ queryKey: ["invoice-detail", id] });
      toast.success(
        json.delivery?.delivered
          ? "Invoice email sent via Resend"
          : "Invoice issued (sandbox email log recorded)"
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send invoice");
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!data?.invoice) return;
    setBusy(true);
    try {
      const allocatedMinor = parseMajorToMinor(amountMajor, data.invoice.currency);
      const res = await fetch(`/api/v1/invoices/${id}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allocatedMinor, note: note.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Could not record payment");
      toast.success("Payment allocated to invoice");
      setPayModalOpen(false);
      setNote("");
      await queryClient.invalidateQueries({ queryKey: ["invoice-detail", id] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Payment allocation failed");
    } finally {
      setBusy(false);
    }
  }

  if (isLoading || !data) {
    return <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />;
  }

  const { invoice, paymentLink } = data;
  const remaining = Math.max(0, invoice.amountMinor - invoice.amountPaidMinor);
  const latestQr = invoice.qrCodes[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/invoices">
            <Button variant="secondary" size="icon" aria-label="Back to invoices">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-mono text-xl font-semibold text-[#172033]">
                {invoice.invoiceNumber}
              </h1>
              <StatusBadge status={invoice.invoiceStatus} />
            </div>
            <p className="text-xs text-[#64748B]">
              {invoice.customer?.name} · Issued {invoice.issueDate.slice(0, 10)}
              {invoice.dueAt ? ` · Due ${invoice.dueAt.slice(0, 10)}` : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <a href={`/api/v1/invoices/${invoice.id}/pdf`}>
            <Button variant="secondary" size="sm">
              <Download className="mr-1.5 h-3.5 w-3.5" /> PDF
            </Button>
          </a>
          {invoice.invoiceStatus !== "CANCELLED" && (
            <Button variant="secondary" size="sm" disabled={busy} onClick={handleSendEmail}>
              <Mail className="mr-1.5 h-3.5 w-3.5" /> Send Email
            </Button>
          )}
          {invoice.invoiceStatus === "DRAFT" && (
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => runAction("issue")}>
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Issue
            </Button>
          )}
          {remaining > 0 && invoice.invoiceStatus !== "CANCELLED" && (
            <Button
              size="sm"
              onClick={() => {
                setAmountMajor((remaining / 100).toFixed(2));
                setPayModalOpen(true);
              }}
            >
              Record Payment
            </Button>
          )}
          {invoice.amountPaidMinor === 0 &&
            invoice.invoiceStatus !== "CANCELLED" && (
              <Button
                variant="danger-outline"
                size="sm"
                disabled={busy}
                onClick={() => runAction("cancel")}
              >
                <Ban className="mr-1.5 h-3.5 w-3.5" /> Cancel
              </Button>
            )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Line Items</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] uppercase text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5">Qty</th>
                    <th className="px-4 py-2.5">Unit Price</th>
                    <th className="px-4 py-2.5">Tax</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {invoice.items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-4 py-2.5 font-medium text-[#172033]">{item.description}</td>
                      <td className="px-4 py-2.5 text-[#475569]">
                        {(item.quantityMilli / 1000).toFixed(item.quantityMilli % 1000 === 0 ? 0 : 2)}
                      </td>
                      <td className="px-4 py-2.5 text-[#475569]">
                        {formatMoney(item.unitPriceMinor, invoice.currency)}
                      </td>
                      <td className="px-4 py-2.5 text-[#475569]">
                        {formatMoney(item.taxMinor, invoice.currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                        {formatMoney(item.lineTotalMinor, invoice.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="border-t border-[#E5E7EB] bg-[#F7F8FA] p-4 text-xs space-y-1.5">
                <div className="flex justify-between text-[#475569]">
                  <span>Subtotal</span>
                  <span>{formatMoney(invoice.subtotalMinor, invoice.currency)}</span>
                </div>
                <div className="flex justify-between text-[#475569]">
                  <span>Tax</span>
                  <span>{formatMoney(invoice.taxMinor, invoice.currency)}</span>
                </div>
                <div className="flex justify-between font-semibold text-[#172033] pt-1 border-t border-[#E5E7EB]">
                  <span>Invoice Total</span>
                  <span>{formatMoney(invoice.amountMinor, invoice.currency)}</span>
                </div>
                <div className="flex justify-between text-[#16A36A]">
                  <span>Amount Paid</span>
                  <span>{formatMoney(invoice.amountPaidMinor, invoice.currency)}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-[#172033]">
                  <span>Balance Due</span>
                  <span>{formatMoney(remaining, invoice.currency)}</span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Invoice Payment History</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {invoice.invoicePayments.length === 0 ? (
                <p className="text-[#64748B]">
                  No verified payments allocated yet. Issuing an invoice does not mark money as collected until a payment is recorded.
                </p>
              ) : (
                invoice.invoicePayments.map((ip) => (
                  <div
                    key={ip.id}
                    className="flex items-center justify-between rounded-lg border border-[#E5E7EB] p-3"
                  >
                    <div>
                      <div className="font-semibold text-[#172033]">
                        {formatMoney(ip.allocatedMinor, ip.currency)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {ip.note || "Payment"} · {ip.recordedAt.slice(0, 10)}
                      </div>
                    </div>
                    {ip.externalTransaction && (
                      <span className="rounded bg-[#ECFDF5] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#16A36A]">
                        {ip.externalTransaction.provider.toUpperCase()} ·{" "}
                        {ip.externalTransaction.externalTransactionId}
                      </span>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Collection Options</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              {paymentLink && (
                <div className="rounded-lg border border-[#E5E7EB] p-3">
                  <div className="font-semibold text-[#172033]">Attached Payment Link</div>
                  <div className="mt-1 truncate font-mono text-[11px] text-[#635BFF]">
                    {paymentLink.providerUrl || `/pay/${paymentLink.shortCode}`}
                  </div>
                  <Link
                    href={paymentLink.providerUrl || `/pay/${paymentLink.shortCode}`}
                    target="_blank"
                    className="mt-2 inline-flex items-center gap-1 font-medium text-[#635BFF] hover:underline"
                  >
                    Open Checkout <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              )}

              {latestQr ? (
                <QrCodeVisual
                  title={latestQr.title}
                  qrImageUrl={latestQr.qrImageUrl}
                  qrPayload={latestQr.qrPayload || latestQr.providerShortUrl}
                  size={150}
                />
              ) : (
                remaining > 0 &&
                invoice.invoiceStatus !== "CANCELLED" && (
                  <Button
                    variant="secondary"
                    className="w-full"
                    disabled={busy}
                    onClick={() => runAction("attach_qr")}
                  >
                    <QrCode className="mr-1.5 h-3.5 w-3.5" /> Generate Invoice QR
                  </Button>
                )
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={payModalOpen} onOpenChange={setPayModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Invoice Payment</DialogTitle>
            <DialogDescription>
              Allocate a partial or full payment against {invoice.invoiceNumber} (Remaining:{" "}
              {formatMoney(remaining, invoice.currency)}).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRecordPayment} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Amount ({invoice.currency})</Label>
              <Input value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>Reference / Note</Label>
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Wire transfer ref #8821 or Partial installment"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPayModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Recording..." : "Confirm Allocation"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
