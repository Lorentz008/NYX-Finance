"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Copy, CreditCard, FlaskConical, Landmark, Lock, QrCode, Smartphone, XCircle } from "lucide-react";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { QrCodeVisual } from "@/components/ui/qr-code-visual";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatMoney, getCurrencyDecimals, parseMajorToMinor } from "@/lib/money";
import { buildUpiPaymentUri } from "@/lib/payments/upi-and-bank";

interface PublicLinkData {
  id: string;
  shortCode: string;
  title: string;
  description: string | null;
  referenceId?: string | null;
  amountMinor: number;
  amountPaidMinor: number;
  currency: string;
  allowPartial: boolean;
  status: string;
  customerName: string | null;
  customerEmail: string | null;
  provider: string;
  isSimulated: boolean;
  expiresAt: string | null;
  organization: {
    name: string;
    supportEmail: string | null;
    mode: string;
    isDemo: boolean;
  };
  invoiceSummary?: {
    kind?: string | null;
    invoiceNumber: string;
    discountMinor: number;
    dueAt: string | null;
    rollNumber: string | null;
    skuReference?: string | null;
    productionStage?: string | null;
    program: string | null;
    batch: string | null;
    campaignTitle: string | null;
    items: Array<{ description: string; lineTotalMinor: number }>;
  } | null;
  razorpayCheckout?: {
    available: boolean;
    mode: string;
  };
  stripeCheckout?: {
    available: boolean;
    hasPublishableKey: boolean;
    mode: string;
    hostedUrl: string | null;
  };
  paypalCheckout?: {
    available: boolean;
    mode: string;
  };
  highValueAdvisory?: {
    upiCapExceeded: boolean;
    upiSingleTrancheLimitMinor: number;
    recommendedSplitMinor: number;
    estimatedGatewayFeeSavedMinor: number;
  };
  railAdvisory?: {
    hasDegradedGateway: boolean;
    recommendedFallback: string | null;
    message: string | null;
  };
  hasActivePromos?: boolean;
  branding?: {
    brandDisplayName: string;
    primaryColorHex: string;
    logoUrl: string | null;
    receiptFooterNote: string | null;
  } | null;
  receivingChannels?: {
    upiUri: string | null;
    upiVpa: string | null;
    upiPayeeName: string | null;
    bankTransfer: {
      bankName: string;
      bankBranch?: string | null;
      accountHolderName: string | null;
      accountNumber: string | null;
      ifscOrRoutingCode: string | null;
      ifscVerified?: boolean;
      pennyDropVerifiedName?: string | null;
      swiftOrBic: string | null;
      iban: string | null;
      bankCurrency: string;
      instructions: string | null;
      referenceCode: string;
    } | null;
  };
}

