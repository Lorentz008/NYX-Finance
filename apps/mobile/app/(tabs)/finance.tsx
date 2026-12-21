import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatMoney, parseMajorToMinor } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../../src/lib/auth-store";

interface SettlementsResponse {
  externalPayouts?: Array<{
    id: string;
    provider: string;
    externalPayoutId: string;
    netAmountMinor: number;
    currency: string;
    settlementStage: string;
    reconciliationStatus: string;
  }>;
  settlements?: Array<{
    id: string;
    grossMinor: number;
    feeMinor: number;
    netMinor: number;
    currency: string;
    status: string;
  }>;
}

interface ReconMatchRow {
  id: string;
  matchStatus: string;
  matchReason: string;
  differenceMinor: number;
  externalTransaction: {
    externalTransactionId: string;
    grossAmountMinor: number;
    currency: string;
    provider: string;
  };
}

interface ReconSummaryResponse {
  matchPercentage?: number;
  latestRun?: {
    totalTransactions: number;
    matchedCount: number;
    discrepancyCount: number;
    unmatchedCount: number;
  } | null;
  matches?: ReconMatchRow[];
}

interface ExpensesSummaryResponse {
  summary?: {
    count: number;
    totalsByCurrency: Record<string, number>;
  };
}

const EXPENSE_CATEGORIES = ["SOFTWARE", "MARKETING", "OPERATIONS", "TRAVEL", "OTHER"] as const;

