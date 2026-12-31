import type { Organization } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { convertToBaseCurrency, getFxRatesToBase } from "@/lib/finance/fx";
import { computeCoutureRunwayReport } from "@/lib/finance/couture-runway";

export interface ConsolidatedEntityRow {
  organizationId: string;
  name: string;
  slug: string;
  gstin: string | null;
  nativeCurrency: string;
  mode: string;
  bookedMinor: number;
  collectedMinor: number;
  cogsMinor: number;
  expensesMinor: number;
  storeRentMinor: number;
  rentToRevenuePct: number;
  resellerSavingsMinor: number;
  netGstPayableMinor: number;
  itcRefundableMinor: number;
  estimatedEbitdaMinor: number;
}

export interface ConsolidatedGroupSummary {
  groupCurrency: string;
  fxSource: string;
  entityCount: number;
  totals: {
    bookedMinor: number;
    collectedMinor: number;
    cogsMinor: number;
    expensesMinor: number;
    storeRentMinor: number;
    marketingMinor: number;
    resellerSavingsMinor: number;
    netGstPayableMinor: number;
    itcRefundableMinor: number;
    estimatedEbitdaMinor: number;
    groupRentToRevenuePct: number;
    ebitdaMarginPct: number;
  };
  entities: ConsolidatedEntityRow[];
}

export async function computeConsolidatedGroupReport(params: {
  organizations: Array<Pick<Organization, "id" | "name" | "slug" | "gstin" | "currency" | "mode">>;
  groupCurrency: string;
}): Promise<ConsolidatedGroupSummary> {
  const targetCurr = params.groupCurrency.trim().toUpperCase() || "INR";
  const fxSnapshot = await getFxRatesToBase(targetCurr);

  const toGroupBase = (amountMinor: number, srcCurr: string) => {
    const c = (srcCurr || targetCurr).trim().toUpperCase();
    if (amountMinor === 0 || c === targetCurr) return amountMinor;
    return convertToBaseCurrency(amountMinor, c, fxSnapshot).convertedAmountMinor;
  };

  let bookedMinor = 0;
  let collectedMinor = 0;
  let cogsMinor = 0;
  let expensesMinor = 0;
  let storeRentMinor = 0;
  let marketingMinor = 0;
  let resellerSavingsMinor = 0;
  let netGstPayableMinor = 0;
  let itcRefundableMinor = 0;
  let estimatedEbitdaMinor = 0;

  const entities: ConsolidatedEntityRow[] = [];

  for (const org of params.organizations) {
    const [runway, expenseAgg, extTxAgg] = await Promise.all([
      computeCoutureRunwayReport({ organizationId: org.id, currency: org.currency }),
      prisma.expense.findMany({
        where: { organizationId: org.id },
        select: { amountMinor: true, currency: true },
      }),
      prisma.externalTransaction.findMany({
        where: {
          organizationId: org.id,
          transactionType: "PAYMENT",
          status: "SUCCESSFUL",
        },
        select: { grossAmountMinor: true, currency: true, invoiceId: true },
      }),
    ]);

    let orgExpensesGroup = 0;
    for (const e of expenseAgg) {
      orgExpensesGroup += toGroupBase(e.amountMinor, e.currency);
    }

    // Include standalone POS/Shopify/D2C revenue not attached to a bespoke invoice
    let standaloneTxRevGroup = 0;
    for (const tx of extTxAgg) {
      if (!tx.invoiceId) {
        standaloneTxRevGroup += toGroupBase(tx.grossAmountMinor, tx.currency);
      }
    }

    const orgBookedGroup =
      toGroupBase(runway.totalBookedMinor, org.currency) + standaloneTxRevGroup;
    const orgCollectedGroup =
      toGroupBase(runway.upfrontCollectedMinor, org.currency) + standaloneTxRevGroup;
    const orgCogsGroup = toGroupBase(runway.totalCogsMinor, org.currency);
    const orgRentGroup = toGroupBase(runway.storeRentBurnMinor, org.currency);
    const orgMktGroup = toGroupBase(runway.marketingBurnMinor, org.currency);
    const orgSavingsGroup = toGroupBase(runway.totalResellerSavingsMinor, org.currency);
    const orgNetGstGroup = toGroupBase(runway.netGstPayableMinor, org.currency);
    const orgItcGroup = toGroupBase(runway.accumulatedItcRefundableMinor, org.currency);
    const orgEbitdaGroup = orgBookedGroup - orgCogsGroup - orgExpensesGroup;

    const rentPct =
      orgBookedGroup > 0 && orgRentGroup > 0
        ? Math.round((orgRentGroup / orgBookedGroup) * 1000) / 10
        : 0;

    bookedMinor += orgBookedGroup;
    collectedMinor += orgCollectedGroup;
    cogsMinor += orgCogsGroup;
    expensesMinor += orgExpensesGroup;
    storeRentMinor += orgRentGroup;
    marketingMinor += orgMktGroup;
    resellerSavingsMinor += orgSavingsGroup;
    netGstPayableMinor += orgNetGstGroup;
    itcRefundableMinor += orgItcGroup;
    estimatedEbitdaMinor += orgEbitdaGroup;

    entities.push({
      organizationId: org.id,
      name: org.name,
      slug: org.slug,
      gstin: org.gstin,
      nativeCurrency: org.currency,
      mode: org.mode,
      bookedMinor: orgBookedGroup,
      collectedMinor: orgCollectedGroup,
      cogsMinor: orgCogsGroup,
      expensesMinor: orgExpensesGroup,
      storeRentMinor: orgRentGroup,
      rentToRevenuePct: rentPct,
      resellerSavingsMinor: orgSavingsGroup,
      netGstPayableMinor: orgNetGstGroup,
      itcRefundableMinor: orgItcGroup,
      estimatedEbitdaMinor: orgEbitdaGroup,
    });
  }

  const groupRentToRevenuePct =
    bookedMinor > 0 && storeRentMinor > 0
      ? Math.round((storeRentMinor / bookedMinor) * 1000) / 10
      : 0;

  const ebitdaMarginPct =
    bookedMinor > 0
      ? Math.round((estimatedEbitdaMinor / bookedMinor) * 1000) / 10
      : 0;

  return {
    groupCurrency: targetCurr,
    fxSource: fxSnapshot.source,
    entityCount: entities.length,
    totals: {
      bookedMinor,
      collectedMinor,
      cogsMinor,
      expensesMinor,
      storeRentMinor,
      marketingMinor,
      resellerSavingsMinor,
      netGstPayableMinor,
      itcRefundableMinor,
      estimatedEbitdaMinor,
      groupRentToRevenuePct,
      ebitdaMarginPct,
    },
    entities,
  };
}
