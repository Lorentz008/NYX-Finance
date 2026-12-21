import type { ReconciliationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

interface MatchDraft {
  externalTransactionId: string;
  externalPayoutId: string | null;
  matchStatus: ReconciliationStatus;
  matchStage: string;
  matchConfidence: number;
  matchReason: string;
  differenceMinor: number;
  discrepancyType: string | null;
}

export async function runOrganizationReconciliation(
  organizationId: string,
  triggeredById?: string | null
) {
  const [transactions, payouts] = await Promise.all([
    prisma.externalTransaction.findMany({
      where: { organizationId },
      orderBy: { transactionDate: "asc" },
    }),
    prisma.externalPayout.findMany({
      where: { organizationId },
      orderBy: [{ initiatedAt: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  const payoutByProviderAndId = new Map<string, (typeof payouts)[number]>();
  for (const p of payouts) {
    payoutByProviderAndId.set(`${p.provider}:${p.externalPayoutId}`, p);
  }

  const matchedTxIds = new Set<string>();
  const matchedPayoutIds = new Set<string>();
  const drafts: MatchDraft[] = [];

  // Stage 1: Exact payout reference grouping (provider + externalPayoutRef)
  const txByRefKey = new Map<string, (typeof transactions)>();
  for (const tx of transactions) {
    if (!tx.externalPayoutRef) continue;
    const key = `${tx.provider}:${tx.externalPayoutRef}`;
    const list = txByRefKey.get(key) ?? [];
    list.push(tx);
    txByRefKey.set(key, list);
  }

  for (const [key, group] of txByRefKey.entries()) {
    const payout = payoutByProviderAndId.get(key);
    if (!payout) continue;

    matchedPayoutIds.add(payout.id);
    const currencyMismatch = group.some((t) => t.currency !== payout.currency);
    const groupNetSum = group.reduce((acc, t) => acc + t.netAmountMinor, 0);
    const diffMinor = payout.netAmountMinor - groupNetSum;

    for (const tx of group) {
      matchedTxIds.add(tx.id);
      if (currencyMismatch) {
        drafts.push({
          externalTransactionId: tx.id,
          externalPayoutId: payout.id,
          matchStatus: "DISCREPANCY",
          matchStage: "EXACT_PAYOUT_REF",
          matchConfidence: 60,
          matchReason: `Payout ref '${payout.externalPayoutId}' matches, but transaction currency (${tx.currency}) differs from payout (${payout.currency}).`,
          differenceMinor: diffMinor,
          discrepancyType: "CURRENCY_MISMATCH",
        });
      } else if (diffMinor === 0) {
        drafts.push({
          externalTransactionId: tx.id,
          externalPayoutId: payout.id,
          matchStatus: "MATCHED",
          matchStage: "EXACT_PAYOUT_REF",
          matchConfidence: 100,
          matchReason: `Exact provider payout reference '${payout.externalPayoutId}' and balanced net sum (${group.length} tx).`,
          differenceMinor: 0,
          discrepancyType: null,
        });
      } else {
        drafts.push({
          externalTransactionId: tx.id,
          externalPayoutId: payout.id,
          matchStatus: "DISCREPANCY",
          matchStage: "EXACT_PAYOUT_REF",
          matchConfidence: 80,
          matchReason: `Matched payout ref '${payout.externalPayoutId}', but net sum (${groupNetSum}) differs from payout net (${payout.netAmountMinor}) by ${diffMinor} minor units.`,
          differenceMinor: diffMinor,
          discrepancyType: "AMOUNT_MISMATCH",
        });
      }
    }
  }

  // Stage 2: Grouped window match (same provider + currency + 7-day window before payout)
  for (const payout of payouts) {
    if (matchedPayoutIds.has(payout.id)) continue;
    const payoutDate = payout.initiatedAt || payout.actualArrivalDate || payout.createdAt;
    const windowStart = new Date(payoutDate.getTime() - 7 * 86_400_000);

    const candidates = transactions.filter(
      (tx) =>
        !matchedTxIds.has(tx.id) &&
        tx.provider === payout.provider &&
        tx.currency === payout.currency &&
        (tx.status === "SUCCESSFUL" || tx.status === "REFUNDED") &&
        tx.transactionDate >= windowStart &&
        tx.transactionDate <= payoutDate
    );

    if (candidates.length > 0) {
      const sumNet = candidates.reduce((acc, t) => acc + t.netAmountMinor, 0);
      if (candidates.length >= 2 && sumNet === payout.netAmountMinor) {
        matchedPayoutIds.add(payout.id);
        for (const tx of candidates) {
          matchedTxIds.add(tx.id);
          drafts.push({
            externalTransactionId: tx.id,
            externalPayoutId: payout.id,
            matchStatus: "MATCHED",
            matchStage: "GROUPED_SETTLEMENT_WINDOW",
            matchConfidence: 90,
            matchReason: `All ${candidates.length} unlinked ${tx.provider.toUpperCase()} transactions in 7-day window before '${payout.externalPayoutId}' balance net payout (${payout.netAmountMinor}).`,
            differenceMinor: 0,
            discrepancyType: null,
          });
        }
        continue;
      }

      // Stage 3: Single 1:1 candidate routed safely to Manual Review (NEVER auto-matched!)
      const exactSingle = candidates.filter((tx) => tx.netAmountMinor === payout.netAmountMinor);
      if (exactSingle.length === 1) {
        const tx = exactSingle[0]!;
        matchedTxIds.add(tx.id);
        matchedPayoutIds.add(payout.id);
        drafts.push({
          externalTransactionId: tx.id,
          externalPayoutId: payout.id,
          matchStatus: "UNDER_REVIEW",
          matchStage: "COMPOSITE_CANDIDATE",
          matchConfidence: 75,
          matchReason: `1:1 candidate match (${tx.provider.toUpperCase()}, ${tx.currency}, ${tx.netAmountMinor}) within 7-day payout window—awaiting human confirmation.`,
          differenceMinor: 0,
          discrepancyType: null,
        });
      }
    }
  }

  // Stage 4: Discrepancy & Unmatched Classification
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);
  for (const tx of transactions) {
    if (matchedTxIds.has(tx.id)) continue;

    // Fee arithmetic integrity check
    if (
      tx.transactionType === "PAYMENT" &&
      tx.status === "SUCCESSFUL" &&
      tx.grossAmountMinor - tx.feeMinor !== tx.netAmountMinor
    ) {
      drafts.push({
        externalTransactionId: tx.id,
        externalPayoutId: null,
        matchStatus: "DISCREPANCY",
        matchStage: "FEE_AUDIT",
        matchConfidence: 100,
        matchReason: `Net amount (${tx.netAmountMinor}) does not equal gross (${tx.grossAmountMinor}) minus fee (${tx.feeMinor}).`,
        differenceMinor: tx.grossAmountMinor - tx.feeMinor - tx.netAmountMinor,
        discrepancyType: "UNEXPECTED_FEE",
      });
      continue;
    }

    if (
      tx.transactionType === "PAYMENT" &&
      tx.status === "SUCCESSFUL" &&
      tx.transactionDate < sevenDaysAgo
    ) {
      drafts.push({
        externalTransactionId: tx.id,
        externalPayoutId: null,
        matchStatus: "DISCREPANCY",
        matchStage: "AGING_CHECK",
        matchConfidence: 95,
        matchReason: `Captured payment older than 7 days has no matching payout record.`,
        differenceMinor: tx.netAmountMinor,
        discrepancyType: "MISSING_PAYOUT",
      });
      continue;
    }

    drafts.push({
      externalTransactionId: tx.id,
      externalPayoutId: null,
      matchStatus: "UNRECONCILED",
      matchStage: "UNMATCHED",
      matchConfidence: 0,
      matchReason: "Pending settlement payout or awaiting CSV/API payout import.",
      differenceMinor: 0,
      discrepancyType: null,
    });
  }

  const matchedCount = drafts.filter((d) => d.matchStatus === "MATCHED").length;
  const partialCount = drafts.filter(
    (d) => d.matchStatus === "PARTIALLY_MATCHED" || d.matchStatus === "UNDER_REVIEW"
  ).length;
  const unmatchedCount = drafts.filter((d) => d.matchStatus === "UNRECONCILED").length;
  const discrepancyCount = drafts.filter((d) => d.matchStatus === "DISCREPANCY").length;

  const run = await prisma.$transaction(async (tx) => {
    const createdRun = await tx.reconciliationRun.create({
      data: {
        organizationId,
        status: "COMPLETED",
        rulesVersion: "v1",
        startedAt: new Date(),
        completedAt: new Date(),
        totalTransactions: transactions.length,
        matchedCount,
        partialCount,
        unmatchedCount,
        discrepancyCount,
        triggeredById: triggeredById || null,
      },
    });

    if (drafts.length > 0) {
      await tx.reconciliationMatch.createMany({
        data: drafts.map((d) => ({
          organizationId,
          reconciliationRunId: createdRun.id,
          externalTransactionId: d.externalTransactionId,
          externalPayoutId: d.externalPayoutId,
          matchStatus: d.matchStatus,
          matchStage: d.matchStage,
          matchConfidence: d.matchConfidence,
          matchReason: d.matchReason,
          differenceMinor: d.differenceMinor,
          discrepancyType: d.discrepancyType,
        })),
      });
    }

    for (const d of drafts) {
      await tx.externalTransaction.update({
        where: { id: d.externalTransactionId },
        data: { reconciliationStatus: d.matchStatus },
      });
    }

    for (const payout of payouts) {
      const linked = drafts.filter((d) => d.externalPayoutId === payout.id);
      const nextPayoutStatus: ReconciliationStatus =
        linked.length === 0
          ? "UNRECONCILED"
          : linked.some((l) => l.matchStatus === "DISCREPANCY")
            ? "DISCREPANCY"
            : linked.some((l) => l.matchStatus === "UNDER_REVIEW")
              ? "UNDER_REVIEW"
              : "MATCHED";

      await tx.externalPayout.update({
        where: { id: payout.id },
        data: { reconciliationStatus: nextPayoutStatus },
      });
    }

    return createdRun;
  });

  return run;
}
