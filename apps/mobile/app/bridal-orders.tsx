import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useQuery } from "@tanstack/react-query";
import { formatMoney } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../src/lib/auth-store";

interface BridalOrderItem {
  id: string;
  invoiceNumber: string;
  clientName: string;
  garmentTitle: string;
  productionStage: string;
  stylistName: string | null;
  currency: string;
  amountMinor: number;
  amountPaidMinor: number;
  pendingMinor: number;
  cogsPercent: number;
  exceedsCogsCeiling: boolean;
  whatsappUrl: string | null;
}

interface BridalOrdersResponse {
  orders?: BridalOrderItem[];
}

interface CoutureRunwayResponse {
  runway?: {
    currency: string;
    coutureOrderCount: number;
    totalBookedMinor: number;
    upfrontCollectedMinor: number;
    pendingReceivablesMinor: number;
    runwayMonthsConservative: number | null;
    trueContributionMarginPct: number;
    totalResellerSavingsMinor: number;
  };
}

const STAGE_FILTERS = [
  "ALL",
  "BOOKING_ADVANCE",
  "EMBROIDERY",
  "TRIAL_FITTING",
  "READY_TO_DISPATCH",
  "DELIVERED",
] as const;

export default function MobileBridalOrdersScreen() {
  const { activeOrganizationId } = useMobileAuth();
  const client = getMobileApiClient();
  const [stage, setStage] = useState<(typeof STAGE_FILTERS)[number]>("ALL");

  const ordersQuery = useQuery({
    queryKey: ["mobile-bridal-orders", activeOrganizationId, stage],
    queryFn: () =>
      client.request<BridalOrdersResponse>(
        `/api/v1/bridal-orders?stage=${encodeURIComponent(stage)}`
      ),
    enabled: Boolean(activeOrganizationId),
  });

  const runwayQuery = useQuery({
    queryKey: ["mobile-couture-runway", activeOrganizationId],
    queryFn: () =>
      client.request<CoutureRunwayResponse>("/api/v1/analytics/couture-runway"),
    enabled: Boolean(activeOrganizationId),
  });

  async function handleOpenWhatsApp(url: string | null, clientName: string) {
    if (!url) {
      Alert.alert("Link Unavailable", `No hosted checkout URL is attached for ${clientName}.`);
      return;
    }
    const supported = await Linking.canOpenURL(url);
    if (!supported) {
      Alert.alert("Cannot Open WhatsApp", "Install WhatsApp or open the checkout link on web.");
      return;
    }
    await Linking.openURL(url);
  }

  const runway = runwayQuery.data?.runway;
  const orders = ordersQuery.data?.orders ?? [];
  const refreshing = ordersQuery.isRefetching || runwayQuery.isRefetching;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            void ordersQuery.refetch();
            void runwayQuery.refetch();
          }}
        />
      }
    >
      {runway && (
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>
            Couture Cash Runway ({runway.currency}) · {runway.coutureOrderCount} orders
          </Text>
          <Text style={styles.summaryValue}>
            {formatMoney(runway.upfrontCollectedMinor, runway.currency)} collected
          </Text>
          <Text style={styles.summaryMeta}>
            Pending: {formatMoney(runway.pendingReceivablesMinor, runway.currency)} · Margin{" "}
            {runway.trueContributionMarginPct}%
            {runway.runwayMonthsConservative !== null
              ? ` · ${runway.runwayMonthsConservative}m runway`
              : ""}
          </Text>
          {runway.totalResellerSavingsMinor > 0 && (
            <Text style={styles.savingsText}>
              Reseller Commission Saved: {formatMoney(runway.totalResellerSavingsMinor, runway.currency)}
            </Text>
          )}
        </View>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
        <View style={styles.filterRow}>
          {STAGE_FILTERS.map((item) => (
            <Pressable
              key={item}
              onPress={() => setStage(item)}
              style={[styles.filterPill, stage === item && styles.filterPillActive]}
            >
              <Text style={[styles.filterText, stage === item && styles.filterTextActive]}>
                {item === "ALL" ? "All" : item.replace(/_/g, " ")}
              </Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      {ordersQuery.isLoading ? (
        <ActivityIndicator color="#635BFF" style={{ marginTop: 28 }} />
      ) : orders.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No bespoke couture orders</Text>
          <Text style={styles.emptyText}>
            Orders created from Boutique Bespoke &amp; Bridal on web appear here with live
            WhatsApp payment concierge links.
          </Text>
        </View>
      ) : (
        orders.map((ord) => (
          <View key={ord.id} style={styles.rowCard}>
            <View style={styles.rowTop}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.clientName}>{ord.clientName}</Text>
                <Text style={styles.garmentText}>{ord.garmentTitle}</Text>
                <Text style={styles.metaText}>
                  {ord.invoiceNumber}
                  {ord.stylistName ? ` · Stylist: ${ord.stylistName}` : ""}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Text style={styles.amount}>{formatMoney(ord.amountMinor, ord.currency)}</Text>
                <Text style={styles.paidMeta}>
                  Paid {formatMoney(ord.amountPaidMinor, ord.currency)}
                </Text>
              </View>
            </View>

            <View style={styles.rowBottom}>
              <View>
                <Text style={styles.stageBadge}>{ord.productionStage.replace(/_/g, " ")}</Text>
                {ord.cogsPercent > 0 && (
                  <Text
                    style={[
                      styles.cogsText,
                      ord.exceedsCogsCeiling ? styles.cogsAlert : styles.cogsOk,
                    ]}
                  >
                    COGS {ord.cogsPercent}%{ord.exceedsCogsCeiling ? " (>30% ceiling)" : ""}
                  </Text>
                )}
              </View>
              {ord.pendingMinor > 0 && (
                <Pressable
                  style={styles.waBtn}
                  onPress={() => void handleOpenWhatsApp(ord.whatsappUrl, ord.clientName)}
                >
                  <Text style={styles.waBtnText}>
                    WhatsApp ({formatMoney(ord.pendingMinor, ord.currency)})
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, paddingBottom: 36, gap: 12 },
  summaryCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  summaryLabel: { fontSize: 12, fontWeight: "600", color: "#64748B" },
  summaryValue: { fontSize: 19, fontWeight: "700", color: "#172033", marginTop: 4 },
  summaryMeta: { fontSize: 12, color: "#635BFF", marginTop: 4, fontWeight: "600" },
  savingsText: { fontSize: 11, color: "#16A36A", marginTop: 4, fontWeight: "600" },
  filterScroll: { flexGrow: 0 },
  filterRow: { flexDirection: "row", gap: 8 },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    backgroundColor: "#FFFFFF",
  },
  filterPillActive: { borderColor: "#635BFF", backgroundColor: "#EEF2FF" },
  filterText: { fontSize: 11, fontWeight: "600", color: "#64748B" },
  filterTextActive: { color: "#635BFF" },
  rowCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    gap: 10,
  },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  clientName: { fontSize: 14, fontWeight: "700", color: "#172033" },
  garmentText: { fontSize: 13, fontWeight: "600", color: "#334155", marginTop: 2 },
  metaText: { fontSize: 11, color: "#64748B", marginTop: 2 },
  amount: { fontSize: 14, fontWeight: "700", color: "#172033" },
  paidMeta: { fontSize: 11, color: "#16A36A", marginTop: 2, fontWeight: "600" },
  rowBottom: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  stageBadge: {
    fontSize: 11,
    fontWeight: "700",
    color: "#635BFF",
  },
  cogsText: { fontSize: 11, marginTop: 2, fontWeight: "600" },
  cogsAlert: { color: "#DC4545" },
  cogsOk: { color: "#64748B" },
  waBtn: {
    backgroundColor: "#16A34A",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  waBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "600" },
  emptyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    alignItems: "center",
  },
  emptyTitle: { fontSize: 14, fontWeight: "700", color: "#172033" },
  emptyText: { fontSize: 12, color: "#64748B", textAlign: "center", marginTop: 6 },
});
