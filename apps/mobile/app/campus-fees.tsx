import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatMoney } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../src/lib/auth-store";

interface CampusFeeRecord {
  id: string;
  invoiceNumber: string;
  campaignTitle: string;
  rollNumber: string;
  program: string;
  studentName: string;
  currency: string;
  amountMinor: number;
  pendingMinor: number;
  invoiceStatus: string;
  isOverdue: boolean;
}

interface CampusFeeResponse {
  records?: CampusFeeRecord[];
  summaryByCurrency?: Array<{
    currency: string;
    totalBilledMinor: number;
    totalCollectedMinor: number;
    totalPendingMinor: number;
    studentCount: number;
    collectionRatePercent: number;
  }>;
}

export default function MobileCampusFeesScreen() {
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useMobileAuth();
  const client = getMobileApiClient();
  const [filter, setFilter] = useState<"ALL" | "OVERDUE" | "PAID">("ALL");
  const [remindingId, setRemindingId] = useState<string | null>(null);

  const { data, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ["mobile-campus-fees", activeOrganizationId, filter],
    queryFn: () => client.getCampusFees(filter) as Promise<CampusFeeResponse>,
    enabled: Boolean(activeOrganizationId),
  });

  async function handleRemindStudent(invoiceId: string, studentName: string) {
    setRemindingId(invoiceId);
    try {
      await client.sendCampusFeeReminders([invoiceId]);
      Alert.alert("Reminder Sent", `Email & WhatsApp notice queued for ${studentName}.`);
      await queryClient.invalidateQueries({ queryKey: ["mobile-campus-fees"] });
    } catch (err) {
      Alert.alert(
        "Reminder Error",
        err instanceof Error ? err.message : "Could not send fee reminder."
      );
    } finally {
      setRemindingId(null);
    }
  }

  const summaries = data?.summaryByCurrency ?? [];
  const records = data?.records ?? [];

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />
      }
    >
      {summaries.map((sum) => (
        <View key={sum.currency} style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>
            Campus Collection ({sum.currency}) · {sum.studentCount} students
          </Text>
          <Text style={styles.summaryValue}>
            {formatMoney(sum.totalCollectedMinor, sum.currency)} /{" "}
            {formatMoney(sum.totalBilledMinor, sum.currency)}
          </Text>
          <Text style={styles.summaryMeta}>
            Pending: {formatMoney(sum.totalPendingMinor, sum.currency)} ({sum.collectionRatePercent}% collected)
          </Text>
        </View>
      ))}

      <View style={styles.filterRow}>
        {(["ALL", "OVERDUE", "PAID"] as const).map((tab) => (
          <Pressable
            key={tab}
            style={[styles.filterPill, filter === tab && styles.filterPillActive]}
            onPress={() => setFilter(tab)}
          >
            <Text style={[styles.filterText, filter === tab && styles.filterTextActive]}>
              {tab}
            </Text>
          </Pressable>
        ))}
      </View>

      {isLoading ? (
        <ActivityIndicator size="large" color="#635BFF" style={{ marginTop: 32 }} />
      ) : records.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Campus Fee Records</Text>
          <Text style={styles.emptyText}>
            Launch a student fee rollout from the NYX web dashboard to track &amp; remind dues here.
          </Text>
        </View>
      ) : (
        records.map((item) => (
          <View key={item.id} style={styles.rowCard}>
            <View style={styles.rowTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.studentName}>{item.studentName}</Text>
                <Text style={styles.studentMeta}>
                  {item.rollNumber || item.invoiceNumber} · {item.campaignTitle}
                </Text>
              </View>
              <Text style={styles.amount}>
                {formatMoney(item.pendingMinor > 0 ? item.pendingMinor : item.amountMinor, item.currency)}
              </Text>
            </View>
            <View style={styles.rowBottom}>
              <Text
                style={[
                  styles.statusTag,
                  item.invoiceStatus === "PAID"
                    ? styles.statusPaid
                    : item.isOverdue
                      ? styles.statusOverdue
                      : styles.statusPending,
                ]}
              >
                {item.isOverdue ? "OVERDUE" : item.invoiceStatus}
              </Text>
              {item.pendingMinor > 0 && (
                <Pressable
                  style={styles.remindBtn}
                  disabled={remindingId === item.id}
                  onPress={() => void handleRemindStudent(item.id, item.studentName)}
                >
                  <Text style={styles.remindBtnText}>
                    {remindingId === item.id ? "Sending..." : "Send Reminder"}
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
  filterRow: { flexDirection: "row", gap: 8 },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    backgroundColor: "#FFFFFF",
  },
  filterPillActive: { borderColor: "#635BFF", backgroundColor: "#EEF2FF" },
  filterText: { fontSize: 12, fontWeight: "600", color: "#64748B" },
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
  studentName: { fontSize: 14, fontWeight: "700", color: "#172033" },
  studentMeta: { fontSize: 11, color: "#64748B", marginTop: 2 },
  amount: { fontSize: 14, fontWeight: "700", color: "#172033" },
  rowBottom: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  statusTag: { fontSize: 11, fontWeight: "700" },
  statusPaid: { color: "#16A36A" },
  statusOverdue: { color: "#DC4545" },
  statusPending: { color: "#D97706" },
  remindBtn: {
    backgroundColor: "#635BFF",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  remindBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "600" },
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
