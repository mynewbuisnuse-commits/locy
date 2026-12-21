// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.util.Base64;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class NativeHost {

    private static final ExecutorService WORKERS = Executors.newCachedThreadPool();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static String pendingImportId;
    private static String pendingAttachId;
    private static boolean pendingAttachImagesOnly;
    private static String pendingSourceId;
    private static String pendingReminderPermissionId;

    private final Activity activity;
    private long loadedAt;
    private volatile String activeRequestId;
    private static volatile boolean stopWasTimeout;

    private static final String JOURNAL_PREFS = "locy_inference_journal";
    private static volatile Context journalContext;
    private static volatile String journalRequestId;
    private static volatile String journalStatus = "";
    private static final StringBuilder journalText = new StringBuilder();
    private static volatile String journalReasoning = "";
    private static volatile String journalError;
    private static volatile String journalModel = "";
    private static volatile String journalConversationId = "";
    private static volatile String journalAssistantId = "";
    private static volatile String journalProviderId = "";
    private static volatile String journalModelId = "";
    private static volatile int journalMaxTokens = 2048;
    private static volatile long journalUpdatedAt;
    private static volatile long journalLastPersistAt;
    private static volatile long journalLastProgressAt;

    NativeHost(Activity activity) {
        this.activity = activity;
        journalContext = activity.getApplicationContext();
        LlamaServer.killStale(activity);
    }

    @JavascriptInterface
    public void request(String id, String method, String payloadJson) {
        final JSONObject payload;
        try {
            payload = payloadJson == null || payloadJson.isEmpty() ? new JSONObject() : new JSONObject(payloadJson);
        } catch (Exception error) {
            fail(id, "Malformed request: " + error.getMessage());
            return;
        }

        if ("inference.stop".equals(method)) {
            stopWasTimeout = payload.optBoolean("timeout", false);
            LlamaEngine.stop();
            LlamaServer.stopGenerate();
            activeRequestId = null;
            respond(id, new JSONObject());
            return;
        }

        if ("reminders.requestPermission".equals(method)) {
            requestReminderPermission(id);
            return;
        }

        if ("models.import".equals(method)) {
            pendingImportId = id;
            MAIN.post(this::pickModelFile);
            return;
        }

        if ("files.pickAttachments".equals(method)) {
            pendingAttachId = id;
            pendingAttachImagesOnly = payload.optBoolean("imagesOnly", false);
            MAIN.post(() -> pickAttachments(pendingAttachImagesOnly));
            return;
        }

        if ("sources.pick".equals(method)) {
            pendingSourceId = id;
            MAIN.post(this::pickPdfFile);
            return;
        }

        WORKERS.execute(() -> {
            try {
                Object value = dispatch(method, payload);
                respond(id, value == null ? JSONObject.NULL : value);
            } catch (Exception error) {
                fail(id, error.getMessage() == null ? error.toString() : error.getMessage());
            }
        });
    }

    private Object dispatch(String method, JSONObject payload) throws Exception {
        switch (method) {
            case "system.info": return systemInfo();
            case "reminders.permission": return reminderPermission(activity.getApplicationContext());
            case "reminders.schedule": {
                int count = Reminders.setPlan(activity.getApplicationContext(), payload.optJSONArray("items"));
                JSONObject result = new JSONObject();
                result.put("scheduled", count);
                return result;
            }
            case "system.notify": {
                MainActivity.ensureNotificationPermission();
                boolean shown = Reminders.postAnswer(
                        activity.getApplicationContext(),
                        payload.optString("title", "LOCY"),
                        payload.optString("body", ""));
                JSONObject result = new JSONObject();
                result.put("shown", shown);
                return result;
            }
            case "system.notifyProgress": {
                MainActivity.ensureNotificationPermission();
                boolean shown = Reminders.postProgress(
                        activity.getApplicationContext(),
                        payload.optString("title", "LOCY"),
                        payload.optString("body", ""),
                        payload.optInt("done", 0),
                        payload.optInt("total", 0));
                JSONObject result = new JSONObject();
                result.put("shown", shown);
                return result;
            }
            case "system.notifyCancel": {
                Reminders.cancelProgress(activity.getApplicationContext());
                return true;
            }
            case "system.fgStart":
            case "system.fgUpdate": {
                MainActivity.ensureNotificationPermission();
                ForegroundKeepAlive.start(
                        activity.getApplicationContext(),
                        payload.optString("title", "LOCY"),
                        payload.optString("body", ""),
                        payload.optInt("done", 0),
                        payload.optInt("total", 0));
                JSONObject result = new JSONObject();
                result.put("started", true);
                return result;
            }
            case "system.fgStop": {
                ForegroundKeepAlive.stop(activity.getApplicationContext());
                return true;
            }
            case "lock.start": {
                final long minutes = Math.max(1, payload.optLong("minutes", 25));
                MAIN.post(() -> {
                    if (activity instanceof MainActivity) {
                        ((MainActivity) activity).startStudyLock(minutes);
                    }
                });
                JSONObject result = new JSONObject();
                result.put("locked", true);
                result.put("endsAt", System.currentTimeMillis() + minutes * 60_000L);
                result.put("pinning", activity instanceof MainActivity
                        ? ((MainActivity) activity).studyLockMode() : "0");
                return result;
            }
            case "lock.stop": {
                MAIN.post(() -> {
                    if (activity instanceof MainActivity) {
                        ((MainActivity) activity).stopStudyLock();
                    }
                });
                JSONObject result = new JSONObject();
                result.put("locked", false);
                return result;
            }
            case "lock.status": {
                boolean locked = activity instanceof MainActivity
                        && ((MainActivity) activity).isStudyLockActive();
                JSONObject result = new JSONObject();
                result.put("locked", locked);
                result.put("endsAt", locked
                        ? ((MainActivity) activity).studyLockEndsAt() : JSONObject.NULL);
                result.put("pinning", activity instanceof MainActivity
                        ? ((MainActivity) activity).studyLockMode() : "0");
                return result;
            }
            case "sources.removeFile": {
                String sourceId = payload.optString("id", "");
                boolean deleted = false;
                if (sourceId.matches("[A-Za-z0-9-]+")) {
                    File file = new File(activity.getFilesDir(), "sources/" + sourceId + ".pdf");
                    deleted = file.exists() && file.delete();
                }
                JSONObject result = new JSONObject();
                result.put("deleted", deleted);
                return result;
            }
            case "system.copy": {
                String text = payload.optString("text");
                MAIN.post(() -> {
                    ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
                    if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("LOCY", text));
                });
                JSONObject result = new JSONObject();
                result.put("copied", true);
                return result;
            }
            case "system.openExternal": {
                final String url = payload.optString("url");
                MAIN.post(() -> {
                    try {
                        activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception ignored) {
                    }
                });
                JSONObject result = new JSONObject();
                result.put("opened", true);
                return result;
            }
            case "system.close": {
                MAIN.post(() -> activity.finishAffinity());
                return true;
            }
            case "system.minimize":
            case "system.toggleMaximize": {
                MAIN.post(() -> activity.moveTaskToBack(true));
                return false;
            }
            case "system.openDataFolder": {
                JSONObject result = new JSONObject();
                result.put("opened", false);
                return result;
            }
            case "system.theme": {
                boolean dark = payload.optBoolean("dark");
                String background = payload.optString("background", dark ? "#111111" : "#ffffff");
                if (activity instanceof MainActivity) {
                    try {
                        ((MainActivity) activity).applyTheme(dark, android.graphics.Color.parseColor(background));
                    } catch (Exception ignored) {
                    }
                }
                JSONObject result = new JSONObject();
                result.put("ok", true);
                return result;
            }
            case "hardware.snapshot": return hardwareSnapshot();
            case "models.list": return modelsList();
            case "models.scan": return modelsList();
            case "models.delete": {
                ModelStore.delete(activity, payload.optString("file"));
                JSONObject result = new JSONObject();
                result.put("deleted", true);
                return result;
            }
            case "models.load": return loadModel(payload);
            case "models.unload": {
                LlamaServer.stop();
                LlamaEngine.unload();
                emitRuntime();
                JSONObject result = new JSONObject();
                result.put("unloaded", true);
                return result;
            }
            case "models.plan": return plan(payload.optString("path"));
            case "models.storageAccess": return storageAccessInfo();
            case "diagnostics": return diagnostics();
            case "models.requestAccess": {
                MAIN.post(this::requestAccess);
                JSONObject result = new JSONObject();
                result.put("started", true);
                return result;
            }
            case "models.reveal": {
                JSONObject result = new JSONObject();
                result.put("revealed", false);
                return result;
            }
            case "models.fileUrl": {
                JSONObject result = new JSONObject();
                result.put("url", "");
                return result;
            }
            case "models.storage":
            case "hardware.storage": return storage();
            case "runtime.status": return runtimeStatus();
            case "inference.start": return startInference(payload);
            case "inference.complete": return completeInference(payload);
            case "inference.journal": return journalJson();
            case "inference.journalAck": journalAck(payload.optString("requestId", "")); return true;
            case "downloads.list": return Downloader.get(activity).list();
            case "downloads.pause": Downloader.get(activity).pause(payload.optString("id")); return true;
            case "downloads.resume": Downloader.get(activity).resume(payload.optString("id")); return true;
            case "downloads.cancel": Downloader.get(activity).cancel(payload.optString("id")); return true;
            case "downloads.remove": Downloader.get(activity).remove(payload.optString("id")); return true;
            case "downloads.pauseAll": Downloader.get(activity).pauseAll(); return Downloader.get(activity).list();
            case "downloads.resumeAll": Downloader.get(activity).resumeAll(); return Downloader.get(activity).list();
            case "downloads.clearCompleted": Downloader.get(activity).clearCompleted(); return Downloader.get(activity).list();
            case "catalog.download": {
                JSONArray items = Downloader.get(activity).enqueue(
                        payload.optString("repoId"), payload.optJSONArray("files") == null ? new JSONArray() : payload.optJSONArray("files"));
                JSONObject result = new JSONObject();
                result.put("queued", items);
                return result;
            }
            case "audio.status": return audioStatus();
            case "secrets.status": {
                JSONObject result = new JSONObject();
                result.put("hfToken", false);
                result.put("encryptionAvailable", false);
                return result;
            }
            default:
                throw new IllegalStateException("This action is not available on the mobile build.");
        }
    }

    private JSONObject systemInfo() throws Exception {
        JSONObject info = new JSONObject();
        info.put("appVersion", activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName);
        info.put("name", "LOCY");
        info.put("platform", "android");
        info.put("arch", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "arm64-v8a");
        info.put("electron", "—");
        info.put("chrome", "WebView");
        info.put("node", "—");
        info.put("dataPath", ModelStore.modelsDir(activity).getAbsolutePath());
        info.put("isPackaged", true);
        info.put("encryptionAvailable", false);
        return info;
    }

    private JSONObject hardwareSnapshot() throws Exception {
        long totalRam = 0;
        long freeRam = 0;
        try (RandomAccessFile meminfo = new RandomAccessFile("/proc/meminfo", "r")) {
            String line;
            while ((line = meminfo.readLine()) != null) {
                if (line.startsWith("MemTotal:")) totalRam = parseKilobytes(line) * 1024L;
                else if (line.startsWith("MemAvailable:")) freeRam = parseKilobytes(line) * 1024L;
            }
        } catch (Exception ignored) {
        }

        int cores = Runtime.getRuntime().availableProcessors();
        JSONObject cpu = new JSONObject();
        String socModel = Build.HARDWARE;
        try {
            java.lang.reflect.Field field = Build.class.getField("SOC_MODEL");
            Object value = field.get(null);
            if (value instanceof String && !((String) value).isEmpty() && !"unknown".equalsIgnoreCase((String) value)) {
                socModel = (String) value;
            }
        } catch (Exception ignored) {
        }
        cpu.put("model", socModel);
        cpu.put("logicalCores", cores);
        cpu.put("physicalCores", Math.max(1, cores / 2));
        cpu.put("speedGhz", JSONObject.NULL);
        cpu.put("usagePercent", JSONObject.NULL);
        cpu.put("perCore", new JSONArray());
        cpu.put("uptimeSec", android.os.SystemClock.elapsedRealtime() / 1000);

        JSONObject memory = new JSONObject();
        memory.put("totalBytes", totalRam);
        memory.put("freeBytes", freeRam);
        memory.put("usedBytes", Math.max(0, totalRam - freeRam));
        memory.put("usagePercent", totalRam > 0 ? Math.round((totalRam - freeRam) * 100.0 / totalRam) : JSONObject.NULL);

        JSONObject system = new JSONObject();
        system.put("hostname", Build.MODEL);
        system.put("platform", "android");
        system.put("arch", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "arm64-v8a");
        system.put("osName", "Android " + Build.VERSION.RELEASE);
        system.put("osVersion", Build.VERSION.RELEASE);
        system.put("build", Build.DISPLAY);
        system.put("uptimeSec", android.os.SystemClock.elapsedRealtime() / 1000);

        JSONArray storage = new JSONArray();
        File dir = ModelStore.modelsDir(activity);
        StatFs stat = new StatFs(dir.getAbsolutePath());
        JSONObject volume = new JSONObject();
        volume.put("mount", dir.getAbsolutePath());
        volume.put("name", "App storage");
        volume.put("filesystem", "f2fs");
        volume.put("totalBytes", stat.getTotalBytes());
        volume.put("freeBytes", stat.getAvailableBytes());
        volume.put("usedBytes", stat.getTotalBytes() - stat.getAvailableBytes());
        storage.put(volume);

        JSONObject capabilities = new JSONObject();
        capabilities.put("cuda", false);
        capabilities.put("metal", false);
        capabilities.put("acceleration", "CPU");

        JSONObject snapshot = new JSONObject();
        snapshot.put("timestamp", System.currentTimeMillis());
        snapshot.put("cpu", cpu);
        snapshot.put("memory", memory);
        snapshot.put("gpus", new JSONArray());
        snapshot.put("storage", storage);
        snapshot.put("memoryModules", new JSONArray());
        snapshot.put("system", system);
        snapshot.put("capabilities", capabilities);
        return snapshot;
    }

    private static long parseKilobytes(String line) {
        try {
            String[] parts = line.split("\\s+");
            return Long.parseLong(parts[1]);
        } catch (Exception error) {
            return 0;
        }
    }

    private JSONObject storage() throws Exception {
        JSONArray categories = new JSONArray();
        JSONObject models = new JSONObject();
        models.put("id", "models");
        models.put("label", "Models");
        models.put("bytes", ModelStore.totalBytes(activity));
        categories.put(models);

        JSONObject disk = new JSONObject();
        File dir = ModelStore.modelsDir(activity);
        StatFs stat = new StatFs(dir.getAbsolutePath());
        disk.put("totalBytes", stat.getTotalBytes());
        disk.put("freeBytes", stat.getAvailableBytes());

        JSONObject storage = new JSONObject();
        storage.put("categories", categories);
        storage.put("totalManagedBytes", ModelStore.totalBytes(activity));
        storage.put("disk", disk);
        storage.put("modelsDirectory", dir.getAbsolutePath());
        storage.put("downloadsDirectory", dir.getAbsolutePath());
        return storage;
    }

    private JSONObject audioStatus() throws Exception {
        JSONObject status = new JSONObject();
        status.put("stt", JSONObject.NULL);
        status.put("tts", JSONObject.NULL);
        status.put("ready", false);
        status.put("speechReady", false);
        return status;
    }

    private JSONObject modelsList() throws Exception {
        JSONArray models = ModelStore.scan(activity);
        int loaded = 0;
        int unloaded = 0;
        int attention = 0;
        long totalBytes = 0;
        for (int index = 0; index < models.length(); index += 1) {
            JSONObject model = models.getJSONObject(index);
            totalBytes += model.optLong("sizeBytes");
            if (model.optBoolean("loaded")) loaded += 1;
            else unloaded += 1;
            if (!model.isNull("parseError") || model.optBoolean("incomplete")) attention += 1;
        }
        JSONObject counts = new JSONObject();
        counts.put("total", models.length());
        counts.put("loaded", loaded);
        counts.put("unloaded", unloaded);
        counts.put("attention", attention);

        JSONObject result = new JSONObject();
        result.put("directory", ModelStore.downloadsDir(activity).getAbsolutePath());
        result.put("models", models);
        result.put("counts", counts);
        result.put("totalBytes", totalBytes);
        result.put("runtimeError", JSONObject.NULL);
        result.put("scannedAt", ModelStore.iso(System.currentTimeMillis()));
        return result;
    }

    private String engineLoadedPath() {
        return LlamaServer.isReady() ? LlamaServer.loadedPath() : LlamaEngine.loadedPath();
    }

    private int engineContext() {
        return LlamaServer.isReady() ? LlamaServer.contextSize() : LlamaEngine.contextSize();
    }

    private boolean engineBusy() {
        return LlamaServer.isBusy() || LlamaEngine.isBusy();
    }

    private boolean engineLoaded() {
        return engineLoadedPath() != null;
    }

    private boolean tryServerLoad(String path, int threads, int context) {
        try {
            if (LlamaServer.start(activity, path, threads, context)) {
                Log.i("locy-host", "server engine ready");
                return true;
            }
        } catch (Exception error) {
            Log.w("locy-host", "server engine failed, falling back to JNI: " + error.getMessage());
        }
        try { LlamaServer.stop(); } catch (Exception ignored) {   }
        return false;
    }

    private JSONObject loadModel(JSONObject payload) throws Exception {
        String path = payload.optString("path");
        if (path.isEmpty() || !new File(path).isFile()) {
            throw new IllegalStateException("That model file is missing.");
        }
        File file = new File(path);
        if (!file.getName().toLowerCase().endsWith(".gguf")) {
            throw new IllegalStateException("The phone engine runs GGUF models only. Pick a .gguf file.");
        }
        if (!ModelStore.looksLikeGguf(file)) {
            throw new IllegalStateException("This file is not a valid GGUF model. Download it again or pick another file.");
        }
        if (engineBusy()) {
            LlamaServer.stopGenerate();
            boolean freed = LlamaEngine.stopAndWait(5000);
            long busyDeadline = System.currentTimeMillis() + 5000;
            while (engineBusy() && System.currentTimeMillis() < busyDeadline) {
                try { Thread.sleep(50L); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); break; }
            }
            if (!freed && engineBusy()) {
                throw new IllegalStateException("Locy is still finishing the previous answer. Try again in a moment.");
            }
        }
        int context = payload.optInt("contextLength", 0);
        if (context <= 0) context = plan(path).optInt("contextLength", 2048);
        int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() - 1));

        emitRuntime();
        int allocated;
        if (LlamaServer.binaryPresent(activity) && tryServerLoad(path, threads, context)) {
            allocated = context;
        } else {
            LlamaServer.stop();
            allocated = LlamaEngine.load(path, threads, context);
        }
        loadedAt = System.currentTimeMillis();

        JSONObject result = new JSONObject();
        result.put("modelPath", path);
        result.put("modelName", file.getName());
        result.put("contextLength", allocated);
        emitRuntime();
        return result;
    }

    private JSONObject plan(String path) throws Exception {
        long totalRam = 0;
        long freeRam = 0;
        try (RandomAccessFile meminfo = new RandomAccessFile("/proc/meminfo", "r")) {
            String line;
            while ((line = meminfo.readLine()) != null) {
                if (line.startsWith("MemTotal:")) totalRam = parseKilobytes(line) * 1024L;
                else if (line.startsWith("MemAvailable:")) freeRam = parseKilobytes(line) * 1024L;
            }
        } catch (Exception ignored) {
        }
        double ramGb = totalRam / 1073741824.0;
        String tier;
        int context;
        if (ramGb < 3) { tier = "tiny"; context = 2048; }
        else if (ramGb < 5) { tier = "low"; context = 2048; }
        else if (ramGb < 9) { tier = "mid"; context = 4096; }
        else { tier = "high"; context = 8192; }

        long size = path == null ? 0 : new File(path).length();
        int trained = 0;
        int blocks = 0;
        if (path != null) {
            ModelStore.Gguf meta = ModelStore.readGguf(new File(path));
            if (meta != null) {
                trained = meta.contextLength;
                blocks = meta.blockCount;
            }
        }
        if (trained > 0 && context > trained) context = trained;

        int cores = Runtime.getRuntime().availableProcessors();
        int threads = Math.max(2, Math.min(4, cores - 1));
        boolean tooLarge = freeRam > 0 && size > freeRam * 0.92;

        JSONObject plan = new JSONObject();
        plan.put("auto", true);
        plan.put("tier", tier);
        plan.put("tierLabel", tier);
        plan.put("deviceCount", 0);
        plan.put("accelerator", JSONObject.NULL);
        plan.put("vramTotalBytes", 0);
        plan.put("vramFreeBytes", 0);
        plan.put("gpuLayers", 0);
        plan.put("blockCount", blocks > 0 ? blocks : JSONObject.NULL);
        plan.put("contextLength", context);
        plan.put("kvType", "q8_0");
        plan.put("threads", threads);
        plan.put("threadsBatch", threads);
        plan.put("batch", 256);
        plan.put("ubatch", 128);
        plan.put("flashAttn", "auto");
        plan.put("warmup", false);
        plan.put("estimatedVramBytes", 0);
        plan.put("estimatedRamBytes", Math.round(size * 1.12) + (long) context * 96 * 1024);
        plan.put("totalRamBytes", totalRam);
        plan.put("freeRamBytes", freeRam);
        plan.put("fit", "cpu");
        plan.put("tooLarge", tooLarge);
        JSONArray warnings = new JSONArray();
        if (tooLarge) warnings.put("MODEL_TOO_LARGE_FOR_DEVICE");
        if (ramGb < 4) warnings.put("LOW_MEMORY_DEVICE");
        plan.put("warnings", warnings);
        return plan;
    }

    private void pickModelFile() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            activity.startActivityForResult(intent, MainActivity.REQUEST_IMPORT_MODEL);
        } catch (Exception error) {
            String id = pendingImportId;
            pendingImportId = null;
            if (id != null) fail(id, "No file picker is available on this device.");
        }
    }

    private void pickAttachments(boolean imagesOnly) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        if (imagesOnly) {
            intent.setType("image/*");
        } else {
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
                    "image/*",
                    "text/*", "application/json", "application/xml", "application/csv",
                    "application/x-yaml", "application/javascript", "application/sql",
                    "application/octet-stream",
            });
        }
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            activity.startActivityForResult(intent, MainActivity.REQUEST_PICK_TEXT_FILE);
        } catch (Exception error) {
            String id = pendingAttachId;
            pendingAttachId = null;
            if (id != null) fail(id, "No file picker is available on this device.");
        }
    }

    static String pendingAttachId() {
        return pendingAttachId;
    }

    static void setPendingAttachId(String id) {
        pendingAttachId = id;
    }

    private void pickPdfFile() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            activity.startActivityForResult(intent, MainActivity.REQUEST_PICK_PDF);
        } catch (Exception error) {
            String id = pendingSourceId;
            pendingSourceId = null;
            if (id != null) fail(id, "No file picker is available on this device.");
        }
    }

    static String pendingSourceId() {
        return pendingSourceId;
    }

    static void setPendingSourceId(String id) {
        pendingSourceId = id;
    }

    static void completeSourcePick(Activity activity, Uri uri, String requestId) {
        WORKERS.execute(() -> {
            try {
                if (uri == null) {
                    JSONObject canceled = new JSONObject();
                    canceled.put("canceled", true);
                    MainActivity.reply(requestId, true, canceled);
                    return;
                }
                String name = "book.pdf";
                long size = 0;
                try (android.database.Cursor cursor = activity.getContentResolver().query(
                        uri, new String[] {
                                android.provider.OpenableColumns.DISPLAY_NAME,
                                android.provider.OpenableColumns.SIZE,
                        }, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst()) {
                        int nameIndex = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                        int sizeIndex = cursor.getColumnIndex(android.provider.OpenableColumns.SIZE);
                        if (nameIndex >= 0) name = cursor.getString(nameIndex);
                        if (sizeIndex >= 0) size = cursor.getLong(sizeIndex);
                    }
                }
                String sourceId = java.util.UUID.randomUUID().toString();
                File dir = new File(activity.getFilesDir(), "sources");
                if (!dir.exists()) dir.mkdirs();
                File target = new File(dir, sourceId + ".pdf");
                try (java.io.InputStream input = activity.getContentResolver().openInputStream(uri);
                     FileOutputStream output = new FileOutputStream(target)) {
                    if (input == null) throw new java.io.IOException("The file could not be read.");
                    byte[] buffer = new byte[64 * 1024];
                    long copied = 0;
                    int read;
                    while ((read = input.read(buffer)) > 0) {
                        output.write(buffer, 0, read);
                        copied += read;
                    }
                    if (size <= 0) size = copied;
                }
                JSONObject result = new JSONObject();
                result.put("id", sourceId);
                result.put("name", name == null ? "book.pdf" : name);
                result.put("sizeBytes", size);
                MainActivity.reply(requestId, true, result);
            } catch (Exception error) {
                MainActivity.reply(requestId, false,
                        error.getMessage() == null ? error.toString() : error.getMessage());
            }
        });
    }

    static void completeAttachPick(Activity activity, java.util.List<Uri> uris, String requestId) {
        WORKERS.execute(() -> {
            JSONArray attachments = new JSONArray();
            for (Uri uri : uris) {
                org.json.JSONObject record = new org.json.JSONObject();
                try {
                    String[] projection = new String[] {
                            android.provider.OpenableColumns.DISPLAY_NAME,
                            android.provider.OpenableColumns.SIZE,
                    };
                    String name = "file.txt";
                    long size = 0;
                    try (android.database.Cursor cursor = activity.getContentResolver().query(uri, projection, null, null, null)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            int nameIndex = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                            int sizeIndex = cursor.getColumnIndex(android.provider.OpenableColumns.SIZE);
                            if (nameIndex >= 0) name = cursor.getString(nameIndex);
                            if (sizeIndex >= 0) size = cursor.getLong(sizeIndex);
                        }
                    }
                    String mime = activity.getContentResolver().getType(uri);
                    if (mime != null && mime.startsWith("image/")) {
                        putImageRecord(record, activity, uri, name, size, mime);
                        attachments.put(record);
                        continue;
                    }
                    StringBuilder text = new StringBuilder();
                    try (java.io.InputStream input = activity.getContentResolver().openInputStream(uri)) {
                        if (input == null) throw new java.io.IOException("The file could not be read.");
                        try (java.io.Reader reader = new java.io.InputStreamReader(input, java.nio.charset.StandardCharsets.UTF_8)) {
                            char[] chars = new char[8192];
                            int read;
                            while ((read = reader.read(chars)) > 0 && text.length() < MAX_ATTACHMENT_READ) {
                                int take = Math.min(read, MAX_ATTACHMENT_READ - text.length());
                                text.append(chars, 0, take);
                            }
                        }
                    }
                    String body = condenseForAttachment(text.toString());
                    record.put("id", uri.toString());
                    record.put("name", name);
                    record.put("kind", "text");
                    record.put("type", mime != null ? mime : "text/plain");
                    record.put("size", size);
                    record.put("text", body);
                    record.put("error", JSONObject.NULL);
                } catch (Exception error) {
                    try {
                        record.put("id", uri == null ? "unknown" : uri.toString());
                        record.put("name", "file");
                        record.put("kind", "error");
                        record.put("type", "application/octet-stream");
                        record.put("size", 0);
                        record.put("text", JSONObject.NULL);
                        record.put("error", error.getMessage() == null ? error.toString() : error.getMessage());
                    } catch (Exception ignored) {
                    }
                }
                attachments.put(record);
            }
            MainActivity.reply(requestId, true, attachments);
        });
    }

    private static void putImageRecord(org.json.JSONObject record, Activity activity, Uri uri,
                                       String name, long size, String mime) throws Exception {
        byte[] bytes;
        try (java.io.InputStream input = activity.getContentResolver().openInputStream(uri)) {
            if (input == null) throw new java.io.IOException("The image could not be read.");
            java.io.ByteArrayOutputStream raw = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            int read;
            long total = 0;
            while ((read = input.read(buffer)) > 0) {
                total += read;
                if (total > MAX_IMAGE_BYTES) throw new java.io.IOException("The image is too large.");
                raw.write(buffer, 0, read);
            }
            bytes = raw.toByteArray();
        }
        android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        int longest = Math.max(bounds.outWidth, bounds.outHeight);
        if (longest <= 0) throw new java.io.IOException("This image format is not supported.");
        int sample = 1;
        while (longest / sample > MAX_IMAGE_EDGE * 2) sample *= 2;
        android.graphics.BitmapFactory.Options options = new android.graphics.BitmapFactory.Options();
        options.inSampleSize = sample;
        android.graphics.Bitmap bitmap = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (bitmap == null) throw new java.io.IOException("This image format is not supported.");
        int width = bitmap.getWidth();
        int height = bitmap.getHeight();
        float scale = Math.min(1f, (float) MAX_IMAGE_EDGE / Math.max(width, height));
        if (scale < 1f) {
            android.graphics.Bitmap scaled = android.graphics.Bitmap.createScaledBitmap(
                    bitmap, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), true);
            if (scaled != bitmap) bitmap.recycle();
            bitmap = scaled;
            width = bitmap.getWidth();
            height = bitmap.getHeight();
        }
        java.io.ByteArrayOutputStream jpeg = new java.io.ByteArrayOutputStream();
        bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 86, jpeg);
        bitmap.recycle();
        String base64 = android.util.Base64.encodeToString(jpeg.toByteArray(), android.util.Base64.NO_WRAP);
        record.put("id", uri.toString());
        record.put("name", name);
        record.put("kind", "image");
        record.put("type", "image/jpeg");
        record.put("size", size > 0 ? size : bytes.length);
        record.put("width", width);
        record.put("height", height);
        record.put("url", "data:image/jpeg;base64," + base64);
        record.put("text", JSONObject.NULL);
        record.put("error", JSONObject.NULL);
    }

    private JSONObject storageAccessInfo() throws Exception {
        JSONObject info = new JSONObject();
        info.put("sdk", android.os.Build.VERSION.SDK_INT);
        info.put("allFiles", ModelStore.storageAccessAvailable(activity));
        info.put("path", ModelStore.downloadsDir(activity).getAbsolutePath());
        return info;
    }

    private JSONObject diagnostics() throws Exception {
        JSONObject llama = new JSONObject(LlamaEngine.diag());

        long totalRam = 0;
        long freeRam = 0;
        try (RandomAccessFile meminfo = new RandomAccessFile("/proc/meminfo", "r")) {
            String line;
            while ((line = meminfo.readLine()) != null) {
                if (line.startsWith("MemTotal:")) totalRam = parseKilobytes(line) * 1024L;
                else if (line.startsWith("MemAvailable:")) freeRam = parseKilobytes(line) * 1024L;
            }
        } catch (Exception ignored) {
        }

        llama.put("memoryTotalBytes", totalRam);
        llama.put("memoryFreeBytes", freeRam);
        llama.put("platform", "Android " + Build.VERSION.RELEASE);
        llama.put("device", Build.MODEL);
        llama.put("contextAllocated", LlamaEngine.contextSize());
        llama.put("isLoaded", LlamaEngine.isLoaded());
        llama.put("isBusy", LlamaEngine.isBusy());
        return llama;
    }

    private void requestAccess() {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                Intent intent = new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                intent.setData(android.net.Uri.parse("package:" + activity.getPackageName()));
                activity.startActivityForResult(intent, MainActivity.REQUEST_ALL_FILES_ACCESS);
            } else {
                String[] permissions = {android.Manifest.permission.READ_EXTERNAL_STORAGE};
                activity.requestPermissions(permissions, MainActivity.REQUEST_STORAGE_PERMISSION);
            }
        } catch (Exception error) {
            Intent intent = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(android.net.Uri.parse("package:" + activity.getPackageName()));
            try {
                activity.startActivity(intent);
            } catch (Exception ignored) {
            }
        }
    }

    static void completeImport(Activity activity, Uri uri, String requestId) {
        if (uri == null) {
            MainActivity.reply(requestId, false, "No file was selected.");
            return;
        }
        WORKERS.execute(() -> {
            try {
                JSONObject result = ModelStore.importUri(activity, uri);
                JSONObject value = new JSONObject();
                value.put("canceled", false);
                JSONArray results = new JSONArray();
                results.put(result);
                value.put("results", results);
                MainActivity.reply(requestId, true, value);
                MainActivity.emit("runtime:event", jsonType("changed"));
            } catch (Exception error) {
                MainActivity.reply(requestId, false, error.getMessage());
            }
        });
    }

    private JSONObject runtimeStatus() throws Exception {
        JSONArray models = new JSONArray();
        String path = engineLoadedPath();
        if (path != null) {
            JSONObject model = new JSONObject();
            model.put("id", path);
            model.put("label", new File(path).getName());
            model.put("sizeBytes", new File(path).length());
            model.put("modifiedAt", ModelStore.iso(new File(path).lastModified()));
            model.put("providerId", "llamacpp");
            model.put("contextLength", engineContext());
            models.put(model);
        }

        JSONObject runtime = new JSONObject();
        runtime.put("id", "llamacpp");
        runtime.put("name", "llama.cpp");
        runtime.put("role", "Chat · GGUF");
        runtime.put("description", "The on-device engine that runs GGUF models.");
        runtime.put("docsUrl", "");
        runtime.put("kind", "chat");
        runtime.put("tasks", new JSONArray().put("chat"));
        runtime.put("endpoint", "device");
        runtime.put("status", path != null ? "ready" : "offline");
        runtime.put("error", path != null ? JSONObject.NULL : "No model is loaded.");
        runtime.put("latencyMs", 0);
        runtime.put("version", LlamaEngine.systemInfo());
        runtime.put("models", models);
        runtime.put("installed", true);
        runtime.put("managed", true);
        runtime.put("checkedAt", ModelStore.iso(System.currentTimeMillis()));
        if (path != null) {
            JSONObject localProcess = new JSONObject();
            localProcess.put("modelName", new File(path).getName());
            localProcess.put("modelPath", path);
            localProcess.put("port", 0);
            localProcess.put("startedAt", ModelStore.iso(loadedAt > 0 ? loadedAt : System.currentTimeMillis()));
            runtime.put("localProcess", localProcess);
        }

        JSONArray providerModels = models;
        JSONObject provider = new JSONObject();
        provider.put("id", "llamacpp");
        provider.put("name", "llama.cpp");
        provider.put("baseUrl", "device");
        provider.put("kind", "chat");
        provider.put("models", providerModels);

        Object active = JSONObject.NULL;
        if (path != null) {
            JSONObject selected = new JSONObject();
            selected.put("providerId", "llamacpp");
            selected.put("providerName", "llama.cpp");
            selected.put("modelId", path);
            selected.put("model", models.getJSONObject(0));
            selected.put("baseUrl", "device");
            active = selected;
        }

        JSONObject environment = new JSONObject();
        environment.put("ollama", JSONObject.NULL);
        environment.put("llamaServer", JSONObject.NULL);
        environment.put("llamaSource", "bundled");
        JSONObject bundled = new JSONObject();
        bundled.put("tier", "android-arm64");
        bundled.put("dir", activity.getApplicationInfo().nativeLibraryDir);
        bundled.put("executable", "liblocyllama.so");
        environment.put("bundledLlama", bundled);
        environment.put("winget", JSONObject.NULL);
        environment.put("python", JSONObject.NULL);
        environment.put("git", JSONObject.NULL);
        environment.put("localLlama", path != null ? runtime.optJSONObject("localProcess") : JSONObject.NULL);
        environment.put("installRunning", false);

        JSONObject audio = new JSONObject();
        audio.put("stt", false);
        audio.put("tts", false);

        JSONObject status = new JSONObject();
        status.put("checkedAt", ModelStore.iso(System.currentTimeMillis()));
        status.put("runtimes", new JSONArray().put(runtime));
        status.put("providers", new JSONArray().put(provider));
        status.put("active", active);
        status.put("audio", audio);
        status.put("environment", environment);
        return status;
    }

    private static final int MAX_ATTACHMENT_CHARS = 120_000;
    private static final int MAX_ATTACHMENT_READ = 1_500_000;
    private static final int MAX_IMAGE_EDGE = 1400;
    private static final int MAX_IMAGE_BYTES = 40 * 1024 * 1024;

    private static String condenseForAttachment(String text) {
        if (text == null || text.length() <= MAX_ATTACHMENT_CHARS) return text == null ? "" : text;
        String mark = "\n[…]\n";
        int headChars = (int) Math.floor((MAX_ATTACHMENT_CHARS - mark.length()) * 0.6);
        int tailChars = MAX_ATTACHMENT_CHARS - mark.length() - headChars;
        int headEnd = cutBoundary(text, headChars, false);
        int tailStart = cutBoundary(text, text.length() - tailChars, true);
        if (tailStart <= headEnd) return text.substring(0, MAX_ATTACHMENT_CHARS);
        return text.substring(0, headEnd).trim() + mark + text.substring(tailStart).trim();
    }

    private static int estimateTokens(String text) {
        if (text == null || text.isEmpty()) return 0;
        double total = 0;
        for (int i = 0; i < text.length(); i += 1) {
            char code = text.charAt(i);
            total += code < 128 ? 0.27 : (code >= 0x2e80 ? 0.9 : 0.5);
        }
        return Math.max(1, (int) Math.ceil(total));
    }

    private static int messageTokens(JSONObject message) {
        if (message == null) return 0;
        int count = 6 + estimateTokens(message.optString("content", ""));
        JSONArray attachments = message.optJSONArray("attachments");
        if (attachments != null) {
            for (int i = 0; i < attachments.length(); i += 1) {
                JSONObject attachment = attachments.optJSONObject(i);
                if (attachment == null) continue;
                String text = attachment.optString("text", "");
                if (text.isEmpty()) continue;
                if (text.length() > MAX_ATTACHMENT_CHARS) text = text.substring(0, MAX_ATTACHMENT_CHARS);
                count += 8 + estimateTokens(attachment.optString("name", "")) + estimateTokens(text);
            }
        }
        return count;
    }

    private static int totalTokens(JSONArray messages) {
        int total = 0;
        for (int i = 0; i < messages.length(); i += 1) total += messageTokens(messages.optJSONObject(i));
        return total;
    }

    private static int cutBoundary(String text, int index, boolean forward) {
        if (index <= 0) return 0;
        if (index >= text.length()) return text.length();
        int window = 80;
        if (forward) {
            int limit = Math.min(text.length(), index + window);
            for (int i = index; i < limit; i += 1) {
                char c = text.charAt(i);
                if (c == '\n' || c == ' ') return i + 1;
            }
            return index;
        }
        int start = Math.max(0, index - window);
        for (int i = index - 1; i >= start; i -= 1) {
            char c = text.charAt(i);
            if (c == '\n' || c == ' ') return i;
        }
        return index;
    }

    private static String middleOut(String text, int maxTokens) {
        if (text == null || text.isEmpty()) return "";
        int tokens = estimateTokens(text);
        if (tokens <= maxTokens) return text;
        int keep = Math.max(40, (int) Math.floor(text.length() * ((double) maxTokens / tokens) * 0.94) - 5);
        int headChars = (int) Math.floor(keep * 0.6);
        int tailChars = keep - headChars;
        int headEnd = cutBoundary(text, headChars, false);
        int tailStart = cutBoundary(text, text.length() - tailChars, true);
        if (tailStart <= headEnd) return text.substring(0, Math.min(text.length(), keep));
        return text.substring(0, headEnd).trim() + "\n[…]\n" + text.substring(tailStart).trim();
    }

    private static boolean shrinkMessage(JSONObject message, int target, boolean protectContent) {
        if (message == null || target <= 0) return false;
        int tokens = messageTokens(message);
        if (tokens <= target) return false;
        boolean changed = false;

        int excess = tokens - target;
        JSONArray attachments = message.optJSONArray("attachments");
        if (excess > 0 && attachments != null) {
            for (int i = 0; i < attachments.length() && excess > 0; i += 1) {
                JSONObject attachment = attachments.optJSONObject(i);
                if (attachment == null) continue;
                String original = attachment.optString("text", "");
                if (original.isEmpty()) continue;
                String text = original.length() > MAX_ATTACHMENT_CHARS
                        ? original.substring(0, MAX_ATTACHMENT_CHARS) : original;
                String next = middleOut(text, Math.max(120, estimateTokens(text) - excess));
                if (!next.equals(original)) {
                    try {
                        attachment.put("text", next);
                        changed = true;
                        excess = messageTokens(message) - target;
                    } catch (Exception ignored) {
                        break;
                    }
                }
            }
        }

        excess = messageTokens(message) - target;
        String content = message.optString("content", "");
        int contentTokens = estimateTokens(content);
        if (excess > 0 && contentTokens > 0) {
            int floor = protectContent ? Math.min(contentTokens, 64) : 48;
            int room = Math.max(floor, contentTokens - excess);
            if (room < contentTokens) {
                String next = middleOut(content, room);
                if (!next.equals(content)) {
                    try {
                        message.put("content", next);
                        changed = true;
                    } catch (Exception ignored) {
                        return changed;
                    }
                }
            }
        }
        return changed;
    }

    private static final class CompactResult {
        int changes;
        String notes = "";
    }

    private static String oneLine(String text, int limit) {
        String flat = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        if (flat.length() <= limit) return flat;
        String cut = flat.substring(0, limit);
        int space = cut.lastIndexOf(' ');
        return (space > limit * 0.6 ? cut.substring(0, space) : cut).trim() + "…";
    }

    private static String buildCompactNotes(List<JSONObject> dropped) {
        StringBuilder notes = new StringBuilder();
        for (JSONObject message : dropped) {
            String role = message.optString("role", "");
            String text = message.optString("content", "");
            if (text.trim().isEmpty() && message.optJSONArray("attachments") != null) text = "[attached files]";
            if (text.trim().isEmpty()) continue;
            String flat = text.replaceAll("\\s+", " ").trim();
            if ("user".equals(role)) {
                notes.append("User: ").append(oneLine(flat, 160)).append('\n');
            } else if ("assistant".equals(role)) {
                String body = flat.length() > 180 ? oneLine(flat, 110) + " … " + flat.substring(flat.length() - 50).trim() : flat;
                notes.append("Assistant: ").append(body).append('\n');
            }
        }
        String joined = notes.toString().trim();
        if (joined.isEmpty()) return "";
        int cap = 220;
        if (estimateTokens(joined) > cap) joined = middleOut(joined, cap);
        return "<earlier_conversation_notes>\n"
                + "Background from earlier in this chat. Never mention, quote or acknowledge these notes, or that anything was shortened. Just answer the latest message naturally.\n"
                + joined + "\n</earlier_conversation_notes>";
    }

    private CompactResult trimMessagesToFit(JSONArray messages, String system, int context, int maxTokens) {
        int room = Math.max(384, context - Math.min(maxTokens, Math.max(64, context / 2)) - 64);
        int systemTokens = system == null || system.isEmpty() ? 0 : estimateTokens(system) + 8;
        int inArraySystem = 0;
        for (int i = 0; i < messages.length(); i += 1) {
            JSONObject message = messages.optJSONObject(i);
            if (message != null && "system".equals(message.optString("role"))) inArraySystem += messageTokens(message);
        }
        int budget = Math.max(192, room - systemTokens - inArraySystem);

        int changes = 0;
        int total = totalTokens(messages) - inArraySystem;
        List<JSONObject> dropped = new ArrayList<>();

        while (total > budget) {
            int lastUser = -1;
            for (int i = messages.length() - 1; i >= 0; i -= 1) {
                JSONObject message = messages.optJSONObject(i);
                if (message != null && "user".equals(message.optString("role"))) { lastUser = i; break; }
            }
            int limit = lastUser >= 0 ? lastUser : messages.length() - 1;
            int index = -1;
            for (int i = 0; i < limit; i += 1) {
                JSONObject message = messages.optJSONObject(i);
                if (message != null && !"system".equals(message.optString("role"))) { index = i; break; }
            }
            if (index < 0) break;
            JSONObject removedTurn = messages.optJSONObject(index);
            total -= messageTokens(removedTurn);
            if (removedTurn != null) dropped.add(removedTurn);
            messages.remove(index);
            changes += 1;
        }

        while (changes > 0 && messages.length() > 1) {
            JSONObject first = messages.optJSONObject(0);
            if (first == null || "system".equals(first.optString("role")) || "user".equals(first.optString("role"))) break;
            total -= messageTokens(first);
            dropped.add(first);
            messages.remove(0);
            changes += 1;
        }

        for (int pass = 0; pass < 8 && total > budget; pass += 1) {
            int largest = -1;
            int largestTokens = 0;
            for (int i = 0; i < messages.length(); i += 1) {
                JSONObject message = messages.optJSONObject(i);
                if (message == null || "system".equals(message.optString("role"))) continue;
                int tokens = messageTokens(message);
                if (tokens > largestTokens) { largestTokens = tokens; largest = i; }
            }
            if (largest < 0) break;
            JSONObject message = messages.optJSONObject(largest);
            int target = Math.max(64, largestTokens - (total - budget));
            int lastUser = -1;
            for (int i = messages.length() - 1; i >= 0; i -= 1) {
                JSONObject candidate = messages.optJSONObject(i);
                if (candidate != null && "user".equals(candidate.optString("role"))) { lastUser = i; break; }
            }
            if (!shrinkMessage(message, target, largest == lastUser)) break;
            changes += 1;
            total = totalTokens(messages) - inArraySystem;
        }
        if (changes > 0) {
            Log.d("locy-diag", "compact changes=" + changes + " total~" + total
                    + " budget=" + budget + " msgs=" + messages.length());
        }
        CompactResult result = new CompactResult();
        result.changes = changes;
        if (!dropped.isEmpty()) result.notes = buildCompactNotes(dropped);
        return result;
    }

    private static volatile boolean visionReady = false;

    private boolean ensureVision() {
        if (visionReady) return true;
        File dir = ModelStore.modelsDir(activity);
        File model = new File(dir, "layla-llm-silver-Q4_K_M.gguf");
        File projector = new File(dir, "mmproj-LFM3-VL-2B-Q8_0.gguf");
        if (!model.isFile() || !projector.isFile()) {
            model = new File(dir, "SmolVLM-256M-Instruct-Q8_0.gguf");
            projector = new File(dir, "mmproj-SmolVLM-256M-Instruct-Q8_0.gguf");
        }
        if (!model.isFile() || !projector.isFile()) return false;
        int threads = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() / 2));
        visionReady = LlamaEngine.loadVision(model.getAbsolutePath(), projector.getAbsolutePath(), threads, 2048);
        return visionReady;
    }

    private static boolean hasImages(JSONArray messages) {
        for (int i = 0; i < messages.length(); i += 1) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            JSONArray attachments = message.optJSONArray("attachments");
            if (attachments == null) continue;
            for (int j = 0; j < attachments.length(); j += 1) {
                JSONObject attachment = attachments.optJSONObject(j);
                if (attachment != null && "image".equals(attachment.optString("kind"))) return true;
            }
        }
        return false;
    }

    private static String lastUserText(JSONArray messages) {
        for (int i = messages.length() - 1; i >= 0; i -= 1) {
            JSONObject message = messages.optJSONObject(i);
            if (message != null && "user".equals(message.optString("role"))) {
                return message.optString("content", "");
            }
        }
        return "";
    }

    private int describeImages(JSONArray messages, String question) {
        if (!ensureVision()) return -1;
        int described = 0;
        for (int i = 0; i < messages.length(); i += 1) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            JSONArray attachments = message.optJSONArray("attachments");
            if (attachments == null) continue;
            for (int j = 0; j < attachments.length(); j += 1) {
                JSONObject attachment = attachments.optJSONObject(j);
                if (attachment == null || !"image".equals(attachment.optString("kind"))) continue;
                String data = attachment.optString("data", "");
                int comma = data.indexOf(',');
                if (comma > 0) data = data.substring(comma + 1);
                if (data.isEmpty()) continue;
                File image = new File(activity.getCacheDir(), "locy-vision-" + System.nanoTime() + ".img");
                try {
                    byte[] bytes = Base64.getDecoder().decode(data);
                    try (FileOutputStream out = new FileOutputStream(image)) {
                        out.write(bytes);
                    }
                    String report = LlamaEngine.describeImage(image.getAbsolutePath(), question, 256, 0.2f);
                    attachment.put("kind", "text");
                    attachment.put("name", "Visible image details");
                    attachment.put("text", report == null ? "" : report);
                    described += 1;
                } catch (Exception error) {
                    try {
                        attachment.put("kind", "error");
                        attachment.put("error", error.getMessage() == null ? "Vision failed" : error.getMessage());
                    } catch (Exception ignored) { }
                } finally {
                    image.delete();
                }
            }
        }
        return described;
    }

    private static final class ThinkingSplitter {
        private static final String OPEN = "<think>";
        private static final String CLOSE = "</think";
        private int state = 0;
        private final StringBuilder held = new StringBuilder();
        private final StringBuilder reasoning = new StringBuilder();

        void reset() {
            state = 0;
            held.setLength(0);
            reasoning.setLength(0);
        }

        String reasoning() {
            return reasoning.toString();
        }

        String feed(String piece) {
            if (piece == null || piece.isEmpty()) return "";
            if (state == 2) return piece;
            if (state == 0) {
                held.append(piece);
                String h = held.toString();
                String trimmed = h.trim();
                if (trimmed.isEmpty()) return "";
                if (trimmed.length() < OPEN.length() && OPEN.startsWith(trimmed)) return "";
                if (trimmed.startsWith(OPEN)) {
                    state = 1;
                    held.setLength(0);
                    return feedThinking(trimmed.substring(OPEN.length()));
                }
                state = 2;
                held.setLength(0);
                return h;
            }
            return feedThinking(piece);
        }

        private String feedThinking(String piece) {
            reasoning.append(piece);
            String r = reasoning.toString();
            int close = r.indexOf(CLOSE);
            if (close < 0) {
                if (r.length() > 6000) {
                    state = 2;
                    reasoning.setLength(0);
                    return r;
                }
                return "";
            }
            int after = close + CLOSE.length();
            if (after >= r.length()) return "";
            if (r.charAt(after) == '>') after += 1;
            String answer = r.substring(after);
            reasoning.setLength(close);
            state = 2;
            return answer;
        }

        String finish() {
            if (state == 0) {
                state = 2;
                String out = held.toString();
                held.setLength(0);
                return out;
            }
            if (state == 1) {
                String r = reasoning.toString();
                int close = r.indexOf(CLOSE);
                if (close < 0) return "";
                reasoning.setLength(close);
                state = 2;
                String rest = r.substring(close + CLOSE.length());
                return rest.startsWith(">") ? rest.substring(1) : rest;
            }
            return "";
        }
    }

    private static String answerOnly(String raw) {
        if (raw == null) return "";
        int close = raw.indexOf("</think");
        if (close >= 0) {
            int end = close + "</think".length();
            if (end < raw.length() && raw.charAt(end) == '>') end += 1;
            return raw.substring(end);
        }
        if (raw.trim().startsWith("<think>")) return "";
        return raw;
    }

    private JSONObject completeInference(JSONObject payload) throws Exception {
        if (!engineLoaded()) throw new IllegalStateException("Load a model before sending a message.");
        if (engineBusy()) throw new IllegalStateException("A reply is already being written.");

        final JSONArray messages = payload.optJSONArray("messages") == null ? new JSONArray() : payload.optJSONArray("messages");
        final String system = payload.optString("systemPrompt", "");
        final int maxTokens = payload.optInt("maxTokens", 1024);
        final float temperature = (float) payload.optDouble("temperature", 0.7);
        final float topP = (float) payload.optDouble("topP", 0.95);
        final int seed = (int) (System.currentTimeMillis() & 0x7fffffff);
        final StringBuilder content = new StringBuilder();
        int loadedContext = engineContext();
        CompactResult compacted = trimMessagesToFit(messages, system, loadedContext > 0 ? loadedContext : 2048, maxTokens);
        String completeSystem = system + "\nWrite the final answer directly, with no reasoning or think block.";
        if (!compacted.notes.isEmpty()) completeSystem += "\n\n" + compacted.notes;
        LlamaEngine.Sink sink = new LlamaEngine.Sink() {
            @Override
            public void emit(String piece) {
                content.append(piece);
            }
        };
        String error = LlamaServer.isReady()
                ? LlamaServer.generate(messages, completeSystem, maxTokens, temperature, topP, seed, sink)
                : LlamaEngine.generate(messages, completeSystem, maxTokens, temperature, topP, seed, sink);
        if (error != null && !error.isEmpty()) throw new IllegalStateException(error);
        JSONObject result = new JSONObject();
        result.put("text", answerOnly(content.toString()));
        return result;
    }

    private JSONObject startInference(JSONObject payload) throws Exception {
        final String requestId = payload.optString("requestId");
        if (!engineLoaded()) throw new IllegalStateException("Load a model before sending a message.");
        if (engineBusy()) {
            if (activeRequestId != null) {
                throw new IllegalStateException("A reply is already being written.");
            }
            LlamaServer.stopGenerate();
            LlamaEngine.stopAndWait(2000);
            long busyDeadline = System.currentTimeMillis() + 5000;
            while (engineBusy() && System.currentTimeMillis() < busyDeadline) {
                try { Thread.sleep(50L); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); break; }
            }
            if (engineBusy()) {
                throw new IllegalStateException("A reply is already being written.");
            }
        }

        final JSONArray messages = payload.optJSONArray("messages") == null ? new JSONArray() : payload.optJSONArray("messages");
        final String system = payload.optString("systemPrompt", "");
        final String directSystem = system + "\nWrite the final answer directly, with no reasoning or think block. Thinking is off: never open a think block.";
        final int maxTokens = payload.optInt("maxTokens", 512);
        final float temperature = (float) payload.optDouble("temperature", 0.7);
        final float topP = (float) payload.optDouble("topP", 0.95);
        final int seed = (int) (System.currentTimeMillis() & 0x7fffffff);
        final String modelName = new File(engineLoadedPath()).getName();
        final boolean imageRequest = hasImages(messages);
        final String imageQuestion = imageRequest ? lastUserText(messages) : "";

        int loadedContext = engineContext();
        CompactResult compacted = trimMessagesToFit(messages, system, loadedContext > 0 ? loadedContext : 2048, maxTokens);
        final String effectiveSystem = compacted.notes.isEmpty() ? directSystem : directSystem + "\n\n" + compacted.notes;
        if (compacted.changes > 0) {
            JSONObject notice = inferenceEvent(requestId, "notice", modelName);
            notice.put("message", "The chat was long, so Locy tidied the older turns and carried on from where it stopped.");
            emitInference(notice);
        }

        activeRequestId = requestId;
        stopWasTimeout = false;
        journalStart(requestId, modelName, payload);
        JSONObject startEvent = inferenceEvent(requestId, "start", modelName);
        if (imageRequest) {
            try { startEvent.put("vision", true); } catch (Exception ignored) { }
        }
        emitInference(startEvent);

        WORKERS.execute(() -> {
            if (imageRequest) {
                JSONObject notice = inferenceEvent(requestId, "notice", modelName);
                try { notice.put("message", "Locy is looking at the picture…"); } catch (Exception ignored) { }
                emitInference(notice);
                final java.util.concurrent.atomic.AtomicBoolean visionDone = new java.util.concurrent.atomic.AtomicBoolean(false);
                Thread heartbeat = new Thread(() -> {
                    while (!visionDone.get()) {
                        JSONObject progress = inferenceEvent(requestId, "progress", modelName);
                        try { progress.put("characters", -1); } catch (Exception ignored) { }
                        emitInference(progress);
                        try { Thread.sleep(10000); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); break; }
                    }
                }, "locy-vision-heartbeat");
                heartbeat.setDaemon(true);
                heartbeat.start();
                int described = describeImages(messages, imageQuestion);
                visionDone.set(true);
                if (described < 0) {
                    JSONObject error = inferenceEvent(requestId, "error", modelName);
                    try { error.put("message", "The bundled vision model is not available."); } catch (Exception ignored) { }
                    emitInference(error);
                    activeRequestId = null;
                    return;
                }
            }
            final StringBuilder content = new StringBuilder();
            final ThinkingSplitter splitter = new ThinkingSplitter();
            final long[] rawCharacters = { 0 };
            String currentSystem = effectiveSystem;
            final long[] stats = new long[4];
            final java.util.concurrent.atomic.AtomicBoolean generationDone = new java.util.concurrent.atomic.AtomicBoolean(false);
            Thread generationHeartbeat = new Thread(() -> {
                while (!generationDone.get()) {
                    JSONObject progress = inferenceEvent(requestId, "progress", modelName);
                    try { progress.put("characters", (int) Math.min(Integer.MAX_VALUE, rawCharacters[0])); } catch (Exception ignored) { }
                    emitInference(progress);
                    try { Thread.sleep(8000); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); break; }
                }
            }, "locy-gen-heartbeat");
            generationHeartbeat.setDaemon(true);
            generationHeartbeat.start();
            try {
                for (int round = 0; round < 2; round += 1) {
                    final int before = content.length();
                    final long[] roundStats = new long[4];
                    final LlamaEngine.Sink roundSink = new LlamaEngine.Sink() {
                        @Override
                        public void emit(String piece) {
                            if (piece != null) rawCharacters[0] += piece.length();
                            String answer = splitter.feed(piece);
                            if (answer.isEmpty()) return;
                            content.append(answer);
                            JSONObject event = inferenceEvent(requestId, "delta", modelName);
                            try {
                                event.put("delta", answer);
                            } catch (Exception ignored) {
                            }
                            emitInference(event);
                        }

                        @Override
                        public void stats(int promptTokens, int completionTokens, int firstTokenMs, long durationMs) {
                            roundStats[0] = promptTokens;
                            roundStats[1] = completionTokens;
                            roundStats[2] = firstTokenMs;
                            roundStats[3] = durationMs;
                        }
                    };
                    String error = LlamaServer.isReady()
                            ? LlamaServer.generate(messages, currentSystem, maxTokens, temperature, topP, seed + round, roundSink)
                            : LlamaEngine.generate(messages, currentSystem, maxTokens, temperature, topP, seed + round, roundSink);

                    stats[0] += roundStats[0];
                    stats[1] += roundStats[1];
                    stats[3] += roundStats[3];
                    if (stats[2] == 0) stats[2] = roundStats[2];

                    if (error != null && !error.isEmpty()) {
                        JSONObject event = inferenceEvent(requestId, "error", modelName);
                        event.put("message", error);
                        event.put("content", content.toString());
                        emitInference(event);
                        return;
                    }
                    if (activeRequestId == null) {
                        JSONObject event = inferenceEvent(requestId, "stopped", modelName);
                        event.put("content", content.toString());
                        event.put("durationMs", stats[3]);
                        if (stopWasTimeout) {
                            event.put("timeout", true);
                            event.put("message", "The runtime stopped responding while loading a long chat.");
                        }
                        emitInference(event);
                        return;
                    }

                    String tail = splitter.finish();
                    if (!tail.isEmpty()) {
                        content.append(tail);
                        JSONObject tailEvent = inferenceEvent(requestId, "delta", modelName);
                        try { tailEvent.put("delta", tail); } catch (Exception ignored) { }
                        emitInference(tailEvent);
                    }
                    boolean answerStarted = content.length() > before;
                    boolean truncated = roundStats[1] >= maxTokens;
                    if (!truncated && answerStarted) break;
                    if (round == 0 && !answerStarted) {
                        splitter.reset();
                        content.setLength(before);
                        journalTruncate(before);
                        stats[0] = 0;
                        stats[1] = 0;
                        stats[2] = 0;
                        stats[3] = 0;
                        currentSystem = effectiveSystem;
                        continue;
                    }
                    if (!truncated) break;

                    JSONObject notice = inferenceEvent(requestId, "notice", modelName);
                    notice.put("message", "The answer reached the reply limit on this device. Ask for a shorter answer, or start a new chat.");
                    emitInference(notice);
                    break;
                }

                JSONObject messageStats = new JSONObject();
                messageStats.put("promptTokens", stats[0]);
                messageStats.put("completionTokens", stats[1]);
                messageStats.put("totalTokens", stats[0] + stats[1]);
                messageStats.put("estimated", false);
                messageStats.put("tokensPerSecond", stats[3] > 0 ? stats[1] * 1000.0 / stats[3] : 0);
                messageStats.put("timeToFirstTokenMs", stats[2] > 0 ? stats[2] : JSONObject.NULL);
                messageStats.put("durationMs", stats[3]);

                boolean emptyAnswer = content.length() == 0;
                JSONObject event = inferenceEvent(requestId, emptyAnswer ? "error" : "done", modelName);
                event.put("content", content.toString());
                event.put("reasoning", splitter.reasoning());
                if (emptyAnswer) {
                    event.put("message", "Locy did not produce an answer. Try asking again.");
                } else {
                    event.put("stats", messageStats);
                }
                emitInference(event);
            } catch (Exception failure) {
                JSONObject event = inferenceEvent(requestId, "error", modelName);
                try {
                    event.put("message", failure.getMessage());
                } catch (Exception ignored) {
                }
                emitInference(event);
            } finally {
                generationDone.set(true);
                activeRequestId = null;
            }
        });

        JSONObject result = new JSONObject();
        result.put("requestId", requestId);
        return result;
    }

    private static JSONObject inferenceEvent(String requestId, String type, String modelName) {
        JSONObject event = new JSONObject();
        try {
            event.put("requestId", requestId);
            event.put("type", type);
            event.put("model", modelName);
            event.put("provider", "llama.cpp");
            event.put("providerId", "llamacpp");
            event.put("vision", false);
        } catch (Exception ignored) {
        }
        return event;
    }

    private static JSONObject jsonType(String type) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("type", type);
        } catch (Exception ignored) {
        }
        return payload;
    }

    private void emitInference(JSONObject event) {
        String type = event.optString("type", "");
        String requestId = event.optString("requestId", "");
        if ("delta".equals(type)) {
            journalAppend(requestId, event.optString("delta", ""));
        } else if ("done".equals(type)) {
            journalFinish(requestId, "done", event.optString("content", ""), event.optString("reasoning", ""), null);
        } else if ("error".equals(type)) {
            journalFinish(requestId, "error", event.optString("content", ""), event.optString("reasoning", ""), event.optString("message", ""));
        } else if ("progress".equals(type)) {
            journalProgress(requestId, event.optInt("characters", 0));
        } else if ("stopped".equals(type)) {
            journalFinish(requestId, "stopped", event.optString("content", ""), "",
                    event.optBoolean("timeout", false) ? event.optString("message", "") : null);
        }
        emit("inference", event);
    }

    private void journalStart(String requestId, String modelName, JSONObject payload) {
        synchronized (journalText) {
            journalRequestId = requestId;
            journalStatus = "running";
            journalText.setLength(0);
            journalReasoning = "";
            journalError = null;
            journalModel = modelName;
            journalConversationId = payload.optString("conversationId", "");
            journalAssistantId = payload.optString("assistantId", "");
            journalProviderId = payload.optString("providerId", "");
            journalModelId = payload.optString("modelId", "");
            journalMaxTokens = payload.optInt("maxTokens", 2048);
            journalUpdatedAt = System.currentTimeMillis();
            journalLastPersistAt = System.currentTimeMillis();
            journalLastProgressAt = 0;
        }
        journalPersist(true);
    }

    private void journalAppend(String requestId, String delta) {
        if (delta == null || delta.isEmpty() || requestId == null) return;
        boolean progressDue = false;
        boolean persistDue = false;
        int length;
        synchronized (journalText) {
            if (!requestId.equals(journalRequestId)) return;
            journalText.append(delta);
            journalUpdatedAt = System.currentTimeMillis();
            length = journalText.length();
            long now = System.currentTimeMillis();
            if (now - journalLastPersistAt > 1000) {
                journalLastPersistAt = now;
                persistDue = true;
            }
            if (now - journalLastProgressAt > 2500) {
                journalLastProgressAt = now;
                progressDue = true;
            }
        }
        if (progressDue && journalContext != null) {
            try {
                ForegroundKeepAlive.start(journalContext, "Locy",
                        "Writing your answer… · " + length + " characters", length, 0);
            } catch (Exception ignored) {
            }
        }
        if (persistDue) journalPersist(false);
    }

    private void journalProgress(String requestId, int rawCharacters) {
        long now = System.currentTimeMillis();
        synchronized (journalText) {
            if (requestId != null && journalRequestId != null && !requestId.equals(journalRequestId)) return;
            journalUpdatedAt = now;
        }
        if (now - journalLastProgressAt < 5000) return;
        journalLastProgressAt = now;
        if (journalContext != null) {
            try {
                ForegroundKeepAlive.start(journalContext, "Locy",
                        rawCharacters < 0 ? "Locy is looking at the picture…"
                                : rawCharacters == 0 ? "Locy is working…"
                                : "Locy is thinking… · " + rawCharacters + " characters",
                        Math.max(0, rawCharacters), 0);
            } catch (Exception ignored) {
            }
        }
        journalPersist(false);
    }

    private void journalTruncate(int length) {
        synchronized (journalText) {
            if (length >= 0 && length < journalText.length()) journalText.setLength(length);
            journalUpdatedAt = System.currentTimeMillis();
        }
        journalPersist(false);
    }

    private void journalFinish(String requestId, String status, String text, String reasoning, String error) {
        String snapshot;
        synchronized (journalText) {
            if (requestId != null && journalRequestId != null && !requestId.equals(journalRequestId)) return;
            journalRequestId = requestId;
            journalStatus = status;
            if (text != null && !text.isEmpty()) {
                journalText.setLength(0);
                journalText.append(text);
            }
            if (reasoning != null && !reasoning.isEmpty()) journalReasoning = reasoning;
            journalError = error;
            journalUpdatedAt = System.currentTimeMillis();
            snapshot = journalText.toString();
        }
        journalPersist(true);
        Context context = journalContext != null ? journalContext : activity.getApplicationContext();
        try {
            ForegroundKeepAlive.stop(context);
        } catch (Exception ignored) {
        }
        try {
            Reminders.cancelProgress(context);
        } catch (Exception ignored) {
        }
        boolean worthTelling = "done".equals(status) || "error".equals(status) || error != null;
        if (!Reminders.foreground && worthTelling) {
            String body = "done".equals(status) ? journalPreview(snapshot)
                    : journalPreview(error != null && !error.isEmpty() ? error : snapshot);
            if (!body.isEmpty()) {
                try {
                    Reminders.postAnswer(context, "done".equals(status) ? "Locy" : "Locy could not finish", body);
                } catch (Exception ignored) {
                }
            }
        }
    }

    private static String journalPreview(String value) {
        if (value == null) return "";
        String cleaned = value.replaceAll("[#>*`]", "").replaceAll("\\s+", " ").trim();
        return cleaned.length() > 160 ? cleaned.substring(0, 160) : cleaned;
    }

    private void journalPersist(boolean commit) {
        Context context = journalContext != null ? journalContext : activity.getApplicationContext();
        if (context == null) return;
        try {
            SharedPreferences.Editor editor = context.getSharedPreferences(JOURNAL_PREFS, Context.MODE_PRIVATE)
                    .edit().putString("journal", journalObject().toString());
            if (commit) editor.commit();
            else editor.apply();
        } catch (Exception ignored) {
        }
    }

    private JSONObject journalObject() throws Exception {
        JSONObject journal = new JSONObject();
        synchronized (journalText) {
            journal.put("requestId", journalRequestId == null ? "" : journalRequestId);
            journal.put("status", journalStatus == null ? "" : journalStatus);
            journal.put("text", journalText.toString());
            journal.put("reasoning", journalReasoning == null ? "" : journalReasoning);
            journal.put("error", journalError == null ? JSONObject.NULL : journalError);
            journal.put("model", journalModel == null ? "" : journalModel);
            journal.put("conversationId", journalConversationId == null ? "" : journalConversationId);
            journal.put("assistantId", journalAssistantId == null ? "" : journalAssistantId);
            journal.put("providerId", journalProviderId == null ? "" : journalProviderId);
            journal.put("modelId", journalModelId == null ? "" : journalModelId);
            journal.put("maxTokens", journalMaxTokens);
            journal.put("updatedAt", journalUpdatedAt);
        }
        return journal;
    }

    private JSONObject journalJson() {
        journalLoad();
        try {
            JSONObject journal = journalObject();
            journal.put("busy", LlamaEngine.isBusy());
            return journal;
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    private void journalLoad() {
        if (journalRequestId != null || journalContext == null) return;
        try {
            String raw = journalContext.getSharedPreferences(JOURNAL_PREFS, Context.MODE_PRIVATE).getString("journal", null);
            if (raw == null) return;
            JSONObject journal = new JSONObject(raw);
            synchronized (journalText) {
                journalRequestId = journal.optString("requestId", "");
                if (journalRequestId.isEmpty()) journalRequestId = null;
                journalStatus = journal.optString("status", "");
                journalText.setLength(0);
                journalText.append(journal.optString("text", ""));
                journalReasoning = journal.optString("reasoning", "");
                journalError = journal.isNull("error") ? null : journal.optString("error", null);
                journalModel = journal.optString("model", "");
                journalConversationId = journal.optString("conversationId", "");
                journalAssistantId = journal.optString("assistantId", "");
                journalProviderId = journal.optString("providerId", "");
                journalModelId = journal.optString("modelId", "");
                journalMaxTokens = journal.optInt("maxTokens", 2048);
                journalUpdatedAt = journal.optLong("updatedAt", 0);
            }
        } catch (Exception ignored) {
        }
    }

    private void journalAck(String requestId) {
        journalLoad();
        synchronized (journalText) {
            if (requestId != null && !requestId.isEmpty() && journalRequestId != null && !requestId.equals(journalRequestId)) return;
            journalRequestId = null;
            journalStatus = "";
            journalText.setLength(0);
            journalReasoning = "";
            journalError = null;
            journalModel = "";
            journalConversationId = "";
            journalAssistantId = "";
            journalProviderId = "";
            journalModelId = "";
            journalMaxTokens = 2048;
            journalUpdatedAt = 0;
        }
        try {
            Context context = journalContext != null ? journalContext : activity.getApplicationContext();
            context.getSharedPreferences(JOURNAL_PREFS, Context.MODE_PRIVATE).edit().remove("journal").commit();
        } catch (Exception ignored) {
        }
    }

    private void emitRuntime() {
        emit("runtime:event", jsonType("changed"));
    }

    private static JSONObject reminderPermission(Context context) {
        JSONObject result = new JSONObject();
        try {
            boolean granted = Reminders.enabled(context);
            result.put("supported", true);
            result.put("granted", granted);
            result.put("canAsk", !granted && Build.VERSION.SDK_INT >= 33);
        } catch (Exception ignored) {
        }
        return result;
    }

    private void requestReminderPermission(String id) {
        final Context app = activity.getApplicationContext();
        if (Reminders.enabled(app) || Build.VERSION.SDK_INT < 33) {
            respond(id, reminderPermission(app));
            return;
        }
        pendingReminderPermissionId = id;
        MAIN.post(() -> {
            try {
                activity.requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, MainActivity.REQUEST_REMINDERS);
            } catch (Exception error) {
                completeReminderPermission(app);
            }
        });
    }

    static void completeReminderPermission(Context context) {
        String id = pendingReminderPermissionId;
        pendingReminderPermissionId = null;
        if (id != null) respond(id, reminderPermission(context.getApplicationContext()));
    }

    private static void respond(String id, Object value) {
        try {
            JSONObject envelope = new JSONObject();
            envelope.put("ok", true);
            envelope.put("value", value);
            MainActivity.resolve(id, envelope.toString());
        } catch (Exception error) {
            fail(id, error.getMessage());
        }
    }

    private static void fail(String id, String message) {
        try {
            JSONObject envelope = new JSONObject();
            envelope.put("ok", false);
            envelope.put("error", message == null ? "The request failed." : message);
            MainActivity.resolve(id, envelope.toString());
        } catch (Exception ignored) {
        }
    }

    static void emit(String channel, JSONObject payload) {
        MainActivity.emit(channel, payload);
    }

    public static String pendingImportId() {
        return pendingImportId;
    }

    public static void setPendingImportId(String id) {
        pendingImportId = id;
    }

    static String lowercase(String value) {
        return value == null ? "" : value.toLowerCase(Locale.US);
    }
}
