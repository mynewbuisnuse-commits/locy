# Local AI archive

This folder holds the on-device AI runtime that used to ship inside the Android app. It is archived, not deleted: nothing here is compiled into the shipping APK any more, and the app is cloud-only for answers, page reading and image understanding.

## What is archived

- `android/app/src/main/java/com/locy/app/LlamaEngine.java` — the hand-written JNI wrapper around llama.cpp (text chat, vision load/describe, stop/busy plumbing).
- `android/app/src/main/java/com/locy/app/LlamaServer.java` — the llama.cpp server-child launcher on loopback, with pidfile handling and SSE streaming.
- `android/app/src/main/cpp/CMakeLists.txt`, `locy_llama.cpp`, `locy_vision.cpp` — the native build and its two translation units.
- `android/app/src/main/jniLibs/arm64-v8a/*.so` — prebuilt llama.cpp server libraries that were installed as native libs.
- `reference/` — pre-change copies of `NativeHost.java`, `MainActivity.java`, `Downloader.java`, `ModelStore.java` and `LocalServer.java`, kept so a future restoration has context.

## How it was wired

`MainActivity` created `LocalServer` for the WebView UI and called `LlamaEngine.init()`. `NativeHost` owned the bridge: `models.load` tried `LlamaServer.start(...)` first and fell back to `LlamaEngine.load(...)`; `inference.start` and `inference.complete` called `LlamaServer.generate(...)` when the server was ready and `LlamaEngine.generate(...)` otherwise; image attachments went through `LlamaEngine.loadVision(...)` and `LlamaEngine.describeImage(...)`. `Downloader` auto-loaded a freshly downloaded GGUF, and `ModelStore` reported which file was loaded. Gradle built the native library from `cpp/` and packaged `jniLibs/`.

## Restoration notes

- `MainActivity` must stop both `LlamaServer` and `LlamaEngine` when transient work is reset, and `onCreate` should init the engine and gate reset on engine busy state.
- The vision path should reuse the loaded server (or the `MainActivity` instance) rather than starting a second model load where possible.
- A `MainActivity` reset must leave no server child behind: `LlamaServer.stop()` deletes the pidfile, and `killStale` only kills a PID after checking that `/proc/<pid>/cmdline` contains `liblocysrv.so`.
- Release builds compile the prompt, token-id and sampled-piece dumps out under `NDEBUG`; they never log user text.

## Not built or shipped

The active Android tree has no `cpp/` build, no `jniLibs/`, and no local model load path. `build.gradle` does not build this code and the manifest does not require native libraries for it. The archived sources keep the first-line credit and carry no comments other than this README.
