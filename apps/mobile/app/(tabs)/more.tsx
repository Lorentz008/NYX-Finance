import React, { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { formatMoney } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../../src/lib/auth-store";
import { isBiometricSupported } from "../../src/lib/biometrics";

interface CustomersSummary {
  customers?: Array<{
    id: string;
    name: string;
    email: string;
    totalSpentMinor: number;
  }>;
}

interface InvoicesSummary {
  invoices?: Array<{
    id: string;
    invoiceNumber: string;
    amountMinor: number;
    currency: string;
    invoiceStatus: string;
    customer: { name: string } | null;
  }>;
}

export default function MobileMoreScreen() {
  const router = useRouter();
  const {
    user,
    organizations,
    activeOrganizationId,
    biometricEnabled,
    setBiometricEnabled,
    switchOrganization,
    logout,
  } = useMobileAuth();
  const activeOrg = organizations.find((o) => o.id === activeOrganizationId) ?? organizations[0];
  const client = getMobileApiClient();
  const [bioMeta, setBioMeta] = useState({ supported: false, enrolled: false, label: "Biometrics" });

  useEffect(() => {
    void isBiometricSupported().then(setBioMeta);
  }, []);

  const { data: custData } = useQuery({
    queryKey: ["mobile-customers", activeOrgIdOrFallback(activeOrganizationId)],
    queryFn: () => client.getCustomers() as Promise<CustomersSummary>,
    enabled: Boolean(activeOrganizationId),
  });

  const { data: invData } = useQuery({
    queryKey: ["mobile-invoices", activeOrgIdOrFallback(activeOrganizationId)],
    queryFn: () => client.getInvoices() as Promise<InvoicesSummary>,
    enabled: Boolean(activeOrganizationId),
  });

  async function handleToggleBiometrics(nextVal: boolean) {
    if (nextVal && !bioMeta.enrolled) {
      Alert.alert(
        "Biometrics Unavailable",
        "Enroll Face ID or Fingerprint in your device settings first."
      );
      return;
    }
    const res = await setBiometricEnabled(nextVal);
    if (!res.ok) {
      Alert.alert("Security Check", res.error || "Could not change biometric lock setting.");
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.name}>{user?.name || "Account"}</Text>
        <Text style={styles.email}>
          {user?.email} · Plan: {activeOrg?.planTier || "FREE"}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Business Operations</Text>
        <Pressable style={styles.navRow} onPress={() => router.push("/invoices")}>
          <View>
            <Text style={styles.orgName}>Invoices</Text>
            <Text style={styles.orgMeta}>
              {invData?.invoices?.length ?? 0} total · issue &amp; email invoices
            </Text>
          </View>
          <Text style={styles.chevron}>Open ›</Text>
        </Pressable>
        <Pressable style={styles.navRow} onPress={() => router.push("/campus-fees")}>
          <View>
            <Text style={styles.orgName}>Campus Fees</Text>
            <Text style={styles.orgMeta}>Student fee ledger &amp; one-tap reminders</Text>
          </View>
          <Text style={styles.chevron}>Open ›</Text>
        </Pressable>
        <Pressable style={styles.navRow} onPress={() => router.push("/bridal-orders")}>
          <View>
            <Text style={styles.orgName}>Bridal &amp; Couture Orders</Text>
            <Text style={styles.orgMeta}>Bespoke milestones, cash runway &amp; WhatsApp concierge</Text>
          </View>
          <Text style={styles.chevron}>Open ›</Text>
        </Pressable>
        <Pressable style={styles.navRow} onPress={() => router.push("/customers")}>
          <View>
            <Text style={styles.orgName}>Customers CRM</Text>
            <Text style={styles.orgMeta}>
              {custData?.customers?.length ?? 0} contacts · add &amp; search customers
            </Text>
          </View>
          <Text style={styles.chevron}>Open ›</Text>
        </Pressable>
        <Pressable style={styles.navRow} onPress={() => router.push("/notifications")}>
          <View>
            <Text style={styles.orgName}>Notification Center</Text>
            <Text style={styles.orgMeta}>Alert feed, push registration &amp; preferences</Text>
          </View>
          <Text style={styles.chevron}>Open ›</Text>
        </Pressable>
        <Pressable style={styles.navRow} onPress={() => router.push("/onboarding")}>
          <View>
            <Text style={styles.orgName}>Business Profile &amp; Currency</Text>
            <Text style={styles.orgMeta}>
              {activeOrg?.country || "Global"} · {activeOrg?.currency || "USD"} ·{" "}
              {activeOrg?.timezone || "UTC"}
            </Text>
          </View>
          <Text style={styles.chevron}>Edit ›</Text>
        </Pressable>
      </View>

      {(invData?.invoices ?? []).length > 0 && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Recent Invoices</Text>
          {(invData?.invoices ?? []).slice(0, 3).map((inv) => (
            <View key={inv.id} style={styles.listRow}>
              <View>
                <Text style={styles.orgName}>{inv.invoiceNumber}</Text>
                <Text style={styles.orgMeta}>
                  {inv.customer?.name || "Customer"} · {inv.invoiceStatus}
                </Text>
              </View>
              <Text style={styles.amountText}>
                {formatMoney(inv.amountMinor, inv.currency)}
              </Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>App Security</Text>
        <View style={styles.switchRow}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Text style={styles.orgName}>{bioMeta.label} Lock</Text>
            <Text style={styles.orgMeta}>
              {bioMeta.supported
                ? "Require biometric unlock when returning to NYX Finance"
                : "Biometric hardware unavailable on this device"}
            </Text>
          </View>
          <Switch
            value={biometricEnabled}
            onValueChange={(v) => void handleToggleBiometrics(v)}
            trackColor={{ true: "#635BFF", false: "#CBD5E1" }}
          />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Switch Organization</Text>
        {organizations.map((org) => {
          const active = org.id === activeOrganizationId;
          return (
            <Pressable
              key={org.id}
              onPress={() => void switchOrganization(org.id)}
              style={[styles.orgRow, active && styles.orgRowActive]}
            >
              <View>
                <Text style={styles.orgName}>{org.name}</Text>
                <Text style={styles.orgMeta}>
                  {org.country} · {org.currency} · {org.role}
                </Text>
              </View>
              {active && <Text style={styles.activeTag}>Active</Text>}
            </Pressable>
          );
        })}
      </View>

      <Pressable style={styles.logoutBtn} onPress={() => void logout()}>
        <Text style={styles.logoutText}>Sign Out</Text>
      </Pressable>
    </ScrollView>
  );
}

function activeOrgIdOrFallback(id: string | null) {
  return id || "none";
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, gap: 12 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  name: { fontSize: 16, fontWeight: "700", color: "#172033" },
  email: { fontSize: 12, color: "#64748B", marginTop: 2 },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: "#172033", marginBottom: 8 },
  navRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#F1F3F6",
  },
  chevron: { fontSize: 12, fontWeight: "700", color: "#635BFF" },
  listRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#F1F3F6",
  },
  amountText: { fontSize: 13, fontWeight: "600", color: "#172033" },
  switchRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  orgRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    marginTop: 6,
  },
  orgRowActive: { borderColor: "#635BFF", backgroundColor: "#635BFF0D" },
  orgName: { fontSize: 13, fontWeight: "600", color: "#172033" },
  orgMeta: { fontSize: 11, color: "#64748B", marginTop: 2 },
  activeTag: { fontSize: 11, fontWeight: "700", color: "#635BFF" },
  logoutBtn: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
    marginTop: 4,
  },
  logoutText: { color: "#DC4545", fontSize: 14, fontWeight: "600" },
});
