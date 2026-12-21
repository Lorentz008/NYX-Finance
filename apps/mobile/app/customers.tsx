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
import { formatMoney } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../src/lib/auth-store";

interface CustomerRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  segment: string;
  totalSpentMinor: number;
  totalOutstandingMinor?: number;
}

export default function MobileCustomersScreen() {
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const organizations = useMobileAuth((s) => s.organizations);
  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const currency = activeOrg?.currency || "USD";
  const client = getMobileApiClient();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);

  const { data, isRefetching, refetch } = useQuery({
    queryKey: ["mobile-customers-full", activeOrgId, search],
    queryFn: () =>
      client.getCustomers(search.trim() || undefined) as Promise<{
        customers?: CustomerRow[];
      }>,
    enabled: Boolean(activeOrgId),
  });

  const customers = data?.customers ?? [];

  async function handleCreate() {
    if (name.trim().length < 2 || !email.trim().includes("@")) {
      Alert.alert("Validation", "Enter a valid customer name and email.");
      return;
    }
    setSaving(true);
    try {
      await client.createCustomer({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        segment: "Standard",
        taxCountry: activeOrg?.country,
      });
      setName("");
      setEmail("");
      setPhone("");
      setShowForm(false);
      await queryClient.invalidateQueries({ queryKey: ["mobile-customers-full"] });
      await queryClient.invalidateQueries({ queryKey: ["mobile-customers"] });
      Alert.alert("Customer Added", "Saved to your workspace CRM.");
    } catch (err) {
      Alert.alert("Save Failed", err instanceof Error ? err.message : "Could not add customer.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
    >
      <View style={styles.headerRow}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search name, email, or tax ID..."
          value={search}
          onChangeText={setSearch}
        />
        <Pressable style={styles.primaryBtn} onPress={() => setShowForm((v) => !v)}>
          <Text style={styles.primaryBtnText}>{showForm ? "Cancel" : "+ Add"}</Text>
        </Pressable>
      </View>

      {showForm && (
        <View style={styles.card}>
          <Text style={styles.formHeading}>New Customer</Text>
          <Text style={styles.label}>Name</Text>
          <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Jane Doe" />
          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            autoCapitalize="none"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            placeholder="jane@company.com"
          />
          <Text style={styles.label}>Phone (optional)</Text>
          <TextInput
            style={styles.input}
            keyboardType="phone-pad"
            value={phone}
            onChangeText={setPhone}
            placeholder="+1 415 555 0100"
          />
          <Pressable
            style={[styles.submitBtn, saving && { opacity: 0.65 }]}
            onPress={() => void handleCreate()}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.submitBtnText}>Save Customer</Text>
            )}
          </Pressable>
        </View>
      )}

      {customers.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.meta}>No matching customers found.</Text>
        </View>
      ) : (
        customers.map((c) => (
          <View key={c.id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.name}>{c.name}</Text>
              <Text style={styles.amount}>{formatMoney(c.totalSpentMinor, currency)}</Text>
            </View>
            <Text style={styles.meta}>
              {c.email}
              {c.phone ? ` · ${c.phone}` : ""} · {c.segment}
            </Text>
            {(c.totalOutstandingMinor ?? 0) > 0 && (
              <Text style={styles.outstanding}>
                Outstanding: {formatMoney(c.totalOutstandingMinor ?? 0, currency)}
              </Text>
            )}
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, gap: 10 },
  headerRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  searchInput: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: "#172033",
  },
  primaryBtn: {
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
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
  submitBtn: {
    marginTop: 14,
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  submitBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  name: { fontSize: 14, fontWeight: "700", color: "#172033" },
  amount: { fontSize: 14, fontWeight: "700", color: "#172033" },
  meta: { fontSize: 11, color: "#64748B", marginTop: 4 },
  outstanding: { fontSize: 11, color: "#D97706", fontWeight: "600", marginTop: 4 },
});
