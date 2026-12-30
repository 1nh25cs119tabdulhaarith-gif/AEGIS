# AEGIS – Regulatory Intelligence OS (Native Android Studio Project)

Native **Kotlin + Jetpack Compose + Material 3 + MVVM + Repository** Android application (`com.aegis.onevoice`) built to share data, authentication, and backend APIs with the existing AEGIS web platform without modifying or breaking the website at the repository root.

> **Not a WebView.** Every screen, navigation flow, compliance calculation, encrypted offline cache, voice controller, camera/document helper, and notification worker is implemented natively in Kotlin.

---

## 1. Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────┐
│                   Jetpack Compose + Material 3 UI                    │
│  Splash · Login · Dashboard · Modules · AI · Voice · Vault · Profile │
│  All 12 preserved modules (REGULUS .. GENESIS)                       │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ StateFlow / Actions
┌───────────────────────────────▼──────────────────────────────────────┐
│                        AegisViewModel (MVVM)                         │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│              AegisAppContainer (Manual Constructor DI)               │
│  ┌─────────────────────┐  ┌──────────────────┐  ┌─────────────────┐  │
│  │   AuthRepository    │  │ AegisRepository  │  │ AndroidVoiceMgr │  │
│  │ Google Sign-In /    │  │ Shared Firestore │  │ SpeechRecognizer│  │
│  │ Verified Email /    │  │ + Express API +  │  │ MediaRecorder + │  │
│  │ 12h Session TTL     │  │ Offline Queue    │  │ TextToSpeech    │  │
│  └──────────┬──────────┘  └────────┬─────────┘  └─────────────────┘  │
│             │                      │                                 │
│  ┌──────────▼──────────┐  ┌────────▼─────────┐  ┌─────────────────┐  │
│  │   SecureStorage     │  │ ComplianceEngine │  │ Notifications & │  │
│  │ AES-256 Encrypted   │  │ UTC dates, Risk  │  │ WorkManager     │  │
│  │ SharedPreferences   │  │ & ORACLE rules   │  │ + FCM Service   │  │
│  └─────────────────────┘  └──────────────────┘  └─────────────────┘  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTPS + Bearer ID Token
        ┌───────────────────────┴────────────────────────┐
        ▼                                                ▼
  Firebase Firestore (shared DB)               Existing Express API
  Project: silent-pottery-ttpdm                (/server.ts on port 3000 / Cloud Run)
  DB ID: ai-studio-e4aeb5f8-f19c-46f0-8c3a-2e398d045bad
