import React, { useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useQuery } from "@tanstack/react-query";
import { formatMoney } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../../src/lib/auth-store";

interface UnifiedPaymentItem {
  id: string;
  externalTransactionId: string;
  grossAmountMinor: number;
  feeMinor: number;
  taxMinor: number;
  netAmountMinor: number;
  currency: string;
  status: string;
  reconciliationStatus: string;
  paymentMethod: string;
  provider: string;
  isSimulated: boolean;
  transactionDate: string;
  customer: { name: string; email: string } | null;
}

const PROVIDERS = ["ALL", "RAZORPAY", "STRIPE", "CSV_UPLOAD", "MOCK"] as const;

export default function MobilePaymentsScreen() {
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState<string>("ALL");
  const [selected, setSelected] = useState<UnifiedPaymentItem | null>(null);

  const queryStr = useMemo(() => {
    const qs = new URLSearchParams();
    if (provider !== "ALL") qs.set("provider", provider.toLowerCase());
    if (search.trim()) qs.set("search", search.trim());
    return qs.toString();
  }, [provider, search]);

  const { data, isRefetching, refetch } = useQuery({
    queryKey: ["mobile-unified-payments", activeOrgId, queryStr],
    queryFn: () =>
      getMobileApiClient().getPayments(queryStr) as Promise<{
        transactions?: UnifiedPaymentItem[];
      }>,
    enabled: Boolean(activeOrgId),
  });

  const transactions = data?.transactions ?? [];

  return (
    <View style={styles.container}>
      <View style={styles.filterBox}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search tx ID, customer, email..."
          value={search}
          onChangeText={setSearch}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
          {PROVIDERS.map((p) => {
            const active = p === provider;
            return (
              <Pressable
                key={p}
                onPress={() => setProvider(p)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{p}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        contentContainerStyle={styles.content}
        data={transactions}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
        ListEmptyComponent={
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No matching payments in Unified Inbox.</Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable style={styles.card} onPress={() => setSelected(item)}>
            <View style={styles.rowTop}>
              <Text style={styles.customer} numberOfLines={1}>
                {item.customer?.name || item.externalTransactionId}
              </Text>
              <Text style={styles.amount}>{formatMoney(item.grossAmountMinor, item.currency)}</Text>
            </View>
            <View style={styles.rowBottom}>
              <Text style={styles.meta}>
                {item.provider.toUpperCase()} · {item.paymentMethod} · {item.status} ·{" "}
                {item.reconciliationStatus}
                {item.isSimulated ? " · TEST" : ""}
              </Text>
            </View>
          </Pressable>
        )}
      />

      <Modal visible={Boolean(selected)} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            {selected && (
              <>
                <Text style={styles.modalTitle}>Payment Details</Text>
                <Text style={styles.modalAmount}>
                  {formatMoney(selected.grossAmountMinor, selected.currency)}
                </Text>
                <DetailRow label="Provider" value={selected.provider.toUpperCase()} />
                <DetailRow label="Provider Ref" value={selected.externalTransactionId} />
                <DetailRow label="Status" value={selected.status} />
                <DetailRow label="Reconciliation" value={selected.reconciliationStatus} />
                <DetailRow label="Method" value={selected.paymentMethod} />
                <DetailRow
                  label="Fee + Tax"
                  value={formatMoney(selected.feeMinor + selected.taxMinor, selected.currency)}
                />
                <DetailRow
                  label="Net Settled Basis"
                  value={formatMoney(selected.netAmountMinor, selected.currency)}
                />
                <DetailRow
                  label="Customer"
                  value={selected.customer ? `${selected.customer.name} (${selected.customer.email})` : "—"}
                />
                <DetailRow
                  label="Timestamp"
                  value={new Date(selected.transactionDate).toLocaleString()}
                />
                <Pressable style={styles.closeBtn} onPress={() => setSelected(null)}>
                  <Text style={styles.closeBtnText}>Close</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  filterBox: {
    backgroundColor: "#FFFFFF",
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  searchInput: {
    backgroundColor: "#F7F8FA",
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
    backgroundColor: "#FFFFFF",
  },
  chipActive: { borderColor: "#635BFF", backgroundColor: "#635BFF14" },
  chipText: { fontSize: 11, fontWeight: "600", color: "#64748B" },
  chipTextActive: { color: "#635BFF" },
  content: { padding: 16, gap: 10 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  customer: { fontSize: 14, fontWeight: "600", color: "#172033", flex: 1, marginRight: 8 },
  amount: { fontSize: 14, fontWeight: "700", color: "#172033" },
  rowBottom: { marginTop: 6 },
  meta: { fontSize: 11, color: "#64748B" },
  emptyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 24,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    alignItems: "center",
  },
  emptyText: { fontSize: 13, color: "#64748B" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 20,
    gap: 8,
  },
  modalTitle: { fontSize: 13, fontWeight: "700", color: "#64748B", textTransform: "uppercase" },
  modalAmount: { fontSize: 24, fontWeight: "700", color: "#172033", marginBottom: 6 },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: "#F1F3F6",
    gap: 10,
  },
  detailLabel: { fontSize: 12, color: "#64748B" },
  detailValue: { fontSize: 12, fontWeight: "600", color: "#172033", flexShrink: 1, textAlign: "right" },
  closeBtn: {
    marginTop: 12,
    backgroundColor: "#172033",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  closeBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
});
