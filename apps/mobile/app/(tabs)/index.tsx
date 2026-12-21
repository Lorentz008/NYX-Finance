import React, { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { formatCompactMoney, formatMoney } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../../src/lib/auth-store";

interface IntelligenceApiResult {
  targetCurrency: string;
  hasMixedCurrencies: boolean;
  summary: {
    totalCollectedMinor: number;
    netCollectedMinor: number;
    grossRevenueMinor: number;
    settledAmountMinor: number;
    bankVerifiedAmountMinor: number;
    pendingSettlementMinor: number;
    outstandingInvoicesMinor: number;
    recordedExpensesMinor: number;
    estimatedOperatingProfitMinor: number;
    successfulCount: number;
    successRate: number;
    unreconciledCount: number;
    discrepanciesCount: number;
  };
}

interface OverviewApiResult {
  recentTransactions?: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    method: string;
    customer: { name: string } | null;
  }>;
}

const DATE_RANGES = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "90d", label: "90d" },
] as const;

export default function MobileHomeScreen() {
  const router = useRouter();
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const organizations = useMobileAuth((s) => s.organizations);
  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const [range, setRange] = useState("30d");
  const client = getMobileApiClient();

  const {
    data: intel,
    isRefetching,
    refetch: refetchIntel,
  } = useQuery({
    queryKey: ["mobile-intelligence", activeOrgId, range],
    queryFn: () =>
      client.getFinOpsIntelligence({ range }) as Promise<IntelligenceApiResult>,
    enabled: Boolean(activeOrgId),
  });

  const { data: overview, refetch: refetchOverview } = useQuery({
    queryKey: ["mobile-overview", activeOrgId, range],
    queryFn: () => client.getOverview(range) as Promise<OverviewApiResult>,
    enabled: Boolean(activeOrgId),
  });

  const { data: notifData } = useQuery({
    queryKey: ["mobile-notifications-badge", activeOrgId],
    queryFn: () =>
      client.getNotifications() as Promise<{ notifications?: Array<{ read: boolean }> }>,
    enabled: Boolean(activeOrgId),
  });

  const unreadCount = (notifData?.notifications ?? []).filter((n) => !n.read).length;
  const currency = intel?.targetCurrency || activeOrg?.currency || "USD";
  const s = intel?.summary;

  async function onRefresh() {
    await Promise.all([refetchIntel(), refetchOverview()]);
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void onRefresh()} />}
    >
      <View style={styles.headerCard}>
        <View style={{ flex: 1 }}>
          <Text style={styles.orgName}>{activeOrg?.name || "Workspace"}</Text>
          <Text style={styles.modeSub}>
            {activeOrg?.mode || "TEST"} · {activeOrg?.country || "Global"} · {currency}
          </Text>
        </View>
        <Pressable style={styles.alertBtn} onPress={() => router.push("/notifications")}>
          <Text style={styles.alertBtnText}>
            Alerts{unreadCount > 0 ? ` (${unreadCount})` : ""}
          </Text>
        </Pressable>
      </View>

      <View style={styles.rangeRow}>
        {DATE_RANGES.map((r) => {
          const active = r.id === range;
          return (
            <Pressable
              key={r.id}
              onPress={() => setRange(r.id)}
              style={[styles.rangeChip, active && styles.rangeChipActive]}
            >
              <Text style={[styles.rangeText, active && styles.rangeTextActive]}>
                {r.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.grid}>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Total Collected</Text>
          <Text style={styles.metricValue}>
            {formatCompactMoney(s?.totalCollectedMinor ?? 0, currency)}
          </Text>
          <Text style={styles.metricSub}>
            Net {formatCompactMoney(s?.netCollectedMinor ?? 0, currency)}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Settled (Provider)</Text>
          <Text style={styles.metricValue}>
            {formatCompactMoney(s?.settledAmountMinor ?? 0, currency)}
          </Text>
          <Text style={styles.metricSub}>
            Bank {formatCompactMoney(s?.bankVerifiedAmountMinor ?? 0, currency)}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Est. Operating Profit</Text>
          <Text
            style={[
              styles.metricValue,
              (s?.estimatedOperatingProfitMinor ?? 0) < 0 && { color: "#DC4545" },
            ]}
          >
            {formatCompactMoney(s?.estimatedOperatingProfitMinor ?? 0, currency)}
          </Text>
          <Text style={styles.metricSub}>
            Exp {formatCompactMoney(s?.recordedExpensesMinor ?? 0, currency)}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Success &amp; Recon</Text>
          <Text style={styles.metricValue}>{s?.successRate ?? 0}%</Text>
          <Text style={styles.metricSub}>
            {s?.unreconciledCount ?? 0} unrecon · {s?.discrepanciesCount ?? 0} flag
          </Text>
        </View>
      </View>

      <View style={styles.quickRow}>
        <Pressable style={styles.quickBtn} onPress={() => router.push("/(tabs)/collect")}>
          <Text style={styles.quickBtnText}>+ Collect</Text>
        </Pressable>
        <Pressable style={styles.quickBtn} onPress={() => router.push("/invoices")}>
          <Text style={styles.quickBtnText}>Invoices</Text>
        </Pressable>
        <Pressable style={styles.quickBtn} onPress={() => router.push("/customers")}>
          <Text style={styles.quickBtnText}>Customers</Text>
        </Pressable>
        <Pressable style={styles.quickBtn} onPress={() => router.push("/(tabs)/finance")}>
          <Text style={styles.quickBtnText}>FinOps</Text>
        </Pressable>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Recent Activity</Text>
        {(overview?.recentTransactions ?? []).length === 0 ? (
          <Text style={styles.empty}>No transactions recorded in this window.</Text>
        ) : (
          (overview?.recentTransactions ?? []).slice(0, 5).map((tx) => (
            <View key={tx.id} style={styles.row}>
              <View>
                <Text style={styles.rowTitle}>{tx.customer?.name || "Customer"}</Text>
                <Text style={styles.rowSub}>
                  {tx.method} · {tx.status}
                </Text>
              </View>
              <Text style={styles.rowAmount}>{formatMoney(tx.amountMinor, tx.currency)}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, gap: 12 },
  headerCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  orgName: { fontSize: 15, fontWeight: "700", color: "#172033" },
  modeSub: { fontSize: 11, color: "#64748B", marginTop: 2 },
  alertBtn: {
    backgroundColor: "#635BFF14",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  alertBtnText: { fontSize: 11, fontWeight: "700", color: "#635BFF" },
  rangeRow: { flexDirection: "row", gap: 8 },
  rangeChip: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  rangeChipActive: { borderColor: "#635BFF", backgroundColor: "#635BFF14" },
  rangeText: { fontSize: 12, fontWeight: "600", color: "#64748B" },
  rangeTextActive: { color: "#635BFF" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  metricCard: {
    width: "48.4%",
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  metricLabel: { fontSize: 11, color: "#64748B", fontWeight: "500" },
  metricValue: { fontSize: 18, fontWeight: "700", color: "#172033", marginTop: 5 },
  metricSub: { fontSize: 11, color: "#64748B", marginTop: 3 },
  quickRow: { flexDirection: "row", gap: 8 },
  quickBtn: {
    flex: 1,
    backgroundColor: "#172033",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  quickBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "600" },
  sectionCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: "#172033", marginBottom: 8 },
  empty: { fontSize: 12, color: "#64748B", paddingVertical: 10 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#F1F3F6",
  },
  rowTitle: { fontSize: 13, fontWeight: "600", color: "#172033" },
  rowSub: { fontSize: 11, color: "#64748B", marginTop: 2 },
  rowAmount: { fontSize: 13, fontWeight: "600", color: "#172033" },
});