```

### Preserved 12 Modules
1. **REGULUS** (`regulus`) — Live regulatory monitoring & grounded research
2. **VERITAS** (`veritas`) — Evidence intelligence, mismatch review & admin approval
3. **SCRIBE** (`scribe`) — Document drafting with strict placeholders
4. **ATLAS** (`atlas`) — Multi-state regulatory comparison
5. **CHRONOS** (`chronos`) — Strict UTC statutory deadline tracker & alerts
6. **SENTINEL** (`sentinel`) — Unified risk register linking VERITAS + REGULUS + CHRONOS
7. **ORACLE** (`oracle`) — Deterministic Indian statutory eligibility rules
8. **NEXUS** (`nexus`) — Multi-stage compliance workflows
9. **LEXICON** (`lexicon`) — Voice-first AI assistant (English + 7 Indian languages)
10. **PRISM** (`prism`) — Real-only readiness score & posture analytics
11. **VAULT** (`vault`) — Document metadata, SHA-256 hashes, camera/PDF capture
12. **GENESIS** (`genesis`) — Business onboarding (voice, AI extraction, structured form)

---

## 2. Backend Contract (Exact Existing Endpoints Only)

Zero endpoints were invented. The Retrofit service (`AegisApiService.kt`) and SSE client (`AegisStreamClient.kt`) connect strictly to the **16 real routes** in `/server.ts`:

| Method | Path | Android Usage |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Backend connectivity check |
| `GET` | `/api/ai/status` | AI readiness indicator |
| `GET` | `/api/regulus/monitor/status` | Quota/cooldown status check |
| `POST` | `/api/veritas/analyze` | Evidence comparison (existing server route) |
| `POST` | `/api/veritas/parse-text` | Deterministic text parsing (existing server route) |
| `POST` | `/api/veritas/extract` | PDF/image OCR & structured field extraction |
| `POST` | `/api/regulus/research` | Grounded statutory research |
| `POST` | `/api/regulus/monitor` | Live official RSS monitoring scan |
| `POST` | `/api/regulus/monitor/probe` | Manual cooldown recovery probe |
| `POST` | `/api/voice/transcribe` | Server-side audio transcription fallback (M4A) |
| `POST` | `/api/genesis/extract` | Free-text/voice onboarding extraction |
| `POST` | `/api/atlas/compare` | Indian state-to-state comparison |
| `POST` | `/api/scribe/draft` | Grounded compliance document drafting |
| `POST` | `/api/conversation` | Multi-turn voice conversation |
| `POST` | `/api/assistant` | Non-streaming assistant fallback |
| `POST` | `/api/assistant/stream` | SSE progressive streaming (`ack`, `delta`, `done`, `error`) |

### Backend Gaps & Recommended Parity Follow-Ups
The following capabilities are **not yet implemented** in the existing server/Firebase project and are honestly documented here:

1. **Binary Document Storage**: No Firebase Cloud Storage upload endpoint/rules exist yet for raw PDFs/scans. Android stores an app-private copy, calculates its SHA-256 hash, sends base64 to `/api/veritas/extract`, and syncs document metadata to Firestore `documents`.
2. **Server-Side Bearer Token Verification**: `/api/*` routes do not yet enforce Firebase ID token verification middleware. Android already attaches `Authorization: Bearer <idToken>` on every request so middleware can be enabled without app changes.
3. **FCM Push Token Registration & Dispatcher**: No `/api/notifications/register-token` endpoint or server-side push sender exists in `/server.ts`. Android includes `AegisFirebaseMessagingService` for future pushes plus a local WorkManager `DeadlineAlertWorker` (every 6 hours) so overdue, upcoming, and high-risk alerts work immediately.
4. **Android App Registration in Firebase Console**: `firebase-applet-config.json` currently only registers the web app. See Section 3 below.
5. **VERITAS Audit-Log Batch Write Parity**: Android `submitAdminCaseDecision()` updates `veritas_cases/{id}` fields matching `firestore.rules` (`status`, `isApproved`, `approvedByUid`, `approvedByName`, `updatedAt`). The web app additionally writes batch `resolutions/{id}` and `audit_logs/{id}` entries; adding matching batch writes on Android is a recommended next hardening step.

---

## 3. Firebase & Google Sign-In Setup (Required for Live Sync)

1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`silent-pottery-ttpdm`**.
2. Go to **Project settings → General → Your apps → Add app → Android**.
3. Register package name **`com.aegis.onevoice`** (and optionally **`com.aegis.onevoice.debug`** for debug builds, since `build.gradle.kts` sets `applicationIdSuffix = ".debug"`).
4. Add your signing certificate **SHA-1** and **SHA-256** fingerprints (debug keystore for local testing, upload/release keystore for release builds):
   ```bash
   keytool -list -v -alias androiddebugkey -keystore ~/.android/debug.keystore -storepass android -keypass android
   ```
5. Download `google-services.json` and save it at:
   ```
   android-app/app/google-services.json
   ```
   (`app/build.gradle.kts` automatically applies `com.google.gms.google-services` only when that file exists. Do **not** commit real credentials or use placeholder values from `google-services.json.template`.)
6. **Important:** This project uses an explicit named Firestore Enterprise database ID:
   ```
   ai-studio-e4aeb5f8-f19c-46f0-8c3a-2e398d045bad
   ```
   `FirebaseBootstrap.kt` already passes this ID explicitly — never switch it to `(default)`.
7. If you point the app at a local dev backend during emulator testing, pass `AEGIS_API_BASE_URL=http://10.0.2.2:3000/` in `gradle.properties` or set the override inside the app's Profile screen.

---

## 4. Security Highlights

- **Zero embedded AI secrets**: No Gemini API key or server secret exists anywhere in `/android-app/`.
- **Hardware-backed encrypted storage**: `SecureStorage` uses AES-256 `EncryptedSharedPreferences` for session metadata, offline cache, pending queue, and tokens.
- **Session hygiene**: 12-hour session expiration, verified-email requirement for Firestore writes, and explicit admin check matching `firestore.rules`.
- **Network hardening**: `network_security_config.xml` enforces HTTPS globally; cleartext is permitted only for `10.0.2.2` and `localhost` during local development.
- **Backup disabled**: `android:allowBackup="false"` prevents plaintext cloud backup extraction.
- **Safe demo separation**: Unauthenticated preview mode is explicitly labeled `demo_preview` and excluded from `real_only` PRISM readiness calculations whenever real records exist.

---

## 5. Build, Test & Run Instructions

### Prerequisites
- **Android Studio** Ladybug / Meerkat (2024.2+) or newer
- **JDK 17**
- **Android SDK 35** (minSdk 26 / Android 8.0+)
- **Gradle Wrapper**: If Android Studio prompts on first sync, click **Generate Gradle Wrapper** (or run `gradle wrapper --gradle-version 8.9` locally).

### Open & Run in Android Studio
1. Open Android Studio → **Open** → select the **`android-app`** folder (not the repo root).
2. Wait for Gradle Sync to download dependencies (`libs.versions.toml` pins versions cleanly; no KAPT/KSP/Hilt required).
3. Place `google-services.json` into `android-app/app/` for live Google Sign-In & Firestore sync (or launch immediately in clearly labeled Demo Preview mode).
4. Select an Android emulator (API 26–35) or physical device with USB debugging enabled and click **Run**.

### Command-Line Unit Tests
From inside `android-app/`:
```bash
./gradlew testDebugUnitTest
```
Test suites included in `app/src/test/java/com/aegis/onevoice/`:
- `VoiceIntentEngineTest.kt` — all 6 quick commands, all 12 module routes, confirmation gates, Hindi/English confirmation replies, markdown speech sanitization
- `ComplianceEngineTest.kt` — strict UTC date math, risk register compilation, real-only readiness separation, penalty clamping, notifications, deterministic ORACLE thresholds
- `OfflineSyncQueueTest.kt` — deduplication, queue cap (50), retry increment & error truncation, selective removal, snapshot staleness

---

## 6. APK Build Instructions

### Debug APK (for sideloading & QA)
From inside `android-app/`:
```bash
./gradlew assembleDebug
```
Output APK:
```
app/build/outputs/apk/debug/app-debug.apk
```
Install directly onto a connected device:
```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

### Signed Release APK
1. Create or supply your release keystore (never commit `.jks` files or passwords to Git):
   ```bash
   keytool -genkeypair -v -keystore aegis-release.jks -alias aegis -keyalg RSA -keysize 2048 -validity 10000
   ```
2. In Android Studio: **Build → Generate Signed Bundle / APK → APK → release**, select `aegis-release.jks`, and build.
3. Or via Gradle CLI (passing keystore settings as environment variables or local `keystore.properties`):
   ```bash
   ./gradlew assembleRelease
   ```
4. Register the release keystore's **SHA-1 / SHA-256** fingerprints in Firebase Console so Google Sign-In works in release builds.
5. Output APK:
   ```
   app/build/outputs/apk/release/app-release.apk
   ```
