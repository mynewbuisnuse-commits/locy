# LOCY

LOCY is a study app for asking questions about your books and getting answers with page citations. It also builds chapter outlines and runs whole-book jobs (plan, explain, quiz, exam, summary), with a study lock and quiz rules. The interface is available in English and Arabic.

Made by Abalayla (Ammar).

## Where it runs

- **Desktop (Windows; Electron, with macOS packaging scripts):** Local mode runs the bundled chat, vision, and embedding models with llama.cpp, so books and questions stay on the PC. Cloud mode is optional.
- **Android (phone):** WebView app that uses the cloud only. There is no local model or `llama.cpp` on the phone.
- **API server:** ASP.NET Core (.NET 10) service in `server/`. It proxies model chat/completions and OCR to upstream providers so provider keys stay on the server. See `server/README.md` for endpoints, environment variables, and deployment.

The desktop and phone shells load the same renderer from `src/`. See `docs/ARCHITECTURE.md` for the module map and book pipeline.

## Cloud and local behavior

- In local mode on Windows, books, chats, and notes stay in LOCY's storage on the device.
- In cloud mode, the question and the passages that answer it are sent to the provider, not the whole book. If a scanned page needs OCR, the page image rendered on the device is sent too.
- OCR is cloud-first: page images are rendered on the device and transcribed by the Qwen OCR model served by the API, keeping the page structure (markdown headings stay headings). Local Tesseract is only a fallback when the cloud is unavailable. When the harness reads pages it labels each one `[p. N]`.
- Stored embeddings are reused without a per-item hash when the embeddings file was built with the expected model and its item count matches the book metadata; items that carry a hash are still checked strictly.
- Nothing is sent anywhere else if the cloud is unreachable, and nothing more is sent after switching back to local.

## Secrets

Provider keys are read from the process environment or a git-ignored `.env` file. They are not committed to the repository and are not written into the desktop or mobile apps; the apps call the API server, which holds the keys. Never commit or print key values.

Relevant server variables: `LOCY_CLOUD_KEY`, `LOCY_OCR_KEY`, and optional `LOCY_CLOUD_BASE_URL`.

## Development

Requirements: Node.js and npm. Building the desktop app also needs the platform toolchain for Electron; the server needs the .NET 10 SDK; Android builds need JDK 17 and the Android SDK.

```powershell
npm install
npm run dev        # renderer + Electron in development
npm run build      # typecheck and build the renderer
npm start          # run the built Electron app
npm test           # Vitest suites
npm run check      # i18n coverage and bridge parity
```

API server:

```powershell
cd server
dotnet run
```

Android:

```powershell
npm run android:apk      # debug APK
npm run android:release  # release APK (needs android/keystore.properties)
```

Packaging scripts (`package:win`, `package:mac`, `package:store`) are in `package.json`.

## Layout

```
src/        renderer: screens, components, state, harness, locales, styles
electron/   desktop main process: window, IPC, preload, model and book services
android/    Android WebView shell and native bridge
server/     cloud API server (ASP.NET Core)
site/       locy.top landing and privacy pages
docs/       architecture and harness notes
scripts/    dev, checks, builds for Android, Store, and installer
tests/      main-process test suites
```

Website: https://locy.top