export default function MobileFinanceScreen() {
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const organizations = useMobileAuth((s) => s.organizations);
  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const currency = activeOrg?.currency || "USD";
  const client = getMobileApiClient();
  const queryClient = useQueryClient();

  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [vendor, setVendor] = useState("");
  const [category, setCategory] = useState<string>("SOFTWARE");
  const [amountText, setAmountText] = useState("");
  const [description, setDescription] = useState("");
  const [savingExpense, setSavingExpense] = useState(false);

  const { data: setData, isRefetching, refetch } = useQuery({
    queryKey: ["mobile-settlements", activeOrgId],
    queryFn: () => client.getSettlements() as Promise<SettlementsResponse>,
    enabled: Boolean(activeOrgId),
  });

  const { data: recData } = useQuery({
    queryKey: ["mobile-recon", activeOrgId],
    queryFn: () => client.getReconciliation() as Promise<ReconSummaryResponse>,
    enabled: Boolean(activeOrgId),
  });

  const { data: expData } = useQuery({
    queryKey: ["mobile-expenses", activeOrgId],
    queryFn: () => client.getExpenses() as Promise<ExpensesSummaryResponse>,
    enabled: Boolean(activeOrgId),
  });

  const payouts = setData?.externalPayouts ?? [];
  const legacySettlements = setData?.settlements ?? [];
  const expenseTotals = Object.entries(expData?.summary?.totalsByCurrency ?? {});
  const exceptions = (recData?.matches ?? []).filter((m) =>
    ["DISCREPANCY", "UNDER_REVIEW", "UNRECONCILED"].includes(m.matchStatus)
  );

  async function handleReviewMatch(matchId: string, action: "confirm" | "ignore") {
    try {
      await client.reviewReconciliationMatch(
        matchId,
        action,
        action === "ignore" ? "Marked resolved in NYX mobile review" : undefined
      );
      await queryClient.invalidateQueries({ queryKey: ["mobile-recon"] });
    } catch (err) {
      Alert.alert("Review Failed", err instanceof Error ? err.message : "Could not update match.");
    }
  }

  async function handleAddExpense() {
    if (vendor.trim().length < 2) {
      Alert.alert("Validation", "Enter a vendor name.");
      return;
    }
    let amountMinor: number;
    try {
      amountMinor = parseMajorToMinor(amountText, currency);
    } catch (err) {
      Alert.alert("Invalid Amount", err instanceof Error ? err.message : "Check amount format.");
      return;
    }

    setSavingExpense(true);
    try {
      await client.createExpense({
        vendor: vendor.trim(),
        category,
        amountMinor,
        currency,
        description: description.trim() || undefined,
      });
      setVendor("");
      setAmountText("");
      setDescription("");
      setShowExpenseForm(false);
      await queryClient.invalidateQueries({ queryKey: ["mobile-expenses"] });
      await queryClient.invalidateQueries({ queryKey: ["mobile-intelligence"] });
      Alert.alert("Expense Recorded", "Saved as a manual expense entry.");
    } catch (err) {
      Alert.alert("Save Failed", err instanceof Error ? err.message : "Could not save expense.");
    } finally {
      setSavingExpense(false);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
    >
      <View style={styles.infoCard}>
        <Text style={styles.heading}>Reconciliation Health</Text>
        <Text style={styles.sub}>
          Match rate: {recData?.matchPercentage ?? 0}% ·{" "}
          {recData?.latestRun?.matchedCount ?? 0} matched ·{" "}
          {recData?.latestRun?.discrepancyCount ?? 0} discrepancies
        </Text>
      </View>

      {exceptions.length > 0 && (
        <>
          <Text style={styles.sectionLabel}>Exceptions Awaiting Review ({exceptions.length})</Text>
          {exceptions.slice(0, 5).map((m) => (
            <View key={m.id} style={styles.card}>
              <View style={styles.row}>
                <Text style={styles.amount}>
                  {formatMoney(m.externalTransaction.grossAmountMinor, m.externalTransaction.currency)}
                </Text>
                <Text style={styles.warnBadge}>{m.matchStatus}</Text>
              </View>
              <Text style={styles.sub}>
                {m.externalTransaction.provider.toUpperCase()} · {m.externalTransaction.externalTransactionId}
              </Text>
              <Text style={styles.reason}>{m.matchReason}</Text>
              <View style={styles.actionRow}>
                <Pressable
                  style={styles.confirmBtn}
                  onPress={() => void handleReviewMatch(m.id, "confirm")}
                >
                  <Text style={styles.confirmBtnText}>Confirm Match</Text>
                </Pressable>
                <Pressable
                  style={styles.ignoreBtn}
                  onPress={() => void handleReviewMatch(m.id, "ignore")}
                >
                  <Text style={styles.ignoreBtnText}>Ignore</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </>
      )}

      <View style={styles.infoCard}>
        <View style={styles.row}>
          <Text style={styles.heading}>Recorded Expenses ({expData?.summary?.count ?? 0})</Text>
          <Pressable style={styles.addBtn} onPress={() => setShowExpenseForm((v) => !v)}>
            <Text style={styles.addBtnText}>{showExpenseForm ? "Cancel" : "+ Log Expense"}</Text>
          </Pressable>
        </View>
        {expenseTotals.length === 0 ? (
          <Text style={styles.sub}>No manual or CSV expenses recorded yet.</Text>
        ) : (
          expenseTotals.map(([curr, amt]) => (
            <Text key={curr} style={styles.amount}>
              {formatMoney(amt, curr)} ({curr})
            </Text>
          ))
        )}

        {showExpenseForm && (
          <View style={styles.formBox}>
            <Text style={styles.label}>Vendor</Text>
            <TextInput
              style={styles.input}
              value={vendor}
              onChangeText={setVendor}
              placeholder="AWS / Figma"
            />
            <Text style={styles.label}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {EXPENSE_CATEGORIES.map((cat) => (
                <Pressable
                  key={cat}
                  style={[styles.chip, category === cat && styles.chipActive]}
                  onPress={() => setCategory(cat)}
                >
                  <Text style={[styles.chipText, category === cat && styles.chipTextActive]}>
                    {cat}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            <Text style={styles.label}>Amount ({currency})</Text>
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={amountText}
              onChangeText={setAmountText}
              placeholder="49.00"
            />
            <Text style={styles.label}>Description (optional)</Text>
            <TextInput
              style={styles.input}
              value={description}
              onChangeText={setDescription}
              placeholder="Monthly billing"
            />
            <Pressable
              style={[styles.saveBtn, savingExpense && { opacity: 0.65 }]}
              onPress={() => void handleAddExpense()}
              disabled={savingExpense}
            >
              {savingExpense ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>Save Manual Expense</Text>
              )}
            </Pressable>
          </View>
        )}
      </View>

      <Text style={styles.sectionLabel}>Provider Settlements &amp; Payouts</Text>
      {payouts.length === 0 && legacySettlements.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.sub}>No settlement payouts recorded yet.</Text>
        </View>
      ) : (
        <>
          {payouts.map((ep) => (
            <View key={ep.id} style={styles.card}>
              <View style={styles.row}>
                <Text style={styles.amount}>{formatMoney(ep.netAmountMinor, ep.currency)}</Text>
                <Text style={styles.badge}>{ep.settlementStage.replace(/_/g, " ")}</Text>
              </View>
              <Text style={styles.sub}>
                {ep.provider.toUpperCase()} · {ep.externalPayoutId} · {ep.reconciliationStatus}
              </Text>
            </View>
          ))}
          {legacySettlements.map((s) => (
            <View key={s.id} style={styles.card}>
              <View style={styles.row}>
                <Text style={styles.amount}>{formatMoney(s.netMinor, s.currency)}</Text>
                <Text style={styles.badge}>{s.status}</Text>
              </View>
              <Text style={styles.sub}>
                Gross {formatMoney(s.grossMinor, s.currency)} · Fees{" "}
                {formatMoney(s.feeMinor, s.currency)}
              </Text>
            </View>
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, gap: 12 },
  infoCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#475569",
    marginTop: 4,
    textTransform: "uppercase",
  },
  heading: { fontSize: 14, fontWeight: "700", color: "#172033", marginBottom: 4 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  amount: { fontSize: 15, fontWeight: "700", color: "#172033", marginTop: 2 },
  badge: {
    fontSize: 10,
    fontWeight: "700",
    color: "#16A36A",
    backgroundColor: "#16A36A14",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  warnBadge: {
    fontSize: 10,
    fontWeight: "700",
    color: "#D97706",
    backgroundColor: "#FFFBEB",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  sub: { fontSize: 11, color: "#64748B", marginTop: 4 },
  reason: { fontSize: 12, color: "#334155", marginTop: 4 },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  confirmBtn: {
    backgroundColor: "#16A36A",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  confirmBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "600" },
  ignoreBtn: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  ignoreBtnText: { color: "#475569", fontSize: 11, fontWeight: "600" },
  addBtn: {
    backgroundColor: "#635BFF",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  addBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "600" },
  formBox: { marginTop: 10, borderTopWidth: 1, borderTopColor: "#F1F3F6", paddingTop: 6 },
  label: { fontSize: 12, fontWeight: "600", color: "#172033", marginTop: 8, marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: "#172033",
  },
  chip: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 6,
    backgroundColor: "#F7F8FA",
  },
  chipActive: { borderColor: "#635BFF", backgroundColor: "#635BFF14" },
  chipText: { fontSize: 11, fontWeight: "600", color: "#475569" },
  chipTextActive: { color: "#635BFF" },
  saveBtn: {
    marginTop: 12,
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  saveBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
});
