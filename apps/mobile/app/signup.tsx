import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Link, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMobileAuth } from "../src/lib/auth-store";

export default function MobileSignupScreen() {
  const signup = useMobileAuth((s) => s.signup);
  const router = useRouter();
  const [name, setName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSignup() {
    if (name.trim().length < 2 || organizationName.trim().length < 2) {
      setError("Enter your full name and business name.");
      return;
    }
    if (!email.trim() || password.length < 8) {
      setError("Enter a valid email and an 8+ character password.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await signup({
        name: name.trim(),
        email: email.trim(),
        password,
        organizationName: organizationName.trim(),
        platform: Platform.OS === "android" ? "android" : "ios",
      });
      router.replace("/onboarding");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.container}>
          <View style={styles.card}>
            <Text style={styles.brand}>NYX FINANCE</Text>
            <Text style={styles.title}>Create your workspace</Text>
            <Text style={styles.subtitle}>
              Start collecting and reconciling global business payments.
            </Text>

            {error && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <Text style={styles.label}>Full Name</Text>
            <TextInput
              style={styles.input}
              placeholder="Alex Rivera"
              value={name}
              onChangeText={setName}
            />

            <Text style={styles.label}>Business Name</Text>
            <TextInput
              style={styles.input}
              placeholder="Acme Global LLC"
              value={organizationName}
              onChangeText={setOrganizationName}
            />

            <Text style={styles.label}>Work Email</Text>
            <TextInput
              style={styles.input}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="alex@acmeglobal.com"
              value={email}
              onChangeText={setEmail}
            />

            <Text style={styles.label}>Password (min 8 chars)</Text>
            <TextInput
              style={styles.input}
              secureTextEntry
              placeholder="Create a strong password"
              value={password}
              onChangeText={setPassword}
            />

            <Pressable
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={() => void handleSignup()}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.buttonText}>Create Workspace</Text>
              )}
            </Pressable>

            <View style={styles.footerRow}>
              <Text style={styles.footerText}>Already registered? </Text>
              <Link href="/login" style={styles.footerLink}>
                Sign in
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#F7F8FA" },
  container: { flexGrow: 1, justifyContent: "center", padding: 20 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 22,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  brand: { fontSize: 11, fontWeight: "700", letterSpacing: 1.6, color: "#635BFF" },
  title: { fontSize: 22, fontWeight: "700", color: "#172033", marginTop: 6 },
  subtitle: { fontSize: 13, color: "#64748B", marginTop: 4, marginBottom: 14 },
  label: { fontSize: 12, fontWeight: "600", color: "#172033", marginBottom: 5, marginTop: 10 },
  input: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: "#172033",
    backgroundColor: "#FFFFFF",
  },
  button: {
    marginTop: 20,
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: "center",
  },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  errorBox: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
  },
  errorText: { color: "#DC4545", fontSize: 12 },
  footerRow: { flexDirection: "row", justifyContent: "center", marginTop: 16 },
  footerText: { fontSize: 12, color: "#64748B" },
  footerLink: { fontSize: 12, fontWeight: "600", color: "#635BFF" },
});
