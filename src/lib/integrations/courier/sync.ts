import { z } from "zod";
import type { ExternalTxStatus } from "@prisma/client";
import { decryptString } from "@/lib/security/encryption";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";

// Hard-pinned official courier API origins to prevent SSRF via custom endpoint URLs.
export const SHIPROCKET_AUTH_URL = "https://apiv2.shiprocket.in/v1/external/auth/login";
export const SHIPROCKET_ORDERS_URL = "https://apiv2.shiprocket.in/v1/external/orders?per_page=50";
export const DELHIVERY_TRACK_URL = "https://track.delhivery.com/api/v1/packages/json/";

export interface CourierConfig {
  enabled: boolean;
  shiprocketEmail: string | null;
  shiprocketPasswordEncrypted: string | null;
  delhiveryApiTokenEncrypted: string | null;
  lastSyncedAt: string | null;
  lastSyncedCount: number;
  updatedAt: string | null;
}

export const courierConfigInputSchema = z.object({
  enabled: z.boolean().default(true),
  shiprocketEmail: z.string().trim().email("Valid Shiprocket API email required").optional().or(z.literal("")),
  shiprocketPassword: z.string().trim().min(4).max(200).optional().or(z.literal("")),
  delhiveryApiToken: z.string().trim().min(8).max(256).optional().or(z.literal("")),
});

export const courierSyncRequestSchema = z.object({
  delhiveryWaybills: z.array(z.string().trim().min(4).max(40)).max(25).optional(),
});

export function extractCourierConfigFromAddress(address: unknown): CourierConfig {
  const empty: CourierConfig = {
    enabled: false,
    shiprocketEmail: null,
    shiprocketPasswordEncrypted: null,
    delhiveryApiTokenEncrypted: null,
    lastSyncedAt: null,
    lastSyncedCount: 0,
    updatedAt: null,
  };
  if (!address || typeof address !== "object" || Array.isArray(address)) {
    return empty;
  }
  const obj = address as Record<string, unknown>;
  const raw = obj.courierConfig;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return empty;
  }
  const cfg = raw as Record<string, unknown>;
  return {
    enabled: Boolean(cfg.enabled),
    shiprocketEmail: typeof cfg.shiprocketEmail === "string" ? cfg.shiprocketEmail : null,
    shiprocketPasswordEncrypted:
      typeof cfg.shiprocketPasswordEncrypted === "string" ? cfg.shiprocketPasswordEncrypted : null,
    delhiveryApiTokenEncrypted:
      typeof cfg.delhiveryApiTokenEncrypted === "string" ? cfg.delhiveryApiTokenEncrypted : null,
    lastSyncedAt: typeof cfg.lastSyncedAt === "string" ? cfg.lastSyncedAt : null,
    lastSyncedCount: typeof cfg.lastSyncedCount === "number" ? cfg.lastSyncedCount : 0,
    updatedAt: typeof cfg.updatedAt === "string" ? cfg.updatedAt : null,
  };
}

export function mergeCourierConfigIntoAddress(
  existingAddress: unknown,
  nextConfig: CourierConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.courierConfig = nextConfig;
  return base;
}

export function mapCourierStatusToExternalTxStatus(courierStatus: string): {
  status: ExternalTxStatus;
  isRto: boolean;
  isNdr: boolean;
} {
  const normalized = courierStatus.trim().toUpperCase();
  const isRto =
    normalized.includes("RTO") ||
    normalized.includes("RETURN TO ORIGIN") ||
    normalized === "RETURNED";
  const isNdr =
    normalized.includes("NDR") ||
    normalized.includes("UNDELIVERED") ||
    normalized.includes("NOT REACHABLE") ||
    normalized.includes("CUSTOMER REFUSED");

  if (normalized === "DELIVERED" || normalized.includes("DELIVERED TO CONSIGNEE")) {
    return { status: "SUCCESSFUL", isRto: false, isNdr: false };
  }
  if (isRto || isNdr || normalized.includes("FAILED") || normalized.includes("LOST")) {
    return { status: "FAILED", isRto, isNdr };
  }
  if (normalized === "CANCELED" || normalized === "CANCELLED") {
    return { status: "CANCELLED", isRto: false, isNdr: false };
  }
  return { status: "PENDING", isRto: false, isNdr: false };
}

