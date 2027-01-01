# NYX Finance — iOS & Android Release Guide (EAS Build & Submit)

This guide covers building, signing, and submitting the native **NYX Finance** companion app located in `apps/mobile` using Expo Application Services (**EAS**).

> **Scope — collect-only companion.** The mobile app is a ~15–20% feature-parity companion to the web dashboard: sign-in, push notifications, and data collection/field workflows. It is NOT a replacement for the web dashboard (invoicing, payouts, GST export, bridal couture, admin console, etc. are web-only). Market it as a companion; do not claim full parity until `apps/mobile` reaches feature parity.

---

## 1. Prerequisites
- Apple Developer Program account (`finance.nyx.app` App ID in App Store Connect)
- Google Play Console developer account (`finance.nyx.app` package ID)
- Expo CLI & EAS CLI (`npm install -g eas-cli && eas login`)
- Deployed production Next.js backend URL (e.g., `https://app.nyxfinance.com`)

---

## 2. Install Mobile Dependencies & Configure Environment
Because `apps/mobile` uses React `18.3.1` with Expo SDK 52 while the root Next.js web app uses React `19.x`, install dependencies cleanly inside `apps/mobile`:

```bash
cd apps/mobile
pnpm install --ignore-workspace
pnpm typecheck
```

Create `apps/mobile/.env.local` (or set via `eas secret:create`):

```bash
EXPO_PUBLIC_API_URL=https://app.nyxfinance.com
```

---

## 3. Deep Linking Verification (`nyxfinance://` & Universal Links)
- Native custom scheme `nyxfinance://` is configured in `apps/mobile/app.json` and routed via `apps/mobile/app/+native-intent.tsx` + `apps/mobile/src/lib/deep-links.ts`.
- To enable HTTPS Universal Links (iOS) and App Links (Android):
  1. Add `"associatedDomains": ["applinks:app.nyxfinance.com"]` under `expo.ios` in `apps/mobile/app.json`.
  2. Host `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` from your Next.js `public/` directory.

---

## 4. App Store & Google Play Store Privacy Declarations
`apps/mobile/app.json` declares only required device permissions:
- `NSFaceIDUsageDescription` / `USE_BIOMETRIC` / `USE_FINGERPRINT` — Local Face ID / Fingerprint app lock (`expo-local-authentication`).
- `NSCameraUsageDescription` / `NSPhotoLibraryUsageDescription` / `CAMERA` — Expense receipt attachment capture & QR viewing.
- `POST_NOTIFICATIONS` — Operational alert delivery (`expo-notifications`), with monetary balances redacted (`[amount hidden]`) from lock-screen push text.
- Session tokens are persisted exclusively in hardware-encrypted `expo-secure-store`.

---

## 5. Build & Submit Commands

```bash
# 1. Link project & initialize EAS Project ID
cd apps/mobile
eas init

# 2. Internal QA Builds (iOS Ad-Hoc / TestFlight & Android APK)
eas build --platform ios --profile preview
eas build --platform android --profile preview

# 3. Production Store Releases (IPA for App Store Connect & AAB for Google Play)
eas build --platform all --profile production

# 4. Submit to TestFlight / App Store Connect & Google Play Internal Testing
eas submit --platform ios --profile production
eas submit --platform android --profile production
```

Verify both `https://app.nyxfinance.com/privacy` and `https://app.nyxfinance.com/terms` are live and linked inside your App Store Connect and Google Play Console app privacy questionnaires.
