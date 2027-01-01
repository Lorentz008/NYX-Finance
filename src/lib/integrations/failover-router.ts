import { prisma } from "@/lib/prisma";

export interface GatewayHealthAdvisory {
  degradedProviders: Array<{
    provider: string;
    attempts: number;
    failures: number;
    failureRatePct: number;
  }>;
  hasDegradedGateway: boolean;
  recommendedFallback: string | null;
  message: string | null;
}

export async function getGatewayHealthAdvisory(params: {
  organizationId: string;
  activeDirectBankOrUpi?: boolean;
}): Promise<GatewayHealthAdvisory> {
  const since24h = new Date(Date.now() - 24 * 3_600_000);
  const rows = await prisma.externalTransaction.findMany({
    where: {
      organizationId: params.organizationId,
      transactionType: "PAYMENT",
      transactionDate: { gte: since24h },
    },
    select: {
      provider: true,
      status: true,
    },
  });

  const stats = new Map<string, { attempts: number; failures: number }>();
  for (const r of rows) {
    const prov = r.provider.toLowerCase();
    if (prov === "mock" || prov === "direct_upi" || prov === "bank_transfer") continue;
    const cur = stats.get(prov) || { attempts: 0, failures: 0 };
    cur.attempts += 1;
    if (r.status === "FAILED") cur.failures += 1;
    stats.set(prov, cur);
  }

  const degradedProviders: GatewayHealthAdvisory["degradedProviders"] = [];
  for (const [provider, st] of stats.entries()) {
    const rate = st.attempts > 0 ? st.failures / st.attempts : 0;
    if (st.attempts >= 3 && rate >= 0.3) {
      degradedProviders.push({
        provider,
        attempts: st.attempts,
        failures: st.failures,
        failureRatePct: Math.round(rate * 1000) / 10,
      });
    }
  }

  if (degradedProviders.length === 0) {
    return {
      degradedProviders: [],
      hasDegradedGateway: false,
      recommendedFallback: null,
      message: null,
    };
  }

  const recommendedFallback = params.activeDirectBankOrUpi ? "DIRECT_BANK_UPI" : "ALTERNATE_PSP";
  const top = degradedProviders[0]!;
  return {
    degradedProviders,
    hasDegradedGateway: true,
    recommendedFallback,
    message: `${top.provider.toUpperCase()} experienced a ${top.failureRatePct}% failure spike in the last 24h (${top.failures}/${top.attempts} attempts). ${
      params.activeDirectBankOrUpi
        ? "Direct 0%-fee UPI / Bank Transfer is recommended as the healthy instant rail."
        : "Switch to an alternate connected gateway or Direct Bank transfer for higher success."
    }`,
  };
}
