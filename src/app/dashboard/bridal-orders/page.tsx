"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { toast } from "sonner";
import {
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Gem,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
} from "lucide-react";
import {
  formatMoney,
  getCurrencyDecimals,
  parseMajorToMinor,
  SUPPORTED_CURRENCIES,
} from "@nyx/financial-core";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const STAGES = [
  { value: "CONSULTATION", label: "Consultation" },
  { value: "BOOKING_ADVANCE", label: "50% Booking Advance" },
  { value: "EMBROIDERY", label: "Atelier & Embroidery" },
  { value: "TRIAL_FITTING", label: "Trial & Fitting (30%)" },
  { value: "READY_TO_DISPATCH", label: "Ready to Dispatch (20%)" },
  { value: "DELIVERED", label: "Delivered" },
];

interface BridalOrderRow {
  id: string;
  invoiceNumber: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  garmentTitle: string;
  skuReference: string | null;
  productionStage: string;
  stylistName: string | null;
  studioLocation: string | null;
  measurementsNote: string | null;
  advancePercent: number;
  advanceTargetMinor: number;
  deliveryDate: string | null;
  currency: string;
  amountMinor: number;
  amountPaidMinor: number;
  pendingMinor: number;
  cogsMinor?: number;
  cogsPercent?: number;
  exceedsCogsCeiling?: boolean;
  salesChannel?: string;
  resellerSavingsMinor?: number;
  trunkShowTag?: string | null;
  storeCreditMinor?: number;
  invoiceStatus: string;
  payShortCode: string | null;
  payUrl: string | null;
  provider: string;
  whatsappUrl: string | null;
  createdAt: string;
}

interface IntegrationsSummary {
  connections: Array<{
    id: string;
    provider: string;
    displayName: string;
    mode: string;
    connectionStatus: string;
  }>;
}

