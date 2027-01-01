import React, { useEffect, useRef } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { Stack, useRouter, useSegments, type Href } from "expo-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { useMobileAuth } from "../src/lib/auth-store";
import { resolveMobileDeepLink } from "../src/lib/deep-links";
import { registerDeviceForPushNotifications } from "../src/lib/push";

const queryClient = new QueryClient();

function AuthGate() {
  const {
    hydrated,
    accessToken,
    biometricEnabled,
    locked,
    hydrate,
    lockSession,
    unlockWithBiometrics,
    logout,
  } = useMobileAuth();
  const segments = useSegments();
  const router = useRouter();
  const appStateRef = useRef(AppState.currentState);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!hydrated) return;
    const isPublicAuth = segments[0] === "login" || segments[0] === "signup";
    if (!accessToken && !isPublicAuth) {
      router.replace("/login");
    } else if (accessToken && isPublicAuth) {
      router.replace("/(tabs)");
    }
  }, [hydrated, accessToken, segments, router]);

  useEffect(() => {
    if (!accessToken) return;
    void registerDeviceForPushNotifications();
  }, [accessToken]);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const link = response.notification.request.content.data?.link as string | undefined;
      const target = resolveMobileDeepLink(link || "/notifications");
      router.push(target.pathname as Href);
    });
    return () => sub.remove();
  }, [router]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (prevState === "active" && nextState === "background" && biometricEnabled) {
        lockSession();
      }
      if (prevState !== "active" && nextState === "active" && useMobileAuth.getState().locked) {
        void unlockWithBiometrics();
      }
    });
    return () => sub.remove();
  }, [biometricEnabled, lockSession, unlockWithBiometrics]);

  if (hydrated && accessToken && locked) {
    return (
      <View style={styles.lockScreen}>
        <StatusBar style="dark" />
        <View style={styles.lockCard}>
          <Text style={styles.lockBrand}>NYX FINANCE</Text>
          <Text style={styles.lockTitle}>Workspace Locked</Text>
          <Text style={styles.lockSub}>
            Authenticate with device biometrics to access your financial data.
          </Text>
          <Pressable
            style={styles.unlockBtn}
            onPress={() => void unlockWithBiometrics()}
          >
            <Text style={styles.unlockBtnText}>Unlock with Biometrics</Text>
          </Pressable>
          <Pressable style={styles.logoutLink} onPress={() => void logout()}>
            <Text style={styles.logoutLinkText}>Sign Out Instead</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="signup" options={{ headerShown: false }} />
        <Stack.Screen
          name="onboarding"
          options={{ headerShown: true, title: "Business Setup", headerBackTitle: "Back" }}
        />
        <Stack.Screen
          name="notifications"
          options={{ headerShown: true, title: "Notifications", headerBackTitle: "Back" }}
        />
        <Stack.Screen
          name="invoices"
          options={{ headerShown: true, title: "Invoices", headerBackTitle: "Back" }}
        />
        <Stack.Screen
          name="customers"
          options={{ headerShown: true, title: "Customers", headerBackTitle: "Back" }}
        />
        <Stack.Screen
          name="campus-fees"
          options={{ headerShown: true, title: "Campus Fees", headerBackTitle: "Back" }}
        />
        <Stack.Screen
          name="bridal-orders"
          options={{ headerShown: true, title: "Bridal & Couture Orders", headerBackTitle: "Back" }}
        />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthGate />
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  lockScreen: {
    flex: 1,
    backgroundColor: "#F7F8FA",
    justifyContent: "center",
    padding: 24,
  },
  lockCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 24,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    alignItems: "center",
  },
  lockBrand: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.6,
    color: "#635BFF",
  },
  lockTitle: { fontSize: 20, fontWeight: "700", color: "#172033", marginTop: 8 },
  lockSub: {
    fontSize: 13,
    color: "#64748B",
    textAlign: "center",
    marginTop: 6,
    marginBottom: 20,
  },
  unlockBtn: {
    backgroundColor: "#635BFF",
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 22,
    width: "100%",
    alignItems: "center",
  },
  unlockBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  logoutLink: { marginTop: 14, padding: 8 },
  logoutLinkText: { fontSize: 13, fontWeight: "600", color: "#DC4545" },
});
