# LOCY architecture

This app was made by Abalayla (Ammar).

## Runtime shape

LOCY has one renderer and two shells. The desktop shell is Electron
(`electron/main.js`); the phone shell is a WebView wrapper (Capacitor, `android/`).
Both load the same renderer from `src/`. Everything the renderer needs from the
host — files, models, book storage, settings, downloads — goes through one
bridge interface, `src/lib/bridge.ts`: the Electron preload
(`electron/preload.cjs`) on desktop and the native host on phone.
`npm run check:bridge` verifies the preload matches the interface, and
`npm run check:bridge-diff` compares the phone host methods against the same
interface.

Book questions run through the harness in `src/harness/` (decision, locate,
read, answer). The renderer uses it directly for chat turns. The main process
loads the same code bundled to `dist/harness/index.js` through
`electron/lib/harness-bridge.js`, which injects storage, search, embeddings,
and text completion from the main-process modules. Whole-book jobs started
from the desktop UI (plan, explain, quiz, exam, summarise) run in the main
process through `electron/lib/reader.js` and `electron/lib/inference.js`,
sharing stored pages and search through `electron/lib/reader-store.js`.

## Module map

| Area | Responsibility |
| --- | --- |
| `src/screens/`, `src/components/` | Views and shared controls |
| `src/state.tsx` | App, runtime, download, hardware, and generation state |
| `src/lib/` | Renderer-side services: bridge, cloud client, model library, answering helpers, locales |
| `src/harness/` | Turn engine: intent, locate, read, write, structure, prompts (`engine.ts`), with text-cleaning utilities split into `text.ts` |
| `src/locales/ar.ts` | Arabic strings for every UI string |
| `electron/main.js`, `electron/ipc.js` | Window, single IPC registry (112 channels) |
| `electron/lib/sources.js` | Book ingest, page extraction, OCR pipeline, chunk index |
| `electron/lib/reader-store.js` | Stored pages, search digest, chapter ranges |
| `electron/lib/reader.js` | Main-process book jobs and answer checks |
| `electron/lib/runtimes.js` | Local model tiers, engine launch, provider probes |
| `electron/lib/tuning.js` | Fit planning: what runs where, at what context and offload |
| `electron/lib/embed-local.js` | On-device embedding model for book search and query embedding |
| `electron/lib/catalog.js`, `electron/lib/downloads.js` | Model catalog browsing and resumable, SHA-256 verified downloads |
| `electron/lib/store.js`, `electron/lib/paths.js` | Settings, secrets file location, data directories |
| `electron/lib/cloud.js` | Cloud gateway client for main-process jobs |
| `electron/lib/persona.js` | Persona text, defined once here; `src/lib/persona.ts` is a typed wrapper over it |
| `scripts/` | Dev server, checks, icon generation, Android helpers, store build, installer build |

## Book pipeline

1. Ingest copies the file into app storage and extracts one record per page
   (`electron/lib/sources.js`).
2. Scanned pages are read cloud-first: the page image is rendered on device
   with bundled Poppler and transcribed by the Qwen OCR model served by the
   API, which keeps the page's structure (markdown headings stay headings).
   Local Tesseract (bundled native first, then the bundled Tesseract.js Wasm)
   remains only the fallback when the cloud cannot read a page. Failed pages
   stay pending and are reported, never silently skipped; the book only
   reports complete when no page is pending.
3. Pages are chunked, indexed, and embedded with the bundled embedding model;
   a table of contents with units and lessons is built from the pages. Stored
   embeddings are accepted without a per-item hash when the file's model and
   item count match the book metadata and every vector is well formed;
   items that carry a hash keep the strict hash check.
4. A question goes through the harness: decide intent, locate the window,
   read those pages (each labeled `[p. N]`), answer with page citations. The
   study lock and quiz rules live in the harness prompts and
   `electron/lib/study.js`.

## Models and engine tiers

The desktop install includes the chat model
(`layla-llm-silver-Q4_K_M.gguf`), its vision projector, and the embedding
model (`bundled-models/`), plus two llama.cpp tiers under
`resources/llama/` (CPU and Vulkan), each with its own VC++ runtime DLLs. A
clean laptop therefore needs no downloads and no system runtimes. First
launch seeds the three files into the user models folder
(`electron/lib/firstrun.js`).
`tuning.js` plans each launch (tier, context, offload, threads) from the
device; `runtimes.js` starts and reuses the engine and reports a clear error
when a model cannot fit.

Cloud is optional on desktop and the default on phone: the SovereignEG
gateway serves the chat model (Qwen 27B FP8) and a vision fallback
(Qwen3-VL-30B) for page reading. Keys come only from the environment or the
git-ignored `.env` file; they are never written into source.

## Quality gates

- `npx tsc --noEmit` — strict, with `noUnusedLocals` and
  `noUnusedParameters` enforced in `tsconfig.json`
- `npm test` — Vitest suites for the harness, answering, study, tuning,
  optimizer, compaction, reminders, sources, downloads, and settings
- `npm run check` — Arabic dictionary coverage and preload/bridge parity
- `npm run check:ipc` — every IPC import resolves to a real export
- `npm run check:bridge-diff` — phone-host drift report against the bridge
  interface (informational; it prints differences and always exits 0)

## Installer

`scripts/Build-LocyInstaller.ps1` collects the `electron-builder` stage plus
bundled models and both engine tiers into one payload, compiles the small
C# bootstrapper (`scripts/LocyInstaller.cs`), and appends the payload after
the executable image. After extraction the bootstrapper verifies every
required file (app, both engine tiers with runtime DLLs, models, OCR
binaries and language data, canvas addon) and fails with a log entry if
anything is missing, instead of leaving a partial install.

## Directory layout

```
src/          renderer: screens, components, state, lib, harness, locales, styles
electron/     main process: window, IPC registry, lib modules, preload
scripts/      dev, checks, code generation for icons, Android, store and installer builds
tests/        suites for main-process modules (src suites live beside their modules)
public/       static files copied into the app (logo, mascot poses, theme-init.js)
docs/         this file and the harness contract
build/        icon and build resources only
site/         locy.top landing page and privacy page
vendor/       Tesseract, Poppler, tessdata, llama.cpp tiers (fetched binaries)
archive/      retired scripts, old site copies, dev logs — not shipped
```

## Known large modules

`src/harness/engine.ts`, `electron/lib/reader.js`,
`electron/lib/sources.js`, and `src/screens/ChatScreen.tsx` hold the most
complex logic in single files. Extractions follow the pattern already used
for `src/harness/text.ts`: move a self-contained block, keep the public
surface stable, let the strict typecheck and the test suites prove the move.
