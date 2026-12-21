import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatMoney, parseMajorToMinor } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../src/lib/auth-store";

interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  amountMinor: number;
  amountPaidMinor: number;
  currency: string;
  invoiceStatus: string;
  dueAt: string | null;
  customer: { id: string; name: string; email: string } | null;
  paymentLinkId?: string | null;
}

interface CustomerRow {
  id: string;
  name: string;
  email: string;
}

export default function MobileInvoicesScreen() {
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const organizations = useMobileAuth((s) => s.organizations);
  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const currency = activeOrg?.currency || "USD";
  const client = getMobileApiClient();
  const queryClient = useQueryClient();

  const [showForm, setShowForm] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [itemDesc, setItemDesc] = useState("");
  const [unitPriceText, setUnitPriceText] = useState("");
  const [creating, setCreating] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);

  const { data, isRefetching, refetch } = useQuery({
    queryKey: ["mobile-invoices-full", activeOrgId],
    queryFn: () => client.getInvoices() as Promise<{ invoices?: InvoiceRow[] }>,
    enabled: Boolean(activeOrgId),
  });

  const { data: custData } = useQuery({
    queryKey: ["mobile-customers-pick", activeOrgId],
    queryFn: () => client.getCustomers() as Promise<{ customers?: CustomerRow[] }>,
    enabled: Boolean(activeOrgId),
  });

  const invoices = data?.invoices ?? [];
  const customers = custData?.customers ?? [];

  async function handleCreateInvoice() {
    const selectedCustomerId = customerId || customers[0]?.id;
    if (!selectedCustomerId) {
      Alert.alert("Customer Required", "Create a customer first before creating an invoice.");
      return;
    }
    if (!itemDesc.trim()) {
      Alert.alert("Validation", "Enter a line item description.");
      return;
    }

    let unitPriceMinor: number;
    try {
      unitPriceMinor = parseMajorToMinor(unitPriceText, currency);
    } catch (err) {
      Alert.alert("Invalid Amount", err instanceof Error ? err.message : "Check unit price.");
      return;
    }

    setCreating(true);
    try {
      await client.createInvoice({
        customerId: selectedCustomerId,
        currency,
        issueImmediately: true,
        attachPaymentLink: true,
        items: [
          {
            description: itemDesc.trim(),
            quantityMilli: 1000,
            unitPriceMinor,
            taxRateBps: 0,
          },
        ],
      });
      setItemDesc("");
      setUnitPriceText("");
      setShowForm(false);
      await queryClient.invalidateQueries({ queryKey: ["mobile-invoices-full"] });
      await queryClient.invalidateQueries({ queryKey: ["mobile-invoices"] });
      Alert.alert("Invoice Issued", "Invoice issued with an attached payment link.");
    } catch (err) {
      Alert.alert("Creation Failed", err instanceof Error ? err.message : "Could not issue invoice.");
    } finally {
      setCreating(false);
    }
  }

  async function handleSendEmail(inv: InvoiceRow) {
    setSendingId(inv.id);
    try {
      await client.sendInvoice(inv.id);
      Alert.alert("Invoice Sent", `Emailed ${inv.invoiceNumber} to ${inv.customer?.email || "customer"}.`);
    } catch (err) {
      Alert.alert("Send Failed", err instanceof Error ? err.message : "Could not send invoice.");
    } finally {
      setSendingId(null);
    }
  }

  async function handleShareSummary(inv: InvoiceRow) {
    try {
      await Share.share({
        message: `Invoice ${inv.invoiceNumber} (${formatMoney(inv.amountMinor, inv.currency)}) — Balance due: ${formatMoney(Math.max(0, inv.amountMinor - inv.amountPaidMinor), inv.currency)}`,
      });
    } catch {
      Alert.alert("Share Failed", "Could not open native share sheet.");
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
    >
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>Issued Invoices ({invoices.length})</Text>
        <Pressable style={styles.primaryBtn} onPress={() => setShowForm((v) => !v)}>
          <Text style={styles.primaryBtnText}>{showForm ? "Cancel" : "+ New Invoice"}</Text>
        </Pressable>
      </View>

      {showForm && (
        <View style={styles.card}>
          <Text style={styles.formHeading}>Issue Quick Invoice ({currency})</Text>
          <Text style={styles.label}>Customer</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
            {customers.map((c) => {
              const selected = (customerId || customers[0]?.id) === c.id;
              return (
                <Pressable
                  key={c.id}
                  style={[styles.chip, selected && styles.chipActive]}
                  onPress={() => setCustomerId(c.id)}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                    {c.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <Text style={styles.label}>Service / Item Description</Text>
          <TextInput
            style={styles.input}
            value={itemDesc}
            onChangeText={setItemDesc}
            placeholder="Monthly SaaS Subscription"
          />

          <Text style={styles.label}>Amount ({currency})</Text>
          <TextInput
            style={styles.input}
            keyboardType="decimal-pad"
            value={unitPriceText}
            onChangeText={setUnitPriceText}
            placeholder="499.00"
          />

          <Pressable
            style={[styles.submitBtn, creating && { opacity: 0.65 }]}
            onPress={() => void handleCreateInvoice()}
            disabled={creating}
          >
            {creating ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.submitBtnText}>Issue &amp; Attach Payment Link</Text>
            )}
          </Pressable>
        </View>
      )}

      {invoices.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.meta}>No invoices created yet.</Text>
        </View>
      ) : (
        invoices.map((inv) => {
          const remaining = Math.max(0, inv.amountMinor - inv.amountPaidMinor);
          return (
            <View key={inv.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.invNum}>{inv.invoiceNumber}</Text>
                <Text style={styles.amount}>{formatMoney(inv.amountMinor, inv.currency)}</Text>
              </View>
              <Text style={styles.meta}>
                {inv.customer?.name || "Customer"} · {inv.invoiceStatus} · Due{" "}
                {formatMoney(remaining, inv.currency)}
              </Text>
              <View style={styles.actionsRow}>
                {inv.customer?.email && inv.invoiceStatus !== "CANCELLED" && (
                  <Pressable
                    style={styles.secondaryBtn}
                    onPress={() => void handleSendEmail(inv)}
                    disabled={sendingId === inv.id}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {sendingId === inv.id ? "Sending..." : "Email Invoice"}
                    </Text>
                  </Pressable>
                )}
                <Pressable style={styles.secondaryBtn} onPress={() => void handleShareSummary(inv)}>
                  <Text style={styles.secondaryBtnText}>Share</Text>
                </Pressable>
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, gap: 10 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  headerTitle: { fontSize: 15, fontWeight: "700", color: "#172033" },
  primaryBtn: {
    backgroundColor: "#635BFF",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  formHeading: { fontSize: 14, fontWeight: "700", color: "#172033", marginBottom: 4 },
  label: { fontSize: 12, fontWeight: "600", color: "#172033", marginTop: 10, marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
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
  chipText: { fontSize: 12, color: "#475569" },
  chipTextActive: { color: "#635BFF", fontWeight: "700" },
  submitBtn: {
    marginTop: 14,
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  submitBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  invNum: { fontSize: 14, fontWeight: "700", color: "#172033" },
  amount: { fontSize: 14, fontWeight: "700", color: "#172033" },
  meta: { fontSize: 11, color: "#64748B", marginTop: 4 },
  actionsRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "#F7F8FA",
  },
  secondaryBtnText: { fontSize: 11, fontWeight: "600", color: "#172033" },
});