export default function BridalOrdersPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [stageFilter, setStageFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [openCreate, setOpenCreate] = useState(false);
  const [payOrderTarget, setPayOrderTarget] = useState<BridalOrderRow | null>(null);
  const [instAmountMajor, setInstAmountMajor] = useState("");
  const [instMethod, setInstMethod] = useState<"UPI" | "BANK_TRANSFER" | "POS_CARD" | "CASH">(
    "BANK_TRANSFER"
  );
  const [instRef, setInstRef] = useState("");
  const [instStage, setInstStage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [garmentTitle, setGarmentTitle] = useState("");
  const [skuReference, setSkuReference] = useState("");
  const [stylistName, setStylistName] = useState("");
  const [studioLocation, setStudioLocation] = useState("Flagship Showroom");
  const [measurementsNote, setMeasurementsNote] = useState("");
  const [currency, setCurrency] = useState("INR");
  const currencyInitializedRef = useRef(false);
  const [totalMajor, setTotalMajor] = useState("250000");

  useEffect(() => {
    if (activeOrg?.currency && !currencyInitializedRef.current) {
      currencyInitializedRef.current = true;
      setCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency]);
  const [advancePercent, setAdvancePercent] = useState("50");
  const [taxRateBps, setTaxRateBps] = useState("1800");
  const [channelSelection, setChannelSelection] = useState("__DIRECT_BANK_UPI__");
  const [cogsMajor, setCogsMajor] = useState("");
  const [salesChannel, setSalesChannel] = useState("WHATSAPP_CONCIERGE");
  const [trunkShowTag, setTrunkShowTag] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [sendWhatsAppNow, setSendWhatsAppNow] = useState(true);

  const { data, isLoading } = useQuery<{ orders: BridalOrderRow[] }>({
    queryKey: ["bridal-orders", stageFilter, search],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (stageFilter !== "ALL") qs.set("stage", stageFilter);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/v1/bridal-orders?${qs.toString()}`);
      if (!res.ok) throw new Error("Could not load bespoke orders");
      return res.json();
    },
  });

  const { data: integrationsData } = useQuery<IntegrationsSummary>({
    queryKey: ["integrations"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations");
      if (!res.ok) return { connections: [] };
      return res.json();
    },
  });

  const activeConnections = (integrationsData?.connections ?? []).filter(
    (c) => c.connectionStatus !== "DISCONNECTED" && c.provider !== "CSV"
  );

  const orders = useMemo(() => data?.orders ?? [], [data?.orders]);

  const totals = useMemo(() => {
    const map = new Map<string, { booked: number; collected: number; pending: number }>();
    for (const o of orders) {
      const cur = map.get(o.currency) || { booked: 0, collected: 0, pending: 0 };
      cur.booked += o.amountMinor;
      cur.collected += o.amountPaidMinor;
      cur.pending += o.pendingMinor;
      map.set(o.currency, cur);
    }
    return Array.from(map.entries());
  }, [orders]);

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const totalAmountMinor = parseMajorToMinor(totalMajor, currency);
      const isDirect = channelSelection === "__DIRECT_BANK_UPI__";
      const isSandbox = channelSelection === "__SANDBOX__";

      const res = await fetch("/api/v1/bridal-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientName,
          clientEmail,
          clientPhone: clientPhone || undefined,
          garmentTitle,
          skuReference: skuReference || undefined,
          stylistName: stylistName || undefined,
          studioLocation: studioLocation || undefined,
          measurementsNote: measurementsNote || undefined,
          currency,
          totalAmountMinor,
          cogsMinor: cogsMajor.trim() ? parseMajorToMinor(cogsMajor, currency) : undefined,
          salesChannel,
          trunkShowTag: trunkShowTag.trim() || undefined,
          advancePercent: Number.parseInt(advancePercent, 10) || 50,
          taxRateBps: Number.parseInt(taxRateBps, 10) || 0,
          channel: isDirect ? "DIRECT_BANK_UPI" : isSandbox ? "SANDBOX" : "PROVIDER",
          providerConnectionId:
            !isDirect && !isSandbox ? channelSelection : undefined,
          deliveryDate: deliveryDate || undefined,
          sendWhatsAppNow,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to create couture order");
      toast.success(
        json.order.whatsappDelivered
          ? `Order ${json.order.invoiceNumber} created & WhatsApp advance request sent`
          : `Order ${json.order.invoiceNumber} created with split milestone link`
      );
      setOpenCreate(false);
      setClientName("");
      setClientEmail("");
      setClientPhone("");
      setGarmentTitle("");
      setSkuReference("");
      setCogsMajor("");
      setTrunkShowTag("");
      setMeasurementsNote("");
      await queryClient.invalidateQueries({ queryKey: ["bridal-orders"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create bespoke order");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStageUpdate(invoiceId: string, nextStage: string) {
    try {
      const res = await fetch("/api/v1/bridal-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId,
          productionStage: nextStage,
          notifyClient: true,
        }),
      });
      if (!res.ok) throw new Error("Failed to update stage");
      toast.success(`Production stage updated to ${nextStage.replace(/_/g, " ")}`);
      await queryClient.invalidateQueries({ queryKey: ["bridal-orders"] });
    } catch {
      toast.error("Could not update production stage");
    }
  }

  async function handleConvertStoreCredit(invoiceId: string) {
    try {
      const res = await fetch("/api/v1/bridal-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId,
          action: "convert_to_store_credit",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not convert to store credit");
      toast.success("Converted paid balance to non-refundable couture store credit");
      await queryClient.invalidateQueries({ queryKey: ["bridal-orders"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not convert to store credit");
    }
  }

  function openRecordPaymentModal(o: BridalOrderRow) {
    const dec = getCurrencyDecimals(o.currency);
    const defaultVal =
      o.amountPaidMinor === 0 && o.advanceTargetMinor <= o.pendingMinor
        ? o.advanceTargetMinor
        : o.pendingMinor;
    setPayOrderTarget(o);
    setInstAmountMajor((defaultVal / 10 ** dec).toFixed(dec));
    setInstMethod("BANK_TRANSFER");
    setInstRef("");
    setInstStage(o.productionStage);
  }

  async function handleRecordInstallment(e: React.FormEvent) {
    e.preventDefault();
    if (!payOrderTarget) return;
    setSubmitting(true);
    try {
      const paymentAmountMinor = parseMajorToMinor(instAmountMajor, payOrderTarget.currency);
      const res = await fetch("/api/v1/bridal-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: payOrderTarget.id,
          action: "record_installment",
          paymentAmountMinor,
          paymentMethod: instMethod,
          referenceNumber: instRef.trim() || undefined,
          productionStage:
            instStage && instStage !== payOrderTarget.productionStage ? instStage : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to record installment");
      toast.success(
        `Recorded ${formatMoney(paymentAmountMinor, payOrderTarget.currency)} installment (${json.invoiceStatus})`
      );
      setPayOrderTarget(null);
      await queryClient.invalidateQueries({ queryKey: ["bridal-orders"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not record installment");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-[#172033]">
            <Gem className="h-5 w-5 text-[#635BFF]" /> Bridal &amp; Bespoke Couture Orders
          </h1>
          <p className="text-xs text-[#64748B]">
            Collect 50% booking advances, trial installments, and dispatch balances via WhatsApp using 0%-fee Bank NEFT/UPI or NRI Cards/PayPal.
          </p>
        </div>
        <Button size="sm" onClick={() => setOpenCreate(true)}>
          <Plus className="h-3.5 w-3.5" /> New Couture Order
        </Button>
      </div>

      {/* Totals Summary */}
      {totals.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-3">
          {totals.map(([curr, t]) => (
            <Card key={curr}>
              <CardContent className="p-4 text-xs">
                <div className="font-semibold text-[#64748B]">Bespoke Booked ({curr})</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
                  {formatMoney(t.booked, curr)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px]">
                  <span className="text-[#16A36A]">
                    Collected: {formatMoney(t.collected, curr)}
                  </span>
                  <span className="text-[#D97706]">
                    Pending: {formatMoney(t.pending, curr)}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bride, outfit, SKU, invoice..."
            className="pl-8 text-xs"
          />
        </div>
        <div className="w-52">
          <Select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
            <option value="ALL">All Production Stages</option>
            {STAGES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-white" />
      ) : orders.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No bespoke couture orders yet"
          description="Create your first custom bridal or atelier order to share a 50% split-milestone WhatsApp payment link (0% MDR on Bank NEFT/UPI + NRI Stripe/PayPal)."
          action={<Button onClick={() => setOpenCreate(true)}>Create Couture Order</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Client &amp; Garment</th>
                  <th className="px-4 py-2.5">Atelier Stage</th>
                  <th className="px-4 py-2.5">Booked / Paid</th>
                  <th className="px-4 py-2.5">COGS &amp; Savings</th>
                  <th className="px-4 py-2.5">Rail</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Concierge Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#172033]">
                        {o.clientName} · <span className="font-normal text-[#635BFF]">{o.garmentTitle}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#64748B]">
                        {o.invoiceNumber}
                        {o.skuReference ? ` · SKU ${o.skuReference}` : ""}
                        {o.stylistName ? ` · Stylist: ${o.stylistName}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Select
                        value={o.productionStage}
                        onChange={(e) => void handleStageUpdate(o.id, e.target.value)}
                        className="h-7 text-[11px]"
                      >
                        {STAGES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="nyx-num px-4 py-3">
                      <div className="font-semibold text-[#172033]">
                        {formatMoney(o.amountMinor, o.currency)}
                      </div>
                      <div className="text-[11px] text-[#16A36A]">
                        Paid: {formatMoney(o.amountPaidMinor, o.currency)}
                      </div>
                      {(o.storeCreditMinor ?? 0) > 0 && (
                        <div className="text-[10px] font-medium text-[#635BFF]">
                          Store Credit: {formatMoney(o.storeCreditMinor!, o.currency)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px]">
                      {(o.cogsMinor ?? 0) > 0 ? (
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 font-semibold ${
                            o.exceedsCogsCeiling
                              ? "bg-[#FEF2F2] text-[#DC4545]"
                              : "bg-[#ECFDF5] text-[#16A36A]"
                          }`}
                        >
                          COGS {o.cogsPercent}%
                        </span>
                      ) : (
                        <span className="text-[#94A3B8]">COGS —</span>
                      )}
                      {(o.resellerSavingsMinor ?? 0) > 0 && (
                        <div className="mt-0.5 text-[10px] text-[#16A36A]">
                          Saved {formatMoney(o.resellerSavingsMinor!, o.currency)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#475569]">
                      {o.provider.toUpperCase()}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={o.invoiceStatus} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        {o.pendingMinor > 0 && o.invoiceStatus !== "CANCELLED" && (
                          <Button
                            size="sm"
                            variant="default"
                            onClick={() => openRecordPaymentModal(o)}
                          >
                            <CreditCard className="mr-1 h-3.5 w-3.5" /> Record Pay
                          </Button>
                        )}
                        {o.whatsappUrl && o.pendingMinor > 0 && (
                          <Button asChild size="sm" variant="secondary">
                            <a href={o.whatsappUrl} target="_blank" rel="noreferrer">
                              <MessageSquare className="h-3.5 w-3.5 text-[#16A36A]" /> WhatsApp
                            </a>
                          </Button>
                        )}
                        {o.payUrl && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                navigator.clipboard?.writeText(o.payUrl!);
                                toast.success("Checkout link copied");
                              }}
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </Button>
                            <Button asChild size="sm" variant="ghost">
                              <a href={o.payUrl} target="_blank" rel="noreferrer">
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </Button>
                          </>
                        )}
                        {o.amountPaidMinor > 0 && (o.storeCreditMinor ?? 0) === 0 && o.invoiceStatus !== "CANCELLED" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleConvertStoreCredit(o.id)}
                          >
                            Store Credit
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Dialog open={openCreate} onOpenChange={setOpenCreate}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Bridal / Bespoke Couture Order</DialogTitle>
            <DialogDescription>
              Generates an itemized invoice + split-milestone checkout link (0%-fee NEFT/UPI + NRI Stripe/PayPal).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateOrder} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Client Name</Label>
                <Input
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Rhea Kapoor"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label>Client Email</Label>
                <Input
                  type="email"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  placeholder="rhea@example.com"
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>WhatsApp Number (with country code)</Label>
                <Input
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="+919820012345"
                />
              </div>
              <div className="space-y-1">
                <Label>Outfit / Garment Title</Label>
                <Input
                  value={garmentTitle}
                  onChange={(e) => setGarmentTitle(e.target.value)}
                  placeholder="Custom 3D Embroidered Lehenga"
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Currency</Label>
                <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {["INR", "USD", "GBP", "EUR"].map((c) => (
                    <option key={c} value={c}>
                      {c} ({SUPPORTED_CURRENCIES[c as keyof typeof SUPPORTED_CURRENCIES]?.symbol})
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Total Order Price</Label>
                <Input
                  value={totalMajor}
                  onChange={(e) => setTotalMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label>Advance Milestone %</Label>
                <Select value={advancePercent} onChange={(e) => setAdvancePercent(e.target.value)}>
                  <option value="50">50% Booking Advance</option>
                  <option value="30">30% Consultation Deposit</option>
                  <option value="75">75% Fast-Track Couture</option>
                  <option value="100">100% Ready-to-Ship</option>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Payment Channel</Label>
                <Select
                  value={channelSelection}
                  onChange={(e) => setChannelSelection(e.target.value)}
                >
                  <option value="__DIRECT_BANK_UPI__">Direct Bank NEFT / UPI QR (0% Gateway Fee)</option>
                  {activeConnections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName} ({c.provider} · {c.mode})
                    </option>
                  ))}
                  <option value="__SANDBOX__">Sandbox Test Simulation</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Tax / GST Slab</Label>
                <Select value={taxRateBps} onChange={(e) => setTaxRateBps(e.target.value)}>
                  <option value="1800">18% Luxury Apparel GST (&gt; ₹2,500)</option>
                  <option value="1200">12% Apparel GST</option>
                  <option value="500">5% Apparel GST</option>
                  <option value="0">0% International Export (LUT)</option>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Karigar + Material COGS</Label>
                <Input
                  value={cogsMajor}
                  onChange={(e) => setCogsMajor(e.target.value)}
                  placeholder="Optional (target <30%)"
                />
              </div>
              <div className="space-y-1">
                <Label>Sales Channel</Label>
                <Select value={salesChannel} onChange={(e) => setSalesChannel(e.target.value)}>
                  <option value="WHATSAPP_CONCIERGE">WhatsApp Concierge (0% Cut)</option>
                  <option value="DIRECT_STUDIO">Flagship Studio (0% Cut)</option>
                  <option value="TRUNK_SHOW">Trunk Show / Pop-Up</option>
                  <option value="SHOPIFY_D2C">Shopify Online</option>
                  <option value="MULTI_DESIGNER_RESELLER">Reseller (~35% Cut)</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Trunk Show / Event Tag</Label>
                <Input
                  value={trunkShowTag}
                  onChange={(e) => setTrunkShowTag(e.target.value)}
                  placeholder="e.g. London Pop-Up"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>SKU / Order Ref</Label>
                <Input
                  value={skuReference}
                  onChange={(e) => setSkuReference(e.target.value)}
                  placeholder="PDP-BRD-204"
                />
              </div>
              <div className="space-y-1">
                <Label>Stylist Name</Label>
                <Input
                  value={stylistName}
                  onChange={(e) => setStylistName(e.target.value)}
                  placeholder="Ananya / Kala Ghoda"
                />
              </div>
              <div className="space-y-1">
                <Label>Expected Delivery</Label>
                <Input
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Showroom / Studio</Label>
                <Input
                  value={studioLocation}
                  onChange={(e) => setStudioLocation(e.target.value)}
                  placeholder="Kala Ghoda Flagship"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label>Atelier &amp; Measurements Note (Optional)</Label>
              <Input
                value={measurementsNote}
                onChange={(e) => setMeasurementsNote(e.target.value)}
                placeholder="Blouse custom length 14.5 in · Trial in 3 weeks"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-[#334155]">
              <input
                type="checkbox"
                checked={sendWhatsAppNow}
                onChange={(e) => setSendWhatsAppNow(e.target.checked)}
              />
              <span>Auto-send WhatsApp advance link (if WhatsApp Business API is connected)</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setOpenCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                {submitting ? "Creating..." : "Create Couture Order"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(payOrderTarget)} onOpenChange={(v) => !v && setPayOrderTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record In-Studio Installment</DialogTitle>
            <DialogDescription>
              {payOrderTarget
                ? `${payOrderTarget.clientName} · Balance due ${formatMoney(payOrderTarget.pendingMinor, payOrderTarget.currency)}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {payOrderTarget && (
            <form onSubmit={handleRecordInstallment} className="space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Amount ({payOrderTarget.currency})</Label>
                  <Input
                    value={instAmountMajor}
                    onChange={(e) => setInstAmountMajor(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label>Collection Rail</Label>
                  <Select
                    value={instMethod}
                    onChange={(e) =>
                      setInstMethod(
                        e.target.value as "UPI" | "BANK_TRANSFER" | "POS_CARD" | "CASH"
                      )
                    }
                  >
                    <option value="BANK_TRANSFER">NEFT / RTGS Bank Transfer</option>
                    <option value="UPI">In-Store UPI Scan</option>
                    <option value="POS_CARD">Showroom POS Card Terminal</option>
                    <option value="CASH">Cash Receipt</option>
                  </Select>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>UTR / POS Slip Ref (Optional)</Label>
                  <Input
                    value={instRef}
                    onChange={(e) => setInstRef(e.target.value)}
                    placeholder="UTR / Auth code"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Update Atelier Stage</Label>
                  <Select value={instStage} onChange={(e) => setInstStage(e.target.value)}>
                    {STAGES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setPayOrderTarget(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Recording..." : "Save Payment"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