export interface CourierSyncSummary {
  syncedCount: number;
  shiprocketCount: number;
  delhiveryCount: number;
  rtoCount: number;
  ndrCount: number;
  codSettledMinor: number;
  codAtRiskMinor: number;
  warnings: string[];
}

interface ShiprocketShipment {
  awb_code?: string;
  courier?: string;
  status?: string;
}

interface ShiprocketOrder {
  id: number | string;
  channel_order_id?: string;
  total?: string | number;
  payment_method?: string;
  status?: string;
  ndr_status_description?: string;
  customer_city?: string;
  created_at?: string;
  shipments?: ShiprocketShipment[];
}

async function fetchShiprocketOrders(email: string, password: string): Promise<ShiprocketOrder[]> {
  const authRes = await fetch(SHIPROCKET_AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(10000),
  });
  if (!authRes.ok) {
    throw new Error(`Shiprocket auth failed (HTTP ${authRes.status})`);
  }
  const authJson = (await authRes.json()) as { token?: string };
  if (!authJson.token) {
    throw new Error("Shiprocket auth response missing bearer token");
  }

  const ordersRes = await fetch(SHIPROCKET_ORDERS_URL, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${authJson.token}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!ordersRes.ok) {
    throw new Error(`Shiprocket orders fetch failed (HTTP ${ordersRes.status})`);
  }
  const ordersJson = (await ordersRes.json()) as { data?: ShiprocketOrder[] };
  return Array.isArray(ordersJson.data) ? ordersJson.data : [];
}

interface DelhiveryShipmentWrapper {
  Shipment?: {
    AWB?: string;
    ReferenceNo?: string;
    OrderType?: string;
    CODAmount?: number;
    InvoiceAmount?: number;
    Status?: {
      Status?: string;
      Instructions?: string;
      StatusDateTime?: string;
      StatusLocation?: string;
    };
  };
}

async function fetchDelhiveryPackages(
  token: string,
  waybills: string[]
): Promise<DelhiveryShipmentWrapper[]> {
  if (waybills.length === 0) return [];
  const cleanWaybills = waybills
    .map((w) => w.replace(/[^a-zA-Z0-9_-]/g, ""))
    .filter(Boolean)
    .slice(0, 25);
  if (cleanWaybills.length === 0) return [];

  const url = `${DELHIVERY_TRACK_URL}?waybill=${encodeURIComponent(cleanWaybills.join(","))}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Token ${token}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Delhivery tracking API failed (HTTP ${res.status})`);
  }
  const json = (await res.json()) as { ShipmentData?: DelhiveryShipmentWrapper[] };
  return Array.isArray(json.ShipmentData) ? json.ShipmentData : [];
}

