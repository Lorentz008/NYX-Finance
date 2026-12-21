import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import { createNyxApiClient } from "@nyx/api-client";
import type { MobileAuthSessionDto, OrganizationSummaryDto } from "@nyx/shared-types";
import {
  authenticateWithBiometrics,
  getBiometricLockPreference,
  setBiometricLockPreference,
} from "./biometrics";

const SECURE_STORAGE_KEY = "nyx_finance_mobile_session_v1";
const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim() || "http://localhost:3000";

interface StoredSessionPayload {
  accessToken: string;
  refreshToken: string;
  user: MobileAuthSessionDto["user"];
  organizations: OrganizationSummaryDto[];
  activeOrganizationId: string | null;
}

interface MobileAuthState {
  hydrated: boolean;
  accessToken: string | null;
  refreshToken: string | null;
  user: MobileAuthSessionDto["user"] | null;
  organizations: OrganizationSummaryDto[];
  activeOrganizationId: string | null;
  biometricEnabled: boolean;
  locked: boolean;
  hydrate: () => Promise<void>;
  login: (
    email: string,
    password: string,
    platform?: "ios" | "android"
  ) => Promise<void>;
  signup: (input: {
    name: string;
    email: string;
    password: string;
    organizationName: string;
    platform?: "ios" | "android";
  }) => Promise<void>;
  logout: () => Promise<void>;
  switchOrganization: (orgId: string) => Promise<void>;
  refreshOrganizations: () => Promise<void>;
  setBiometricEnabled: (enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  lockSession: () => void;
  unlockWithBiometrics: () => Promise<{ success: boolean; error?: string }>;
}

async function persistSession(payload: StoredSessionPayload | null) {
  if (!payload) {
    await SecureStore.deleteItemAsync(SECURE_STORAGE_KEY);
    return;
  }
  await SecureStore.setItemAsync(SECURE_STORAGE_KEY, JSON.stringify(payload));
}

export const useMobileAuth = create<MobileAuthState>((set, get) => ({
  hydrated: false,
  accessToken: null,
  refreshToken: null,
  user: null,
  organizations: [],
  activeOrganizationId: null,
  biometricEnabled: false,
  locked: false,

  async hydrate() {
    try {
      const [raw, bioEnabled] = await Promise.all([
        SecureStore.getItemAsync(SECURE_STORAGE_KEY),
        getBiometricLockPreference(),
      ]);
      if (!raw) {
        set({ hydrated: true, biometricEnabled: bioEnabled, locked: false });
        return;
      }
      const parsed = JSON.parse(raw) as StoredSessionPayload;
      set({
        hydrated: true,
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        user: parsed.user,
        organizations: parsed.organizations || [],
        activeOrganizationId: parsed.activeOrganizationId,
        biometricEnabled: bioEnabled,
        locked: bioEnabled && Boolean(parsed.accessToken),
      });
    } catch {
      set({ hydrated: true, locked: false });
    }
  },

  async login(email, password, platform) {
    const client = createNyxApiClient({ baseUrl: API_BASE_URL });
    const session = await client.loginMobile({
      email,
      password,
      platform: platform || "ios",
    });

    const activeOrganizationId =
      session.user.activeOrganizationId || session.organizations[0]?.id || null;

    const payload: StoredSessionPayload = {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      user: session.user,
      organizations: session.organizations,
      activeOrganizationId,
    };

    await persistSession(payload);
    set({
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      user: payload.user,
      organizations: payload.organizations,
      activeOrganizationId,
      locked: false,
    });
  },

  async signup(input) {
    const client = createNyxApiClient({ baseUrl: API_BASE_URL });
    await client.registerUser({
      name: input.name,
      email: input.email,
      password: input.password,
      organizationName: input.organizationName,
      provisionDemo: true,
    });
    await get().login(input.email, input.password, input.platform);
  },

  async logout() {
    const rt = get().refreshToken;
    if (rt) {
      try {
        const client = createNyxApiClient({ baseUrl: API_BASE_URL });
        await client.logoutMobile(rt);
      } catch {
        // Ignore network errors on logout and clear local SecureStore anyway
      }
    }
    await persistSession(null);
    set({
      accessToken: null,
      refreshToken: null,
      user: null,
      organizations: [],
      activeOrganizationId: null,
      locked: false,
    });
  },

  async switchOrganization(orgId) {
    const state = get();
    if (!state.accessToken || !state.refreshToken || !state.user) return;
    const payload: StoredSessionPayload = {
      accessToken: state.accessToken,
      refreshToken: state.refreshToken,
      user: { ...state.user, activeOrganizationId: orgId },
      organizations: state.organizations,
      activeOrganizationId: orgId,
    };
    await persistSession(payload);
    set({ activeOrganizationId: orgId });
  },

  async refreshOrganizations() {
    const state = get();
    if (!state.accessToken || !state.refreshToken) return;
    try {
      const me = await getMobileApiClient().getMobileMe();
      const activeOrgId =
        me.organizations.find((o) => o.id === state.activeOrganizationId)?.id ??
        me.user.activeOrganizationId ??
        me.organizations[0]?.id ??
        null;
      const payload: StoredSessionPayload = {
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        user: me.user,
        organizations: me.organizations,
        activeOrganizationId: activeOrgId,
      };
      await persistSession(payload);
      set({
        user: me.user,
        organizations: me.organizations,
        activeOrganizationId: activeOrgId,
      });
    } catch {
      // Keep cached workspace list if offline
    }
  },

  async setBiometricEnabled(enabled) {
    if (enabled) {
      const auth = await authenticateWithBiometrics("Confirm biometrics to protect NYX Finance");
      if (!auth.success) {
        return { ok: false, error: auth.error || "Biometric check cancelled." };
      }
    }
    await setBiometricLockPreference(enabled);
    set({ biometricEnabled: enabled });
    return { ok: true };
  },

  lockSession() {
    const state = get();
    if (state.biometricEnabled && state.accessToken) {
      set({ locked: true });
    }
  },

  async unlockWithBiometrics() {
    const res = await authenticateWithBiometrics("Unlock NYX Finance");
    if (res.success) {
      set({ locked: false });
    }
    return res;
  },
}));

export function getMobileApiClient() {
  return createNyxApiClient({
    baseUrl: API_BASE_URL,
    getAccessToken: () => useMobileAuth.getState().accessToken,
    getOrganizationId: () => useMobileAuth.getState().activeOrganizationId,
    onUnauthorized: async () => {
      const rt = useMobileAuth.getState().refreshToken;
      if (!rt) {
        await useMobileAuth.getState().logout();
        return;
      }
      try {
        const refreshed = await createNyxApiClient({ baseUrl: API_BASE_URL }).refreshMobile(rt);
        const activeOrgId =
          useMobileAuth.getState().activeOrganizationId ||
          refreshed.user.activeOrganizationId ||
          null;
        await persistSession({
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          user: refreshed.user,
          organizations: refreshed.organizations,
          activeOrganizationId: activeOrgId,
        });
        useMobileAuth.setState({
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          user: refreshed.user,
          organizations: refreshed.organizations,
          activeOrganizationId: activeOrgId,
        });
      } catch {
        await useMobileAuth.getState().logout();
      }
    },
  });
}
