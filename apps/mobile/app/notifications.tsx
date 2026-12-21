import React, { useState } from "react";
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { useRouter, type Href } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getMobileApiClient, useMobileAuth } from "../src/lib/auth-store";
import { resolveMobileDeepLink } from "../src/lib/deep-links";
import { registerDeviceForPushNotifications } from "../src/lib/push";

interface NotificationRow {
  id: string;
  title: string;
  message: string;
  type: string;
  read: boolean;
  link?: string | null;
  createdAt: string;
}

interface PreferenceRow {
  eventType: string;
  label: string;
  description: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  pushEnabled: boolean;
}

export default function MobileNotificationsScreen() {
  const activeOrgId = useMobileAuth((s) => s.activeOrganizationId);
  const client = getMobileApiClient();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [pushRegistering, setPushRegistering] = useState(false);

  const { data, isRefetching, refetch } = useQuery({
    queryKey: ["mobile-notifications", activeOrgId],
    queryFn: () =>
      client.getNotifications() as Promise<{ notifications?: NotificationRow[] }>,
    enabled: Boolean(activeOrgId),
  });

  const { data: prefData } = useQuery({
    queryKey: ["mobile-notification-prefs", activeOrgId],
    queryFn: () =>
      client.getNotificationPreferences() as Promise<{ preferences?: PreferenceRow[] }>,
    enabled: Boolean(activeOrgId),
  });

  const items = data?.notifications ?? [];
  const preferences = prefData?.preferences ?? [];

  async function markAllRead() {
    await client.markNotificationRead({ markAll: true });
    await queryClient.invalidateQueries({ queryKey: ["mobile-notifications"] });
  }

  async function handleOpenItem(item: NotificationRow) {
    if (!item.read) {
      await client.markNotificationRead({ id: item.id });
      await queryClient.invalidateQueries({ queryKey: ["mobile-notifications"] });
    }
    if (item.link) {
      const target = resolveMobileDeepLink(item.link);
      router.push(target.pathname as Href);
    }
  }

  async function togglePush(pref: PreferenceRow) {
    try {
      await client.updateNotificationPreferences([
        {
          eventType: pref.eventType,
          inAppEnabled: pref.inAppEnabled,
          emailEnabled: pref.emailEnabled,
          pushEnabled: !pref.pushEnabled,
        },
      ]);
      await queryClient.invalidateQueries({ queryKey: ["mobile-notification-prefs"] });
    } catch {
      Alert.alert("Update Failed", "Could not update notification preference.");
    }
  }

  async function toggleEmail(pref: PreferenceRow) {
    try {
      await client.updateNotificationPreferences([
        {
          eventType: pref.eventType,
          inAppEnabled: pref.inAppEnabled,
          emailEnabled: !pref.emailEnabled,
          pushEnabled: pref.pushEnabled,
        },
      ]);
      await queryClient.invalidateQueries({ queryKey: ["mobile-notification-prefs"] });
    } catch {
      Alert.alert("Update Failed", "Could not update notification preference.");
    }
  }

  async function handleSyncDevicePush() {
    setPushRegistering(true);
    const res = await registerDeviceForPushNotifications();
    setPushRegistering(false);
    if (res.granted && res.token) {
      Alert.alert("Push Enabled", "This device is registered for NYX Finance alerts.");
    } else {
      Alert.alert("Push Unavailable", res.reason || "Check OS notification permissions.");
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
    >
      <View style={styles.privacyCard}>
        <View style={{ flex: 1 }}>
          <Text style={styles.privacyTitle}>Privacy-First Push Alerts</Text>
          <Text style={styles.privacySub}>
            Lock-screen push notifications omit monetary amounts by default.
          </Text>
        </View>
        <Pressable
          style={styles.syncBtn}
          onPress={() => void handleSyncDevicePush()}
          disabled={pushRegistering}
        >
          <Text style={styles.syncBtnText}>{pushRegistering ? "..." : "Enable Push"}</Text>
        </Pressable>
      </View>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionLabel}>Alert Feed ({items.length})</Text>
        {items.some((n) => !n.read) && (
          <Pressable onPress={() => void markAllRead()}>
            <Text style={styles.markAllText}>Mark all read</Text>
          </Pressable>
        )}
      </View>

      {items.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.meta}>No notifications received yet.</Text>
        </View>
      ) : (
        items.map((item) => (
          <Pressable
            key={item.id}
            style={[styles.card, !item.read && styles.unreadCard]}
            onPress={() => void handleOpenItem(item)}
          >
            <View style={styles.rowBetween}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.badge}>{item.type}</Text>
            </View>
            <Text style={styles.body}>{item.message}</Text>
            <Text style={styles.time}>
              {new Date(item.createdAt).toLocaleString()}
              {item.link ? " · Tap to view" : ""}
            </Text>
          </Pressable>
        ))
      )}

      <Text style={[styles.sectionLabel, { marginTop: 8 }]}>Channel Preferences</Text>
      {preferences.map((pref) => (
        <View key={pref.eventType} style={styles.prefCard}>
          <Text style={styles.title}>{pref.label}</Text>
          <Text style={styles.meta}>{pref.description}</Text>
          <View style={styles.prefRow}>
            <View style={styles.switchItem}>
              <Text style={styles.switchLabel}>Push</Text>
              <Switch
                value={pref.pushEnabled}
                onValueChange={() => void togglePush(pref)}
                trackColor={{ true: "#635BFF", false: "#CBD5E1" }}
              />
            </View>
            <View style={styles.switchItem}>
              <Text style={styles.switchLabel}>Email</Text>
              <Switch
                value={pref.emailEnabled}
                onValueChange={() => void toggleEmail(pref)}
                trackColor={{ true: "#635BFF", false: "#CBD5E1" }}
              />
            </View>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F8FA" },
  content: { padding: 16, gap: 10 },
  privacyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  privacyTitle: { fontSize: 13, fontWeight: "700", color: "#172033" },
  privacySub: { fontSize: 11, color: "#64748B", marginTop: 2 },
  syncBtn: {
    backgroundColor: "#635BFF",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  syncBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "600" },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#475569",
    textTransform: "uppercase",
  },
  markAllText: { fontSize: 12, fontWeight: "600", color: "#635BFF" },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  unreadCard: { borderColor: "#635BFF", backgroundColor: "#F8F7FF" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 13, fontWeight: "700", color: "#172033", flex: 1, marginRight: 8 },
  badge: {
    fontSize: 10,
    fontWeight: "700",
    color: "#635BFF",
    backgroundColor: "#635BFF14",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  body: { fontSize: 12, color: "#334155", marginTop: 5 },
  time: { fontSize: 11, color: "#94A3B8", marginTop: 6 },
  meta: { fontSize: 11, color: "#64748B", marginTop: 3 },
  prefCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  prefRow: { flexDirection: "row", gap: 20, marginTop: 10 },
  switchItem: { flexDirection: "row", alignItems: "center", gap: 8 },
  switchLabel: { fontSize: 12, fontWeight: "600", color: "#172033" },
});