export async function syncLiveCourierData(params: {
  organizationId: string;
  config: CourierConfig;
  delhiveryWaybills?: string[];
}): Promise<CourierSyncSummary> {
  const { organizationId, config, delhiveryWaybills = [] } = params;
  const warnings: string[] = [];
  let shiprocketCount = 0;
  let delhiveryCount = 0;
  let rtoCount = 0;
  let ndrCount = 0;
  let codSettledMinor = 0;
  let codAtRiskMinor = 0;

  if (config.shiprocketEmail && config.shiprocketPasswordEncrypted) {
    const password = decryptString(config.shiprocketPasswordEncrypted);
    const orders = await fetchShiprocketOrders(config.shiprocketEmail, password);

    for (const order of orders) {
      const shipment = Array.isArray(order.shipments) ? order.shipments[0] : undefined;
      const courierStatus = String(shipment?.status || order.status || "NEW");
      const mapped = mapCourierStatusToExternalTxStatus(courierStatus);
      const amountInr = Number(order.total || 0);
      const grossAmountMinor = Number.isFinite(amountInr) ? Math.max(0, Math.round(amountInr * 100)) : 0;
      const isCod = String(order.payment_method || "").toUpperCase().includes("COD");
      const parsedDate = order.created_at ? new Date(order.created_at) : new Date();
      const txDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

      if (mapped.isRto) rtoCount += 1;
      if (mapped.isNdr) ndrCount += 1;
      if (isCod && mapped.status === "SUCCESSFUL") codSettledMinor += grossAmountMinor;
      if (isCod && (mapped.isRto || mapped.isNdr)) codAtRiskMinor += grossAmountMinor;

      await upsertExternalTransaction({
        organizationId,
        provider: "shiprocket",
        sourceType: "API_SYNC",
        externalTransactionId: `shiprocket:${String(order.id)}`,
        externalOrderId: order.channel_order_id ? String(order.channel_order_id) : String(order.id),
        paymentMethod: isCod ? "COD" : "PREPAID",
        transactionType: "PAYMENT",
        grossAmountMinor,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: grossAmountMinor,
        currency: "INR",
        status: mapped.status,
        transactionDate: txDate,
        isSimulated: false,
        rawData: {
          courierProvider: "shiprocket",
          awbCode: shipment?.awb_code || null,
          courierName: shipment?.courier || null,
          courierStatus,
          ndrReason: order.ndr_status_description || null,
          isCod,
          isRto: mapped.isRto,
          isNdr: mapped.isNdr,
          destinationCity: order.customer_city || null,
        },
      });
      shiprocketCount += 1;
    }
  }

  if (config.delhiveryApiTokenEncrypted) {
    if (delhiveryWaybills.length === 0) {
      warnings.push(
        "Delhivery token configured: enter waybill numbers to pull specific Delhivery shipments."
      );
    } else {
      const token = decryptString(config.delhiveryApiTokenEncrypted);
      const packages = await fetchDelhiveryPackages(token, delhiveryWaybills);

      for (const item of packages) {
        const s = item.Shipment;
        if (!s?.AWB) continue;
        const courierStatus = String(s.Status?.Status || "In Transit");
        const mapped = mapCourierStatusToExternalTxStatus(courierStatus);
        const isCod =
          String(s.OrderType || "").toUpperCase() === "COD" || Number(s.CODAmount || 0) > 0;
        const rawAmount = isCod ? Number(s.CODAmount || s.InvoiceAmount || 0) : Number(s.InvoiceAmount || 0);
        const grossAmountMinor = Number.isFinite(rawAmount) ? Math.max(0, Math.round(rawAmount * 100)) : 0;
        const parsedDate = s.Status?.StatusDateTime ? new Date(s.Status.StatusDateTime) : new Date();
        const txDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

        if (mapped.isRto) rtoCount += 1;
        if (mapped.isNdr) ndrCount += 1;
        if (isCod && mapped.status === "SUCCESSFUL") codSettledMinor += grossAmountMinor;
        if (isCod && (mapped.isRto || mapped.isNdr)) codAtRiskMinor += grossAmountMinor;

        await upsertExternalTransaction({
          organizationId,
          provider: "delhivery",
          sourceType: "API_SYNC",
          externalTransactionId: `delhivery:${s.AWB}`,
          externalOrderId: s.ReferenceNo || s.AWB,
          paymentMethod: isCod ? "COD" : "PREPAID",
          transactionType: "PAYMENT",
          grossAmountMinor,
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: grossAmountMinor,
          currency: "INR",
          status: mapped.status,
          transactionDate: txDate,
          isSimulated: false,
          rawData: {
            courierProvider: "delhivery",
            awbCode: s.AWB,
            courierName: "Delhivery",
            courierStatus,
            ndrReason: s.Status?.Instructions || null,
            isCod,
            isRto: mapped.isRto,
            isNdr: mapped.isNdr,
            destinationCity: s.Status?.StatusLocation || null,
          },
        });
        delhiveryCount += 1;
      }
    }
  }

  return {
    syncedCount: shiprocketCount + delhiveryCount,
    shiprocketCount,
    delhiveryCount,
    rtoCount,
    ndrCount,
    codSettledMinor,
    codAtRiskMinor,
    warnings,
  };
}
