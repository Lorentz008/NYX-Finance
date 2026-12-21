import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

const BIOMETRIC_PREF_KEY = "nyx_finance_biometric_lock_v1";

export async function isBiometricSupported(): Promise<{
  supported: boolean;
  enrolled: boolean;
  label: string;
}> {
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = hasHardware ? await LocalAuthentication.isEnrolledAsync() : false;
    const types = hasHardware
      ? await LocalAuthentication.supportedAuthenticationTypesAsync()
      : [];

    let label = "Biometrics";
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
      label = "Face ID";
    } else if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
      label = "Touch ID / Fingerprint";
    }

    return { supported: hasHardware, enrolled, label };
  } catch {
    return { supported: false, enrolled: false, label: "Biometrics" };
  }
}

export async function getBiometricLockPreference(): Promise<boolean> {
  try {
    const raw = await SecureStore.getItemAsync(BIOMETRIC_PREF_KEY);
    return raw === "true";
  } catch {
    return false;
  }
}

export async function setBiometricLockPreference(enabled: boolean): Promise<void> {
  if (enabled) {
    await SecureStore.setItemAsync(BIOMETRIC_PREF_KEY, "true");
  } else {
    await SecureStore.deleteItemAsync(BIOMETRIC_PREF_KEY);
  }
}

export async function authenticateWithBiometrics(
  promptMessage = "Unlock NYX Finance"
): Promise<{ success: boolean; error?: string }> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: "Cancel",
      fallbackLabel: "Use Device Passcode",
      disableDeviceFallback: false,
    });
    if (result.success) {
      return { success: true };
    }
    return {
      success: false,
      error: "Authentication cancelled or failed.",
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Biometric authentication unavailable.",
    };
  }
}
