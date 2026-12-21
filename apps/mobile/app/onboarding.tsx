import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { COUNTRY_MARKET_PRESETS } from "@nyx/financial-core";
import { getMobileApiClient, useMobileAuth } from "../src/lib/auth-store";

interface OnboardingPayload {
  organization?: {
    name?: string;
    legalName?: string | null;
    businessStructure?: string;
    industry?: string | null;
    country?: string;
    currency?: string;
    timezone?: string;
    supportEmail?: string | null;
    taxIdLabel?: string | null;
    taxIdValue?: string | null;
  };
}

const STRUCTURES = [
  { value: "PRIVATE_COMPANY", label: "Private Co." },
  { value: "SOLE_PROPRIETORSHIP", label: "Sole Prop." },
  { value: "INDIVIDUAL", label: "Freelancer" },
  { value: "PARTNERSHIP", label: "Partnership" },
  { value: "OTHER", label: "Other" },
] as const;

export default function MobileOnboardingScreen() {
  const router = useRouter();
  const refreshOrganizations = useMobileAuth((s) => s.refreshOrganizations);
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const client = getMobileApiClient();

  const { data } = useQuery({
    queryKey: ["mobile-onboarding", activeOrgId],
    queryFn: () => client.getOnboarding() as Promise<OnboardingPayload>,
    enabled: Boolean(activeOrgId),
  });

  const [name, setName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [businessStructure, setBusinessStructure] = useState<string>("PRIVATE_COMPANY");
  const [country, setCountry] = useState("US");
  const [currency, setCurrency] = useState("USD");
  const [timezone, setTimezone] = useState("America/New_York");
  const [industry, setIndustry] = useState("SaaS");
  const [taxIdLabel, setTaxIdLabel] = useState("EIN");
  const [taxIdValue, setTaxIdValue] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const org = data?.organization;
    if (!org) return;
    if (org.name) setName(org.name);
    if (org.legalName) setLegalName(org.legalName);
    if (org.businessStructure) setBusinessStructure(org.businessStructure);
    if (org.country) setCountry(org.country);
    if (org.currency) setCurrency(org.currency);
    if (org.timezone) setTimezone(org.timezone);
    if (org.industry) setIndustry(org.industry);
    if (org.taxIdLabel) setTaxIdLabel(org.taxIdLabel);
    if (org.taxIdValue) setTaxIdValue(org.taxIdValue);
  }, [data]);

  function selectMarket(code: string) {
    const preset = COUNTRY_MARKET_PRESETS.find((c) => c.code === code);
    if (!preset) return;
    setCountry(preset.code);
    setCurrency(preset.defaultCurrency);
    setTimezone(preset.defaultTimezone);
    setTaxIdLabel(preset.taxIdLabel);
  }

  async function handleSave() {
    if (name.trim().length < 2) {
      Alert.alert("Validation", "Business name must be at least 2 characters.");
      return;
    }
    setSaving(true);
    try {
      await client.saveOnboarding({
        name: name.trim(),
        legalName: legalName.trim() || undefined,
        businessStructure,
        country,
        currency: currency.trim().toUpperCase(),
        timezone: timezone.trim() || "UTC",
        industry: industry.trim() || undefined,
        taxIdLabel: taxIdLabel.trim() || undefined,
        taxIdValue: taxIdValue.trim() || undefined,
      });
      await refreshOrganizations();
      Alert.alert("Workspace Saved", "Business profile and currency preferences updated.");
      router.replace("/(tabs)");
    } catch (err) {
      Alert.alert("Save Failed", err instanceof Error ? err.message : "Could not save onboarding.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.heading}>Global Business Profile</Text>
        <Text style={styles.sub}>
          Configure your country, base currency, and timezone. NYX supports multi-currency businesses worldwide.
        </Text>

        <Text style={styles.label}>Primary Market Preset</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {COUNTRY_MARKET_PRESETS.map((m) => {
            const active = m.code === country;
            return (
              <Pressable
                key={m.code}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => selectMarket(m.code)}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {m.code} · {m.defaultCurrency}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <Text style={styles.label}>Display Name</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Acme Global" />

        <Text style={styles.label}>Legal Business Name</Text>
        <TextInput
          style={styles.input}
          value={legalName}
          onChangeText={setLegalName}
          placeholder="Acme Global Holdings Inc."
        />

        <Text style={styles.label}>Business Structure</Text>
        <View style={styles.wrapRow}>
          {STRUCTURES.map((s) => {
            const active = s.value === businessStructure;
            return (
              <Pressable
                key={s.value}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setBusinessStructure(s.value)}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {s.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.row2}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Base Currency</Text>
            <TextInput
              style={styles.input}
              autoCapitalize="characters"
              maxLength={3}
              value={currency}
              onChangeText={setCurrency}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Timezone (IANA)</Text>
            <TextInput style={styles.input} value={timezone} onChangeText={setTimezone} />
          </View>
        </View>

        <Text style={styles.label}>Industry</Text>
        <TextInput style={styles.input} value={industry} onChangeText={setIndustry} placeholder="SaaS" />

        <View style={styles.row2}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Tax ID Type</Text>
            <TextInput
              style={styles.input}
              value={taxIdLabel}
              onChangeText={setTaxIdLabel}
              placeholder="EIN / VAT / GSTIN"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Tax Identifier</Text>
            <TextInput
              style={styles.input}
              value={taxIdValue}
              onChangeText={setTaxIdValue}
              placeholder="Optional"
            />
          </View>
        </View>

        <Text style={styles.disclaimer}>
          Provider KYC is completed directly through your connected payment provider (Stripe or Razorpay).
        </Text>

        <Pressable
          style={[styles.saveBtn, saving && { opacity: 0.65 }]}
          onPress={() => void handleSave()}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.saveBtnText}>Save Workspace Profile</Text>
          )}
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  heading: { fontSize: 17, fontWeight: "700", color: "#172033" },
  sub: { fontSize: 12, color: "#64748B", marginTop: 4, marginBottom: 8 },
  label: { fontSize: 12, fontWeight: "600", color: "#172033", marginTop: 12, marginBottom: 5 },
  input: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: "#172033",
    backgroundColor: "#FFFFFF",
  },
  chipRow: { flexDirection: "row", marginVertical: 4 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginRight: 6,
    backgroundColor: "#F7F8FA",
  },
  chipActive: { borderColor: "#635BFF", backgroundColor: "#635BFF14" },
  chipText: { fontSize: 12, color: "#475569", fontWeight: "500" },
  chipTextActive: { color: "#635BFF", fontWeight: "700" },
  row2: { flexDirection: "row", gap: 10 },
  disclaimer: { fontSize: 11, color: "#64748B", marginTop: 14, lineHeight: 16 },
  saveBtn: {
    marginTop: 16,
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: "center",
  },
  saveBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
});