export default function PublicPaymentLinkPage() {
  const params = useParams<{ shortCode: string }>();
  const shortCode = params.shortCode;

  const [link, setLink] = useState<PublicLinkData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [method, setMethod] = useState("UPI");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [partialMajor, setPartialMajor] = useState("");
  const [outcome, setOutcome] = useState<"captured" | "failed">("captured");
  const [submitting, setSubmitting] = useState(false);
  const [razorpayBusy, setRazorpayBusy] = useState(false);
  const [stripeBusy, setStripeBusy] = useState(false);
  const [paypalBusy, setPaypalBusy] = useState(false);
  const [stripeMounted, setStripeMounted] = useState(false);
  const [stripeIntentId, setStripeIntentId] = useState<string | null>(null);
  const [stripeRuntime, setStripeRuntime] = useState<{
    stripe: {
      confirmPayment: (opts: {
        elements: unknown;
        confirmParams: { return_url: string };
        redirect: "if_required";
      }) => Promise<{ error?: { message?: string }; paymentIntent?: { id: string; status: string } }>;
    };
    elements: unknown;
  } | null>(null);
  const [receipt, setReceipt] = useState<{
    id: string;
    status: string;
    amountMinor: number;
    verified?: boolean;
    providerLabel?: string;
  } | null>(null);
  const [utrReference, setUtrReference] = useState("");
  const [utrMethod, setUtrMethod] = useState<"UPI" | "BANK_TRANSFER">("UPI");
  const [utrSubmitting, setUtrSubmitting] = useState(false);
  const [utrSubmittedId, setUtrSubmittedId] = useState<string | null>(null);
  const [promoCodeInput, setPromoCodeInput] = useState("");
  const [promoLoading, setPromoLoading] = useState(false);
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    discountMinor: number;
    finalAmountMinor: number;
  } | null>(null);

  async function handleApplyPromo(e: React.FormEvent) {
    e.preventDefault();
    if (!link || !promoCodeInput.trim()) return;
    setPromoLoading(true);
    try {
      const res = await fetch(`/api/pay/${shortCode}/promo-rto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          promoCode: promoCodeInput.trim(),
          buyerEmail: customerEmail.trim() || undefined,
          isPrepaid: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not verify promo code");
      if (!json.promo?.valid) {
        toast.error(json.promo?.reason || "Invalid promo code");
        return;
      }
      setAppliedPromo({
        code: json.promo.code,
        discountMinor: json.promo.discountMinor,
        finalAmountMinor: json.promo.finalAmountMinor,
      });
      const dec = getCurrencyDecimals(link.currency);
      setPartialMajor((json.promo.finalAmountMinor / 10 ** dec).toFixed(dec));
      toast.success(
        `Promo ${json.promo.code} applied (-${formatMoney(json.promo.discountMinor, link.currency)})`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to apply promo");
    } finally {
      setPromoLoading(false);
    }
  }

  async function loadLink() {
    setLoading(true);
    try {
      const res = await fetch(`/api/pay/${shortCode}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Payment link unavailable");
      setLink(json.paymentLink);
      setCustomerName(json.paymentLink.customerName || "");
      setCustomerEmail(json.paymentLink.customerEmail || "");
      const remaining = Math.max(0, json.paymentLink.amountMinor - json.paymentLink.amountPaidMinor);
      const dec = getCurrencyDecimals(json.paymentLink.currency);
      setPartialMajor((remaining / 10 ** dec).toFixed(dec));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load link");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!shortCode) return;
    loadLink();

    const params = new URLSearchParams(window.location.search);
    const paypalToken = params.get("token");
    if (params.get("paypalReturn") === "1" && paypalToken) {
      void (async () => {
        setPaypalBusy(true);
        try {
          const res = await fetch(`/api/pay/${shortCode}/paypal-verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paypalOrderId: paypalToken }),
          });
          const json = await res.json();
          if (!res.ok) throw new Error(json?.error?.message || "PayPal capture failed.");
          setReceipt({ ...json.payment, verified: true, providerLabel: "PayPal" });
          setLink((prev) => (prev ? { ...prev, ...json.paymentLink } : prev));
          toast.success("Payment captured and verified via PayPal");
          window.history.replaceState({}, "", `/pay/${shortCode}`);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not verify PayPal payment");
        } finally {
          setPaypalBusy(false);
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortCode]);

  async function handlePayPalCheckout() {
    if (!link) return;
    setPaypalBusy(true);
    try {
      const amountMinor = link.allowPartial ? parseMajorToMinor(partialMajor, link.currency) : undefined;
      const res = await fetch(`/api/pay/${shortCode}/paypal-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountMinor,
          customerName: customerName || undefined,
          customerEmail: customerEmail || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not initialize PayPal Checkout");
      if (json.approvalUrl) {
        window.location.href = json.approvalUrl;
        return;
      }
      throw new Error("PayPal approval link unavailable.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "PayPal initialization failed");
      setPaypalBusy(false);
    }
  }

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    if (!link) return;
    setSubmitting(true);
    try {
      const amountMinor = link.allowPartial ? parseMajorToMinor(partialMajor, link.currency) : undefined;
      const res = await fetch(`/api/pay/${shortCode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method,
          amountMinor,
          customerName: customerName || undefined,
          customerEmail: customerEmail || undefined,
          simulateOutcome: outcome,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Payment failed");
      setReceipt(json.payment);
      setLink((prev) => (prev ? { ...prev, ...json.paymentLink } : prev));
      if (json.payment.status === "CAPTURED") {
        toast.success("Simulated payment captured");
      } else {
        toast.error("Simulated payment declined");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error processing payment");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitUtr(e: React.FormEvent) {
    e.preventDefault();
    if (!link) return;
    setUtrSubmitting(true);
    try {
      const amountMinor = link.allowPartial
        ? parseMajorToMinor(partialMajor, link.currency)
        : Math.max(1, link.amountMinor - link.amountPaidMinor);
      const res = await fetch(`/api/pay/${shortCode}/submit-utr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          utrReference: utrReference.trim(),
          amountMinor,
          method: utrMethod,
          payerName: customerName.trim() || undefined,
          payerEmail: customerEmail.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not submit UTR");
      setUtrSubmittedId(json.transaction?.utrReference || utrReference.trim());
      setUtrReference("");
      toast.success("UTR submitted for merchant verification");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit reference");
    } finally {
      setUtrSubmitting(false);
    }
  }

  function loadRazorpayScript(): Promise<boolean> {
    if (typeof window === "undefined") return Promise.resolve(false);
    const w = window as unknown as { Razorpay?: unknown };
    if (w.Razorpay) return Promise.resolve(true);

    return new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  }

  async function handleRazorpayCheckout() {
    if (!link) return;
    setRazorpayBusy(true);
    try {
      const loaded = await loadRazorpayScript();
      if (!loaded) {
        throw new Error("Could not load Razorpay Checkout SDK. Check network/ad-blocker.");
      }

      const amountMinor = link.allowPartial
        ? parseMajorToMinor(partialMajor, link.currency)
        : undefined;

      const orderRes = await fetch(`/api/pay/${shortCode}/razorpay-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountMinor,
          customerName: customerName.trim() || undefined,
          customerEmail: customerEmail.trim() || undefined,
        }),
      });
      const orderJson = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(orderJson?.error?.message || "Failed to initialize Razorpay order.");
      }

      type RzpInstance = { open: () => void };
      type RzpCtor = new (opts: Record<string, unknown>) => RzpInstance;
      const w = window as unknown as { Razorpay?: RzpCtor };
      if (!w.Razorpay) {
        throw new Error("Razorpay Checkout global unavailable.");
      }

      const rzp = new w.Razorpay({
        key: orderJson.keyId,
        amount: orderJson.amountMinor,
        currency: orderJson.currency,
        name: orderJson.businessName,
        description: orderJson.description,
        order_id: orderJson.razorpayOrderId,
        prefill: orderJson.prefill,
        theme: { color: "#635BFF" },
        modal: {
          ondismiss: () => setRazorpayBusy(false),
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verifyRes = await fetch(`/api/pay/${shortCode}/razorpay-verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              }),
            });
            const verifyJson = await verifyRes.json();
            if (!verifyRes.ok) {
              throw new Error(
                verifyJson?.error?.message || "Signature verification failed."
              );
            }
            setReceipt({ ...verifyJson.payment, verified: true });
            setLink((prev) => (prev ? { ...prev, ...verifyJson.paymentLink } : prev));
            toast.success("Payment verified via Razorpay");
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Payment verification failed");
          } finally {
            setRazorpayBusy(false);
          }
        },
      });
      rzp.open();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to launch Razorpay checkout");
      setRazorpayBusy(false);
    }
  }

  function loadStripeJsScript(): Promise<boolean> {
    if (typeof window === "undefined") return Promise.resolve(false);
    const w = window as unknown as { Stripe?: unknown };
    if (w.Stripe) return Promise.resolve(true);

    return new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = "https://js.stripe.com/v3/";
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  }

  async function handleStartStripeElements() {
    if (!link) return;
    setStripeBusy(true);
    try {
      const loaded = await loadStripeJsScript();
      if (!loaded) {
        throw new Error("Could not load Stripe.js SDK.");
      }

      const amountMinor = link.allowPartial
        ? parseMajorToMinor(partialMajor, link.currency)
        : undefined;

      const intentRes = await fetch(`/api/pay/${shortCode}/stripe-intent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountMinor,
          customerName: customerName.trim() || undefined,
          customerEmail: customerEmail.trim() || undefined,
        }),
      });
      const intentJson = await intentRes.json();
      if (!intentRes.ok) {
        throw new Error(intentJson?.error?.message || "Failed to initialize Stripe PaymentIntent.");
      }
      if (!intentJson.publishableKey) {
        if (intentJson.hostedCheckoutUrl) {
          window.location.href = intentJson.hostedCheckoutUrl;
          return;
        }
        throw new Error("Stripe publishable key (pk_...) not configured on this connection.");
      }

      type StripeElementsInstance = {
        create: (type: "payment") => { mount: (selector: string) => void };
      };
      type StripeInstance = {
        elements: (opts: { clientSecret: string }) => StripeElementsInstance;
        confirmPayment: (opts: {
          elements: unknown;
          confirmParams: { return_url: string };
          redirect: "if_required";
        }) => Promise<{ error?: { message?: string }; paymentIntent?: { id: string; status: string } }>;
      };
      type StripeCtor = (pk: string) => StripeInstance;

      const w = window as unknown as { Stripe?: StripeCtor };
      if (!w.Stripe) {
        throw new Error("Stripe.js global unavailable.");
      }

      const stripe = w.Stripe(intentJson.publishableKey);
      const elements = stripe.elements({ clientSecret: intentJson.clientSecret });
      setStripeRuntime({ stripe, elements });
      setStripeIntentId(intentJson.paymentIntentId);
      setStripeMounted(true);

      requestAnimationFrame(() => {
        const container = document.getElementById("nyx-stripe-payment-element");
        if (container) {
          container.innerHTML = "";
          const paymentElement = elements.create("payment");
          paymentElement.mount("#nyx-stripe-payment-element");
        }
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not initialize Stripe checkout");
    } finally {
      setStripeBusy(false);
    }
  }

  async function handleConfirmStripePayment() {
    if (!stripeRuntime || !stripeIntentId || !link) return;
    setStripeBusy(true);
    try {
      const result = await stripeRuntime.stripe.confirmPayment({
        elements: stripeRuntime.elements,
        confirmParams: { return_url: window.location.href },
        redirect: "if_required",
      });

      if (result.error) {
        throw new Error(result.error.message || "Card confirmation failed.");
      }

      const piId = result.paymentIntent?.id || stripeIntentId;
      const verifyRes = await fetch(`/api/pay/${shortCode}/stripe-verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentIntentId: piId }),
      });
      const verifyJson = await verifyRes.json();
      if (!verifyRes.ok) {
        throw new Error(verifyJson?.error?.message || "Stripe payment verification failed.");
      }

      setReceipt({ ...verifyJson.payment, verified: true, providerLabel: "Stripe" });
      setLink((prev) => (prev ? { ...prev, ...verifyJson.paymentLink } : prev));
      setStripeMounted(false);
      toast.success("Payment verified via Stripe");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Stripe payment failed");
    } finally {
      setStripeBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] text-sm text-[#64748B]">
        Loading NYX Checkout...
      </div>
    );
  }

  if (error || !link) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 text-center">
        <NyxLogo size="md" />
        <h1 className="mt-6 text-xl font-semibold text-[#172033]">Payment Link Not Found</h1>
        <p className="mt-2 text-xs text-[#64748B]">{error}</p>
      </div>
    );
  }

  const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
  const payable = link.status === "ACTIVE" || link.status === "PARTIALLY_PAID";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <div className="mb-6 flex items-center gap-3">
        {link.branding?.logoUrl ? (
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={link.branding.logoUrl}
              alt={link.branding.brandDisplayName}
              className="h-9 w-9 rounded-lg object-contain"
            />
            <span className="text-base font-bold text-[#172033]">
              {link.branding.brandDisplayName}
            </span>
          </div>
        ) : link.branding ? (
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-lg text-xs font-bold text-white"
              style={{ backgroundColor: link.branding.primaryColorHex }}
            >
              {link.branding.brandDisplayName.slice(0, 2).toUpperCase()}
            </div>
            <span className="text-base font-bold text-[#172033]">
              {link.branding.brandDisplayName}
            </span>
          </div>
        ) : (
          <NyxLogo size="md" />
        )}
      </div>

      <Card className="w-full max-w-lg shadow-nyx-md">
        <CardContent className="p-6 sm:p-8">
          <div className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] pb-4">
            <div>
              <div className="text-xs font-medium text-[#64748B]">{link.organization.name}</div>
              <h1 className="mt-1 text-xl font-semibold text-[#172033]">{link.title}</h1>
              {link.description && (
                <p className="mt-1 text-xs text-[#64748B]">{link.description}</p>
              )}
            </div>
            <StatusBadge status={link.status} />
          </div>

          {link.isSimulated && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
              <FlaskConical className="h-4 w-4 shrink-0 text-[#D97706]" />
              <span>
                <strong>TEST CHECKOUT</strong> — Simulated payment using MockPaymentProvider. Never enter real card or PIN data.
              </span>
            </div>
          )}

          {(link.invoiceSummary || link.referenceId) && (
            <div className="mt-4 rounded-xl border border-[#E5E7EB] bg-white p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[#172033]">
                  {link.invoiceSummary?.kind === "BESPOKE_COUTURE"
                    ? `Couture Ref: ${link.invoiceSummary.skuReference || link.invoiceSummary.invoiceNumber}`
                    : link.invoiceSummary?.rollNumber
                      ? `ID / Roll No: ${link.invoiceSummary.rollNumber}`
                      : `Reference: ${link.referenceId}`}
                </div>
                {link.invoiceSummary?.invoiceNumber && (
                  <span className="font-mono text-[11px] text-[#64748B]">
                    {link.invoiceSummary.invoiceNumber}
                  </span>
                )}
              </div>
              {(link.invoiceSummary?.program || link.invoiceSummary?.batch || link.invoiceSummary?.productionStage) && (
                <div className="mt-0.5 text-[11px] text-[#64748B]">
                  {[
                    link.invoiceSummary.productionStage
                      ? `Stage: ${link.invoiceSummary.productionStage.replace(/_/g, " ")}`
                      : null,
                    link.invoiceSummary.program,
                    link.invoiceSummary.batch,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
              {link.invoiceSummary && link.invoiceSummary.items.length > 0 && (
                <div className="mt-2.5 space-y-1 border-t border-[#F1F5F9] pt-2">
                  {link.invoiceSummary.items.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between text-[11px] text-[#475569]">
                      <span>{item.description}</span>
                      <span className="nyx-num font-medium text-[#172033]">
                        {formatMoney(item.lineTotalMinor, link.currency)}
                      </span>
                    </div>
                  ))}
                  {link.invoiceSummary.discountMinor > 0 && (
                    <div className="flex items-center justify-between text-[11px] text-[#16A36A]">
                      <span>Scholarship / Fee Waiver</span>
                      <span className="nyx-num font-medium">
                        -{formatMoney(link.invoiceSummary.discountMinor, link.currency)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-xs">
            <div>
              <div className="text-[#64748B]">Total Amount</div>
              <div className="nyx-num mt-0.5 text-lg font-semibold text-[#172033]">
                {formatMoney(link.amountMinor, link.currency)}
              </div>
            </div>
            <div>
              <div className="text-[#64748B]">Balance Remaining</div>
              <div className="nyx-num mt-0.5 text-lg font-semibold text-[#16A36A]">
                {formatMoney(remainingMinor, link.currency)}
              </div>
            </div>
          </div>

          {receipt && (
            <div
              className={
                receipt.status === "CAPTURED"
                  ? "mt-4 flex items-center gap-3 rounded-xl border border-[#16A36A]/30 bg-[#ECFDF5] p-4 text-xs"
                  : "mt-4 flex items-center gap-3 rounded-xl border border-[#DC4545]/30 bg-[#FEF2F2] p-4 text-xs"
              }
            >
              {receipt.status === "CAPTURED" ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#16A36A]" />
              ) : (
                <XCircle className="h-5 w-5 shrink-0 text-[#DC4545]" />
              )}
              <div>
                <div className="font-semibold text-[#172033]">
                  {receipt.verified
                    ? `Verified ${receipt.providerLabel || "Gateway"} Payment Captured`
                    : receipt.status === "CAPTURED"
                      ? "Simulated Payment Succeeded"
                      : "Simulated Payment Failed"}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                  ID: {receipt.id} · {formatMoney(receipt.amountMinor, link.currency)}
                </div>
              </div>
            </div>
          )}

          {payable ? (
            <div className="mt-5 space-y-5">
              {/* Smart Multi-Gateway Failover Health Notice */}
              {link.railAdvisory?.hasDegradedGateway && link.railAdvisory.message && (
                <div className="rounded-xl border border-[#DC4545]/30 bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]">
                  <div className="font-semibold">Smart Rail Failover Advisory</div>
                  <p className="mt-0.5 text-[11px]">{link.railAdvisory.message}</p>
                </div>
              )}

              {/* Promo Code & Prepaid Savings */}
              {link.hasActivePromos && (
                <form
                  onSubmit={handleApplyPromo}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-xs"
                >
                  <Input
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder="Enter promo code (e.g. UPI2)"
                    className="h-8 flex-1 bg-white uppercase"
                  />
                  <Button type="submit" size="sm" variant="secondary" disabled={promoLoading}>
                    {promoLoading ? "Checking..." : "Apply Promo"}
                  </Button>
                  {appliedPromo && (
                    <div className="w-full text-[11px] font-medium text-[#16A36A]">
                      Applied {appliedPromo.code}: saved {formatMoney(appliedPromo.discountMinor, link.currency)} (payable {formatMoney(appliedPromo.finalAmountMinor, link.currency)})
                    </div>
                  )}
                </form>
              )}

              {/* Live Embedded Stripe PaymentElement (Cards / Apple Pay / Google Pay / Link) */}
              {link.stripeCheckout?.available && (
                <div className="space-y-3 rounded-xl border border-[#635BFF]/30 bg-[#EEF2FF]/60 p-4">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-[#172033]">
                      Pay via Stripe (Cards · Apple Pay · Google Pay · Bank)
                    </div>
                    <span className="rounded bg-[#635BFF] px-2 py-0.5 text-[10px] font-semibold text-white">
                      Stripe {link.stripeCheckout.mode}
                    </span>
                  </div>

                  {stripeMounted ? (
                    <div className="space-y-3">
                      <div
                        id="nyx-stripe-payment-element"
                        className="rounded-lg border border-[#E5E7EB] bg-white p-3"
                      />
                      <Button
                        type="button"
                        className="w-full"
                        disabled={stripeBusy}
                        onClick={handleConfirmStripePayment}
                      >
                        <Lock className="mr-1.5 h-4 w-4" />
                        {stripeBusy
                          ? "Confirming with Stripe..."
                          : `Confirm & Pay ${formatMoney(remainingMinor, link.currency)}`}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {link.stripeCheckout.hasPublishableKey && (
                        <Button
                          type="button"
                          className="w-full"
                          disabled={stripeBusy}
                          onClick={handleStartStripeElements}
                        >
                          <CreditCard className="mr-1.5 h-4 w-4" />
                          {stripeBusy
                            ? "Loading Stripe Card Form..."
                            : `Pay ${formatMoney(remainingMinor, link.currency)} Inline with Stripe`}
                        </Button>
                      )}
                      {link.stripeCheckout.hostedUrl && (
                        <Button asChild type="button" variant="secondary" className="w-full">
                          <a href={link.stripeCheckout.hostedUrl}>
                            Open Stripe Hosted Checkout Page
                          </a>
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Live PayPal Checkout */}
              {link.paypalCheckout?.available && (
                <div className="space-y-3 rounded-xl border border-[#003087]/25 bg-[#F0F6FF] p-4">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-[#172033]">
                      Pay Globally with PayPal (Cards &amp; PayPal Wallet)
                    </div>
                    <span className="rounded bg-[#003087] px-2 py-0.5 text-[10px] font-semibold text-white">
                      PayPal {link.paypalCheckout.mode}
                    </span>
                  </div>
                  <Button
                    type="button"
                    className="w-full bg-[#0070BA] text-white hover:bg-[#005EA6]"
                    disabled={paypalBusy}
                    onClick={handlePayPalCheckout}
                  >
                    <CreditCard className="mr-1.5 h-4 w-4" />
                    {paypalBusy
                      ? "Connecting to PayPal..."
                      : `Pay ${formatMoney(remainingMinor, link.currency)} with PayPal`}
                  </Button>
                </div>
              )}

              {/* Live Razorpay Checkout.js Modal (Cards / UPI / NetBanking / Wallets) */}
              {link.razorpayCheckout?.available && (
                <div className="space-y-3 rounded-xl border border-[#635BFF]/30 bg-[#EEF2FF]/60 p-4">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-[#172033]">
                      Pay Instantly Online (Cards · UPI · NetBanking · Wallets)
                    </div>
                    <span className="rounded bg-[#635BFF] px-2 py-0.5 text-[10px] font-semibold text-white">
                      Razorpay {link.razorpayCheckout.mode}
                    </span>
                  </div>
                  {link.allowPartial && (
                    <div>
                      <Label>Pay Amount ({link.currency})</Label>
                      <Input
                        value={partialMajor}
                        onChange={(e) => setPartialMajor(e.target.value)}
                      />
                    </div>
                  )}
                  <Button
                    type="button"
                    className="w-full"
                    disabled={razorpayBusy}
                    onClick={handleRazorpayCheckout}
                  >
                    <CreditCard className="mr-1.5 h-4 w-4" />
                    {razorpayBusy
                      ? "Opening Razorpay Checkout..."
                      : `Pay ${formatMoney(
                          link.allowPartial
                            ? (() => {
                                try {
                                  return parseMajorToMinor(partialMajor, link.currency);
                                } catch {
                                  return remainingMinor;
                                }
                              })()
                            : remainingMinor,
                          link.currency
                        )} with Razorpay`}
                  </Button>
                </div>
              )}

              {/* High-AOV UPI ₹1,00,000 Cap Guard & Cross-Border Fee Saver */}
              {link.highValueAdvisory?.upiCapExceeded && (
                <div className="space-y-2 rounded-xl border border-[#D97706]/35 bg-[#FFFBEB] p-3.5 text-xs text-[#92400E]">
                  <div className="font-semibold text-[#78350F]">
                    High-Value Order (&gt; ₹1,00,000 NPCI UPI Limit Guard)
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    Indian retail UPI caps single transfers at ₹1,00,000/day. Use{" "}
                    <strong>0%-fee NEFT / RTGS / IMPS</strong> below for full instant settlement (saving ~
                    {formatMoney(link.highValueAdvisory.estimatedGatewayFeeSavedMinor, link.currency)} in card/gateway fees), or pay a{" "}
                    <strong>₹95,000 cap-safe UPI tranche</strong>.
                  </p>
                  {link.allowPartial && link.receivingChannels?.upiVpa && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setPartialMajor("95000.00");
                        toast.success("UPI QR updated to cap-safe ₹95,000 tranche");
                      }}
                    >
                      Set ₹95,000 UPI Cap-Safe Tranche
                    </Button>
                  )}
                </div>
              )}

              {/* Real Direct UPI & Bank Transfer Channels (if configured by merchant) */}
              {(link.receivingChannels?.upiUri || link.receivingChannels?.bankTransfer) && (() => {
                let effectiveUpiUri = link.receivingChannels?.upiUri || null;
                if (
                  link.allowPartial &&
                  link.receivingChannels?.upiVpa &&
                  link.currency.toUpperCase() === "INR"
                ) {
                  try {
                    const enteredMinor = parseMajorToMinor(partialMajor, "INR");
                    if (enteredMinor > 0 && enteredMinor <= remainingMinor) {
                      effectiveUpiUri = buildUpiPaymentUri({
                        upiVpa: link.receivingChannels.upiVpa,
                        payeeName: link.receivingChannels.upiPayeeName || link.organization.name,
                        amountMinor: enteredMinor,
                        currency: "INR",
                        transactionRef: link.shortCode.toUpperCase(),
                        transactionNote: link.title,
                      });
                    }
                  } catch {
                    // fallback to remaining balance URI
                  }
                }
                return (
                <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
                  <div className="text-xs font-semibold text-[#172033]">
                    Pay Directly to {link.organization.name}
                  </div>

                  {link.allowPartial && link.receivingChannels?.upiVpa && (() => {
                    let parsedTrancheMinor = 0;
                    try {
                      parsedTrancheMinor = parseMajorToMinor(partialMajor, link.currency);
                    } catch {
                      parsedTrancheMinor = 0;
                    }
                    return (
                      <div className="space-y-1">
                        <Label htmlFor="upiPartialAmt">UPI / Partial Milestone Amount ({link.currency})</Label>
                        <Input
                          id="upiPartialAmt"
                          value={partialMajor}
                          onChange={(e) => setPartialMajor(e.target.value)}
                          className="bg-white"
                        />
                        {parsedTrancheMinor > remainingMinor && (
                          <p className="text-[11px] text-[#DC4545]">
                            Entered amount exceeds remaining balance ({formatMoney(remainingMinor, link.currency)}).
                          </p>
                        )}
                        {link.currency.toUpperCase() === "INR" &&
                          parsedTrancheMinor > 10_000_000 &&
                          parsedTrancheMinor <= remainingMinor && (
                            <p className="text-[11px] text-[#D97706]">
                              Exceeds standard ₹1,00,000 daily UPI limit — use a ≤ ₹95,000 tranche or Bank NEFT/RTGS below.
                            </p>
                          )}
                      </div>
                    );
                  })()}

                  {effectiveUpiUri && (
                    <div className="space-y-3 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#172033]">
                          <QrCode className="h-4 w-4 text-[#635BFF]" /> Scan with Any UPI App
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          {link.receivingChannels.upiVpa}
                        </span>
                      </div>
                      <QrCodeVisual
                        title={link.title}
                        qrPayload={effectiveUpiUri}
                        size={165}
                      />
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button asChild size="sm">
                          <a href={effectiveUpiUri}>
                            <Smartphone className="mr-1.5 h-3.5 w-3.5" /> Open UPI App
                          </a>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            void navigator.clipboard.writeText(link.receivingChannels?.upiVpa || "");
                            toast.success("UPI ID copied");
                          }}
                        >
                          <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy UPI ID
                        </Button>
                      </div>
                    </div>
                  )}

                  {link.receivingChannels?.bankTransfer && (
                    <div className="space-y-2 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-[#172033]">
                          <Landmark className="h-4 w-4 text-[#635BFF]" /> Bank Transfer Details
                        </div>
                        <div className="flex flex-wrap gap-1.5 text-[10px]">
                          {link.receivingChannels.bankTransfer.ifscVerified && (
                            <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#16A36A]">
                              IFSC Verified
                            </span>
                          )}
                          {link.receivingChannels.bankTransfer.pennyDropVerifiedName && (
                            <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 font-semibold text-[#4F46E5]">
                              NPCI Holder Verified
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-y-1.5 text-[11px]">
                        <span className="text-[#64748B]">Beneficiary:</span>
                        <span className="font-medium text-[#172033]">
                          {link.receivingChannels.bankTransfer.pennyDropVerifiedName ||
                            link.receivingChannels.bankTransfer.accountHolderName ||
                            link.organization.name}
                        </span>
                        <span className="text-[#64748B]">Bank &amp; Branch:</span>
                        <span className="font-medium text-[#172033]">
                          {link.receivingChannels.bankTransfer.bankName}
                          {link.receivingChannels.bankTransfer.bankBranch
                            ? ` · ${link.receivingChannels.bankTransfer.bankBranch}`
                            : ""}
                        </span>
                        {link.receivingChannels.bankTransfer.accountNumber && (
                          <>
                            <span className="text-[#64748B]">Account No:</span>
                            <span className="font-mono font-medium text-[#172033]">
                              {link.receivingChannels.bankTransfer.accountNumber}
                            </span>
                          </>
                        )}
                        {link.receivingChannels.bankTransfer.ifscOrRoutingCode && (
                          <>
                            <span className="text-[#64748B]">IFSC / Routing:</span>
                            <span className="font-mono font-medium text-[#172033]">
                              {link.receivingChannels.bankTransfer.ifscOrRoutingCode}
                            </span>
                          </>
                        )}
                        {link.receivingChannels.bankTransfer.iban && (
                          <>
                            <span className="text-[#64748B]">IBAN:</span>
                            <span className="font-mono font-medium text-[#172033]">
                              {link.receivingChannels.bankTransfer.iban}
                            </span>
                          </>
                        )}
                        {link.receivingChannels.bankTransfer.swiftOrBic && (
                          <>
                            <span className="text-[#64748B]">SWIFT / BIC:</span>
                            <span className="font-mono font-medium text-[#172033]">
                              {link.receivingChannels.bankTransfer.swiftOrBic}
                            </span>
                          </>
                        )}
                        <span className="text-[#64748B]">Reference:</span>
                        <span className="font-mono font-semibold text-[#635BFF]">
                          {link.receivingChannels.bankTransfer.referenceCode}
                        </span>
                      </div>
                      {link.receivingChannels.bankTransfer.instructions && (
                        <p className="pt-1 text-[11px] text-[#64748B]">
                          {link.receivingChannels.bankTransfer.instructions}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Customer UTR Confirmation Submission */}
                  {utrSubmittedId ? (
                    <div className="rounded-lg border border-[#16A36A]/30 bg-[#ECFDF5] p-3 text-xs text-[#166534]">
                      Reference <strong className="font-mono">{utrSubmittedId}</strong> submitted as{" "}
                      <strong>PENDING</strong> verification. The merchant will confirm once settled in their bank.
                    </div>
                  ) : (
                    <form onSubmit={handleSubmitUtr} className="space-y-2.5 border-t border-[#E5E7EB] pt-3">
                      <div className="text-[11px] font-semibold text-[#172033]">
                        Already paid? Submit UTR / Bank Reference
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <Input
                          value={utrReference}
                          onChange={(e) => setUtrReference(e.target.value)}
                          placeholder="12-digit UTR / Ref #"
                          className="sm:col-span-2 bg-[#FFFFFF]"
                          required
                        />
                        <Select
                          value={utrMethod}
                          onChange={(e) => setUtrMethod(e.target.value as "UPI" | "BANK_TRANSFER")}
                        >
                          <option value="UPI">UPI</option>
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                        </Select>
                      </div>
                      <Button type="submit" size="sm" variant="secondary" disabled={utrSubmitting}>
                        {utrSubmitting ? "Submitting..." : "Submit Payment Reference"}
                      </Button>
                    </form>
                  )}
                </div>
                );
              })()}

              {/* Simulated Sandbox Checkout (only when link explicitly targets Mock Sandbox) */}
              {link.isSimulated && (
                <form onSubmit={handlePay} className="space-y-4">
                  {link.allowPartial && (
                    <div className="space-y-1.5">
                      <Label htmlFor="partialAmt">Payment Amount ({link.currency})</Label>
                      <Input
                        id="partialAmt"
                        value={partialMajor}
                        onChange={(e) => setPartialMajor(e.target.value)}
                        required
                      />
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="cName">Your Name</Label>
                      <Input
                        id="cName"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Alex Morgan"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cEmail">Email for Receipt</Label>
                      <Input
                        id="cEmail"
                        type="email"
                        value={customerEmail}
                        onChange={(e) => setCustomerEmail(e.target.value)}
                        placeholder="alex@example.com"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="method">Payment Method</Label>
                      <Select id="method" value={method} onChange={(e) => setMethod(e.target.value)}>
                        <option value="UPI">UPI (Simulated)</option>
                        <option value="CARD_CREDIT">Credit Card (Simulated)</option>
                        <option value="CARD_DEBIT">Debit Card (Simulated)</option>
                        <option value="NET_BANKING">Net Banking (Simulated)</option>
                        <option value="WALLET">Wallet (Simulated)</option>
                        <option value="INTERNATIONAL">International (Simulated)</option>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="outcome">Sandbox Outcome</Label>
                      <Select
                        id="outcome"
                        value={outcome}
                        onChange={(e) => setOutcome(e.target.value as "captured" | "failed")}
                      >
                        <option value="captured">Simulate Success (Captured)</option>
                        <option value="failed">Simulate Failure (Declined)</option>
                      </Select>
                    </div>
                  </div>

                  <Button type="submit" className="w-full" size="lg" disabled={submitting}>
                    {submitting
                      ? "Processing..."
                      : `Pay ${link.allowPartial ? `${partialMajor} ${link.currency}` : formatMoney(remainingMinor, link.currency)} (Test Mode)`}
                  </Button>
                </form>
              )}
            </div>
          ) : (
            <div className="mt-6 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-center text-xs text-[#64748B]">
              This payment link is currently <strong className="text-[#172033]">{link.status}</strong> and no longer accepts payments.
            </div>
          )}

          <div className="mt-5 flex flex-col items-center gap-1.5 text-center text-[11px] text-[#64748B]">
            <div className="flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-[#16A36A]" />
              <span>
                {link.branding?.receiptFooterNote ||
                  (link.isSimulated
                    ? "Powered by NYX Checkout · Server-verified mock sandbox"
                    : `Verified Checkout · ${link.organization.name}`)}
              </span>
            </div>
            <a href="/portal" className="text-[11px] font-medium text-[#635BFF] hover:underline">
              View All Invoices &amp; Download PDF Receipts in Portal →
            </a>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
