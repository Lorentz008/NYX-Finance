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
import { getMobileApiClient, useMobileAuth } from "../../src/lib/auth-store";

interface ConnectionItem {
  id: string;
  provider: string;
  displayName: string;
  mode: string;
  capabilities?: {
    supportsDynamicQr?: boolean;
    supportsStaticQr?: boolean;
    supportsPaymentLinks?: boolean;
  };
}

interface PaymentLinkItem {
  id: string;
  title: string;
  shortCode: string;
  provider: string;
  providerUrl: string | null;
  amountMinor: number;
  currency: string;
  status: string;
}

interface QrCodeItem {
  id: string;
  title: string;
  provider: string;
  qrType: string;
  amountMinor: number | null;
  currency: string;
  status: string;
  providerShortUrl: string | null;
  qrPayload: string | null;
  qrImageUrl: string | null;
}

export default function MobileCollectScreen() {
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const organizations = useMobileAuth((s) => s.organizations);
  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const currency = activeOrg?.currency || "USD";
  const client = getMobileApiClient();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<"LINK" | "QR">("LINK");
  const [title, setTitle] = useState("");
  const [amountText, setAmountText] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [connectionId, setConnectionId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  const { data: integrationsData } = useQuery({
    queryKey: ["mobile-integrations", activeOrgId],
    queryFn: () =>
      client.getIntegrations() as Promise<{ connections?: ConnectionItem[] }>,
    enabled: Boolean(activeOrgId),
  });

  const { data: receivingData } = useQuery({
    queryKey: ["mobile-receiving", activeOrgId],
    queryFn: () =>
      client.getReceivingAccounts() as Promise<{ upiReady?: boolean; bankReady?: boolean; profile?: { upiVpa?: string | null } }>,
    enabled: Boolean(activeOrgId),
  });

  const {
    data: linksData,
    isRefetching: linksRefetching,
    refetch: refetchLinks,
  } = useQuery({
    queryKey: ["mobile-links", activeOrgId],
    queryFn: () =>
      client.getPaymentLinks() as Promise<{ paymentLinks?: PaymentLinkItem[] }>,
    enabled: Boolean(activeOrgId),
  });

  const {
    data: qrData,
    isRefetching: qrsRefetching,
    refetch: refetchQrs,
  } = useQuery({
    queryKey: ["mobile-qrs", activeOrgId],
    queryFn: () => client.getQrCodes() as Promise<{ qrCodes?: QrCodeItem[] }>,
    enabled: Boolean(activeOrgId),
  });

  const apiBase =
    process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, "") || "http://localhost:3000";

  const directReady =
    mode === "QR"
      ? Boolean(receivingData?.upiReady && currency.toUpperCase() === "INR")
      : Boolean(receivingData?.upiReady || receivingData?.bankReady);

  const connections = (integrationsData?.connections ?? []).filter((c) =>
    mode === "QR"
      ? Boolean(c.capabilities?.supportsDynamicQr || c.capabilities?.supportsStaticQr)
      : c.capabilities?.supportsPaymentLinks !== false
  );

  async function handleCreate() {
    if (title.trim().length < 2) {
      Alert.alert("Validation", "Enter a payment title or description.");
      return;
    }

    let amountMinor: number | undefined;
    if (amountText.trim()) {
      try {
        amountMinor = parseMajorToMinor(amountText, currency);
      } catch (err) {
        Alert.alert("Invalid Amount", err instanceof Error ? err.message : "Check amount format.");
        return;
      }
    } else if (mode === "LINK") {
      Alert.alert("Amount Required", "Enter an amount for the payment link.");
      return;
    }

    setSubmitting(true);
    try {
      const useDirect = connectionId === "__DIRECT__";
      if (mode === "LINK") {
        await client.createPaymentLink({
          title: title.trim(),
          channel: useDirect ? "DIRECT_BANK_UPI" : connectionId ? "PROVIDER" : "SANDBOX",
          amountMinor: amountMinor!,
          currency,
          providerConnectionId: useDirect ? undefined : connectionId || undefined,
          customerEmail: customerEmail.trim() || undefined,
        });
        await refetchLinks();
        Alert.alert("Payment Link Ready", "Your shareable payment link is live.");
      } else {
        await client.createQrCode({
          title: title.trim(),
          channel: useDirect ? "DIRECT_UPI" : connectionId ? "PROVIDER" : "SANDBOX",
          qrType: amountMinor ? "FIXED_AMOUNT" : "DYNAMIC",
          amountMinor,
          currency,
          providerConnectionId: useDirect ? undefined : connectionId || undefined,
        });
        await refetchQrs();
        Alert.alert("QR Code Created", "Ready to display or share with your customer.");
      }
      setTitle("");
      setAmountText("");
      setCustomerEmail("");
    } catch (err) {
      Alert.alert("Request Failed", err instanceof Error ? err.message : "Could not generate request.");
    } finally {
      setSubmitting(false);
    }
  }

  async function shareUrl(itemTitle: string, url: string) {
    try {
      await Share.share({
        message: `Pay ${itemTitle} via NYX Finance: ${url}`,
        url,
      });
    } catch {
      Alert.alert("Share failed", "Could not open native share sheet.");
    }
  }

  async function handleCloseQr(id: string) {
    try {
      await client.closeQrCode(id);
      await queryClient.invalidateQueries({ queryKey: ["mobile-qrs"] });
    } catch (err) {
      Alert.alert("Close Failed", err instanceof Error ? err.message : "Could not close QR.");
    }
  }

  async function handleCancelLink(id: string) {
    try {
      await client.cancelPaymentLink(id);
      await queryClient.invalidateQueries({ queryKey: ["mobile-links"] });
    } catch (err) {
      Alert.alert("Cancel Failed", err instanceof Error ? err.message : "Could not cancel link.");
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={linksRefetching || qrsRefetching}
          onRefresh={() => void Promise.all([refetchLinks(), refetchQrs()])}
        />
      }
    >
      <View style={styles.banner}>
        <Text style={styles.bannerTitle}>Create Payment Request ({currency})</Text>
        <View style={styles.toggleRow}>
          <Pressable
            style={[styles.toggleBtn, mode === "LINK" && styles.toggleBtnActive]}
            onPress={() => setMode("LINK")}
          >
            <Text style={[styles.toggleText, mode === "LINK" && styles.toggleTextActive]}>
              Payment Link
            </Text>
          </Pressable>
          <Pressable
            style={[styles.toggleBtn, mode === "QR" && styles.toggleBtnActive]}
            onPress={() => setMode("QR")}
          >
            <Text style={[styles.toggleText, mode === "QR" && styles.toggleTextActive]}>
              Official QR
            </Text>
          </Pressable>
        </View>

        <Text style={styles.label}>Title / Purpose</Text>
        <TextInput
          style={styles.input}
          value={title}
          onChangeText={setTitle}
          placeholder="Consulting Retainer"
        />

        <Text style={styles.label}>
          Amount ({currency}){mode === "QR" ? " — optional for dynamic QR" : ""}
        </Text>
        <TextInput
          style={styles.input}
          keyboardType="decimal-pad"
          value={amountText}
          onChangeText={setAmountText}
          placeholder="120.00"
        />

        {mode === "LINK" && (
          <>
            <Text style={styles.label}>Customer Email (optional)</Text>
            <TextInput
              style={styles.input}
              autoCapitalize="none"
              keyboardType="email-address"
              value={customerEmail}
              onChangeText={setCustomerEmail}
              placeholder="client@company.com"
            />
          </>
        )}

        {(connections.length > 0 || directReady) && (
          <>
            <Text style={styles.label}>Collection Channel / Provider</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 4 }}>
              <Pressable
                style={[styles.chip, !connectionId && styles.chipActive]}
                onPress={() => setConnectionId("")}
              >
                <Text style={[styles.chipText, !connectionId && styles.chipTextActive]}>
                  Sandbox / Default
                </Text>
              </Pressable>
              {directReady && (
                <Pressable
                  style={[styles.chip, connectionId === "__DIRECT__" && styles.chipActive]}
                  onPress={() => setConnectionId("__DIRECT__")}
                >
                  <Text style={[styles.chipText, connectionId === "__DIRECT__" && styles.chipTextActive]}>
                    {mode === "QR" ? "Direct UPI QR (0% Fee)" : "Direct Bank / UPI (0% Fee)"}
                  </Text>
                </Pressable>
              )}
              {connections.map((c) => {
                const active = connectionId === c.id;
                return (
                  <Pressable
                    key={c.id}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setConnectionId(c.id)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {c.displayName} ({c.mode})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </>
        )}

        <Pressable
          style={[styles.createBtn, submitting && { opacity: 0.65 }]}
          onPress={() => void handleCreate()}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.createBtnText}>
              {mode === "LINK" ? "Generate Payment Link" : "Generate Provider QR"}
            </Text>
          )}
        </Pressable>
      </View>

      <Text style={styles.sectionLabel}>Payment QR Codes</Text>
      {(qrData?.qrCodes ?? []).length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.meta}>No QR codes created yet.</Text>
        </View>
      ) : (
        (qrData?.qrCodes ?? []).map((qr) => {
          const shareTarget = qr.providerShortUrl || qr.qrPayload || qr.qrImageUrl;
          return (
            <View key={qr.id} style={styles.card}>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.title}>{qr.title}</Text>
                  <Text style={styles.meta}>
                    {qr.provider.toUpperCase()} · {qr.qrType} ·{" "}
                    {qr.amountMinor ? formatMoney(qr.amountMinor, qr.currency) : "Open"} ·{" "}
                    {qr.status}
                  </Text>
                </View>
                <View style={styles.actionGroup}>
                  {shareTarget && (
                    <Pressable
                      style={styles.shareBtn}
                      onPress={() => void shareUrl(qr.title, shareTarget)}
                    >
                      <Text style={styles.shareBtnText}>Share</Text>
                    </Pressable>
                  )}
                  {qr.status === "ACTIVE" && (
                    <Pressable style={styles.dangerBtn} onPress={() => void handleCloseQr(qr.id)}>
                      <Text style={styles.dangerBtnText}>Close</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </View>
          );
        })
      )}

      <Text style={styles.sectionLabel}>Payment Links</Text>
      {(linksData?.paymentLinks ?? []).map((link) => {
        const url = link.providerUrl || `${apiBase}/pay/${link.shortCode}`;
        return (
          <View key={link.id} style={styles.card}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>{link.title}</Text>
                <Text style={styles.meta}>
                  {link.provider.toUpperCase()} · {formatMoney(link.amountMinor, link.currency)} ·{" "}
                  {link.status}
                </Text>
              </View>
              <View style={styles.actionGroup}>
                <Pressable style={styles.shareBtn} onPress={() => void shareUrl(link.title, url)}>
                  <Text style={styles.shareBtnText}>Share</Text>
                </Pressable>
                {link.status === "ACTIVE" && (
                  <Pressable
                    style={styles.dangerBtn}
                    onPress={() => void handleCancelLink(link.id)}
                  >
                    <Text style={styles.dangerBtnText}>Cancel</Text>
                  </Pressable>
                )}
              </View>
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, gap: 10 },
  banner: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  bannerTitle: { fontSize: 15, fontWeight: "700", color: "#172033", marginBottom: 10 },
  toggleRow: { flexDirection: "row", gap: 8, marginBottom: 6 },
  toggleBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    alignItems: "center",
    backgroundColor: "#F7F8FA",
  },
  toggleBtnActive: { borderColor: "#635BFF", backgroundColor: "#635BFF14" },
  toggleText: { fontSize: 12, fontWeight: "600", color: "#64748B" },
  toggleTextActive: { color: "#635BFF" },
  label: { fontSize: 12, fontWeight: "600", color: "#172033", marginTop: 10, marginBottom: 4 },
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
  createBtn: {
    marginTop: 14,
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  createBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#475569",
    marginTop: 6,
    textTransform: "uppercase",
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  title: { fontSize: 14, fontWeight: "600", color: "#172033" },
  meta: { fontSize: 11, color: "#64748B", marginTop: 3 },
  actionGroup: { flexDirection: "row", gap: 6 },
  shareBtn: {
    backgroundColor: "#635BFF",
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  shareBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "600" },
  dangerBtn: {
    borderWidth: 1,
    borderColor: "#FECACA",
    backgroundColor: "#FEF2F2",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  dangerBtnText: { color: "#DC4545", fontSize: 11, fontWeight: "600" },
});
