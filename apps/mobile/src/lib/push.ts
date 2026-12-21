import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { getMobileApiClient } from "./auth-store";

const PUSH_TOKEN_KEY = "nyx_finance_push_token_v1";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function registerDeviceForPushNotifications(): Promise<{
  granted: boolean;
  token: string | null;
  reason?: string;
}> {
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("nyx-alerts", {
        name: "NYX Finance Alerts",
        importance: Notifications.AndroidImportance.HIGH,
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== "granted") {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }

    if (finalStatus !== "granted") {
      return {
        granted: false,
        token: null,
        reason: "Notification permission denied on this device.",
      };
    }

    const projectId =
      (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ||
      Constants.easConfig?.projectId;

    const tokenResult = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    const token = tokenResult.data;

    await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);

    const platform = Platform.OS === "android" ? "android" : "ios";
    await getMobileApiClient().registerPushDevice({ token, platform });

    return { granted: true, token };
  } catch (err) {
    return {
      granted: false,
      token: null,
      reason:
        err instanceof Error
          ? err.message
          : "Push token registration requires a physical iOS/Android device.",
    };
  }
}

export async function unregisterStoredPushDevice(): Promise<void> {
  try {
    const token = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
    if (token) {
      await getMobileApiClient().unregisterPushDevice(token);
      await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY);
    }
  } catch {
    // Non-fatal cleanup
  }
}
