// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

public final class Downloader {

    private static final String PREFS = "locy_downloads";
    private static final String KEY = "items";

    public static final class Item {
        String id;
        String filename;
        String repoId;
        String sourceUrl;
        String destination;
        long totalBytes;
        long receivedBytes;
        String status = "queued";
        String error;
        String createdAt = ModelStore.iso(System.currentTimeMillis());
        String completedAt;
        double speed;
        String kind = "model";
        boolean gated;
        boolean paused;
        boolean waitingNetwork;
        int retryCount;
        long nextRetryAt;
        String sha256;
        boolean cancelled;

        JSONObject toJson() throws Exception {
            JSONObject json = new JSONObject();
            json.put("id", id);
            json.put("filename", filename);
            json.put("repoId", repoId == null ? JSONObject.NULL : repoId);
            json.put("sourceUrl", sourceUrl);
            json.put("destination", destination);
            json.put("totalBytes", totalBytes);
            json.put("receivedBytes", receivedBytes);
            json.put("status", status);
            json.put("error", error == null ? JSONObject.NULL : error);
            json.put("createdAt", createdAt);
            json.put("completedAt", completedAt == null ? JSONObject.NULL : completedAt);
            json.put("speedBytesPerSecond", speed);
            json.put("kind", kind);
            json.put("gated", gated);
            json.put("waitingNetwork", waitingNetwork);
            json.put("retryCount", retryCount);
            json.put("nextRetryAt", nextRetryAt);
            json.put("sha256", sha256 == null ? JSONObject.NULL : sha256);
            json.put("etaSeconds", speed > 1 ? Math.max(0, (totalBytes - receivedBytes) / speed) : JSONObject.NULL);
            return json;
        }

        static Item fromJson(JSONObject json) {
            Item item = new Item();
            item.id = json.optString("id");
            item.filename = json.optString("filename");
            item.repoId = json.isNull("repoId") ? null : json.optString("repoId");
            item.sourceUrl = json.optString("sourceUrl");
            item.destination = json.optString("destination");
            item.totalBytes = json.optLong("totalBytes");
            item.receivedBytes = json.optLong("receivedBytes");
            item.status = json.optString("status", "queued");
            item.error = json.isNull("error") ? null : json.optString("error");
            item.createdAt = json.optString("createdAt");
            item.completedAt = json.isNull("completedAt") ? null : json.optString("completedAt");
            item.kind = json.optString("kind", "model");
            item.gated = json.optBoolean("gated");
            item.waitingNetwork = json.optBoolean("waitingNetwork");
            item.retryCount = json.optInt("retryCount", 0);
            item.nextRetryAt = json.optLong("nextRetryAt", 0);
            item.sha256 = json.isNull("sha256") ? null : json.optString("sha256");
            return item;
        }
    }

    private static Downloader instance;

    private final Context context;
    private final List<Item> items = new ArrayList<>();
    private final AtomicBoolean workerRunning = new AtomicBoolean(false);
    private final android.os.Handler retryHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private volatile String pauseId;
    private volatile String cancelId;
    private android.net.ConnectivityManager network;
    private android.net.ConnectivityManager.NetworkCallback networkCallback;

    public static synchronized Downloader get(Context context) {
        if (instance == null) instance = new Downloader(context.getApplicationContext());
        return instance;
    }

    private Downloader(Context context) {
        this.context = context;
        load();
        watchNetwork();
    }

    public synchronized JSONArray list() {
        JSONArray array = new JSONArray();
        for (Item item : items) {
            try {
                array.put(item.toJson());
            } catch (Exception ignored) {
            }
        }
        return array;
    }

    private static long totalMemoryBytes() {
        try {
            android.app.ActivityManager manager =
                    (android.app.ActivityManager) LocyApplication.instance.getSystemService(Context.ACTIVITY_SERVICE);
            if (manager == null) return 0;
            android.app.ActivityManager.MemoryInfo info = new android.app.ActivityManager.MemoryInfo();
            manager.getMemoryInfo(info);
            return info.totalMem;
        } catch (Exception error) {
            return 0;
        }
    }

    public synchronized JSONArray enqueue(String repoId, JSONArray files) {
        List<Item> created = new ArrayList<>();
        for (int index = 0; index < files.length(); index += 1) {
            JSONObject file = files.optJSONObject(index);
            if (file == null) continue;
            String filename = file.optString("filename");
            if (filename.isEmpty()) continue;
            String base = filename.contains("/") ? filename.substring(filename.lastIndexOf('/') + 1) : filename;
            File destination = new File(ModelStore.downloadsDir(context), base);
            boolean alreadyQueued = false;
            for (Item existingItem : items) {
                String existingStatus = existingItem.status;
                if (existingItem.destination.equals(destination.getAbsolutePath())
                        && !"completed".equals(existingStatus) && !"canceled".equals(existingStatus)
                        && !"failed".equals(existingStatus)) {
                    alreadyQueued = true;
                    break;
                }
            }
            if (alreadyQueued) continue;
            long expectedSize = file.optLong("sizeBytes", 0);
            if (destination.exists() && destination.length() > 0) {
                if (expectedSize > 0 && destination.length() != expectedSize) {
                    destination.delete();
                } else {
                    continue;
                }
            }

            Item item = new Item();
            item.id = UUID.randomUUID().toString();
            item.filename = base;
            item.repoId = repoId;
            String direct = file.optString("url", "");
            item.sourceUrl = direct.isEmpty()
                    ? "https://huggingface.co/" + repoId + "/resolve/main/" + encodePath(filename) + "?download=true"
                    : direct;
            item.destination = destination.getAbsolutePath();
            item.totalBytes = file.optLong("sizeBytes", 0);
            String requestedHash = file.optString("sha256", "").trim().toLowerCase(Locale.US);
            item.sha256 = requestedHash.matches("[0-9a-f]{64}") ? requestedHash : null;
            item.status = "queued";
            items.add(0, item);
            created.add(item);
        }
        persist();
        emitList();
        startWorker();
        MainActivity.ensureNotificationPermission();
        JSONArray array = new JSONArray();
        for (Item item : created) {
            try {
                array.put(item.toJson());
            } catch (Exception ignored) {
            }
        }
        return array;
    }

    private static String encodePath(String path) {
        StringBuilder builder = new StringBuilder();
        String[] parts = path.split("/");
        for (int index = 0; index < parts.length; index += 1) {
            if (index > 0) builder.append('/');
            builder.append(android.net.Uri.encode(parts[index]));
        }
        return builder.toString();
    }

    public void pause(String id) {
        pauseId = id;
        synchronized (this) {
            for (Item item : items) {
                if (item.id.equals(id) && "downloading".equals(item.status)) {
                    item.paused = true;
                    item.waitingNetwork = false;
                }
            }
        }
    }

    private void watchNetwork() {
        try {
            network = (android.net.ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (network == null) return;
            android.net.NetworkRequest request = new android.net.NetworkRequest.Builder()
                    .addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            networkCallback = new android.net.ConnectivityManager.NetworkCallback() {
                @Override
                public void onLost(android.net.Network networkLost) {
                    parkWaiting();
                }

                @Override
                public void onUnavailable() {
                    parkWaiting();
                }

                @Override
                public void onAvailable(android.net.Network available) {
                    wakeWaiting();
                }
            };
            network.registerNetworkCallback(request, networkCallback);
        } catch (Exception ignored) {
        }
    }

    public boolean isNetworkAvailable() {
        try {
            if (network == null) {
                network = (android.net.ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            }
            if (network == null) return true;
            android.net.Network active = network.getActiveNetwork();
            if (active == null) return false;
            android.net.NetworkCapabilities caps = network.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception error) {
            return true;
        }
    }

    private void parkWaiting() {
        synchronized (this) {
            boolean touched = false;
            for (Item item : items) {
                if ("downloading".equals(item.status) || "queued".equals(item.status)) {
                    item.waitingNetwork = true;
                    item.paused = true;
                    if ("downloading".equals(item.status)) item.status = "paused";
                    touched = true;
                }
            }
            if (!touched) return;
        }
        persist();
        emitList();
    }

    private void wakeWaiting() {
        synchronized (this) {
            boolean touched = false;
            for (Item item : items) {
                if (item.waitingNetwork && ("paused".equals(item.status) || "queued".equals(item.status))) {
                    item.waitingNetwork = false;
                    item.paused = false;
                    item.status = "queued";
                    item.error = null;
                    touched = true;
                }
            }
            if (!touched) return;
        }
        persist();
        emitList();
        startWorker();
    }

    public void resumeAfterRestart() {
        if (!isNetworkAvailable()) return;
        wakeWaiting();
        startWorker();
    }

    public void resume(String id) {
        synchronized (this) {
            for (Item item : items) {
                if (item.id.equals(id) && ("paused".equals(item.status) || "interrupted".equals(item.status) || "failed".equals(item.status))) {
                    item.status = "queued";
                    item.paused = false;
                    item.error = null;
                    item.nextRetryAt = 0;
                    item.retryCount = 0;
                }
            }
        }
        persist();
        emitList();
        startWorker();
    }

    public void cancel(String id) {
        cancelId = id;
        synchronized (this) {
            for (Item item : items) {
                if (!item.id.equals(id)) continue;
                item.status = "canceled";
                item.paused = true;
                item.cancelled = true;
                deletePartial(item);
            }
        }
        persist();
        emitList();
    }

    public void remove(String id) {
        synchronized (this) {
            items.removeIf(item -> item.id.equals(id));
        }
        persist();
        emitList();
    }

    public void pauseAll() {
        synchronized (this) {
            for (Item item : items) {
                if ("downloading".equals(item.status) || "queued".equals(item.status)) {
                    item.paused = true;
                    item.waitingNetwork = false;
                    if ("queued".equals(item.status)) item.status = "paused";
                }
            }
        }
        persist();
        emitList();
    }

    public void resumeAll() {
        synchronized (this) {
            for (Item item : items) {
                if ("paused".equals(item.status) || "interrupted".equals(item.status) || "failed".equals(item.status)) {
                    item.status = "queued";
                    item.paused = false;
                    item.error = null;
                    item.nextRetryAt = 0;
                    item.retryCount = 0;
                }
            }
        }
        persist();
        emitList();
        startWorker();
    }

    public void clearCompleted() {
        synchronized (this) {
            items.removeIf(item -> "completed".equals(item.status) || "canceled".equals(item.status));
        }
        persist();
        emitList();
    }

    private void deletePartial(Item item) {
        File partial = new File(item.destination + ".part");
        if (partial.exists()) partial.delete();
    }

    private synchronized void load() {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY, null);
        if (raw == null) return;
        try {
            JSONArray array = new JSONArray(raw);
            for (int index = 0; index < array.length(); index += 1) {
                Item item = Item.fromJson(array.getJSONObject(index));
                if ("downloading".equals(item.status)) item.status = "interrupted";
                items.add(item);
            }
        } catch (Exception ignored) {
        }
    }

    private synchronized void persist() {
        try {
            JSONArray array = new JSONArray();
            for (Item item : items) array.put(item.toJson());
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, array.toString()).apply();
        } catch (Exception ignored) {
        }
        syncService();
    }

    private void syncService() {
        int active = 0;
        long received = 0;
        long total = 0;
        String name = null;
        boolean unknown = false;
        boolean offline = !isNetworkAvailable();
        for (Item item : items) {
            if (!"queued".equals(item.status) && !"downloading".equals(item.status) && !"interrupted".equals(item.status)) continue;
            active += 1;
            if (name == null) name = item.filename;
            received += item.receivedBytes;
            total += item.totalBytes;
            if (item.totalBytes <= 0) unknown = true;
        }
        if (active == 0) {
            DownloadService.stop(context);
            return;
        }
        int percent = total > 0 ? (int) Math.max(0, Math.min(100, (received * 100) / total)) : 0;
        String title = active == 1
                ? context.getString(R.string.download_title_one, name)
                : context.getString(R.string.download_title_many, active);
        String text;
        if (offline) {
            text = context.getString(R.string.download_waiting_network);
        } else if (total > 0) {
            text = context.getString(R.string.download_progress, humanBytes(received), humanBytes(total), percent);
        } else {
            text = context.getString(R.string.download_starting);
        }
        DownloadService.push(context, title, text, percent, unknown || total <= 0);
    }

    private static String humanBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        double value = bytes / 1024.0;
        String[] units = { "KB", "MB", "GB", "TB" };
        int unit = 0;
        while (value >= 1024 && unit < units.length - 1) {
            value /= 1024;
            unit += 1;
        }
        return String.format(Locale.US, value >= 100 ? "%.0f %s" : "%.1f %s", value, units[unit]);
    }

    private void emitList() {
        MainActivity.emit("downloads:event", new JSONObject());
    }

    private void emit(Item item, String type) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("type", type);
            payload.put("item", item.toJson());
            MainActivity.emit("downloads:event", payload);
        } catch (Exception ignored) {
        }
    }

    private void startWorker() {
        if (workerRunning.getAndSet(true)) return;
        Thread thread = new Thread(() -> {
            try {
                while (true) {
                    Item next = null;
                    long now = System.currentTimeMillis();
                    boolean online = isNetworkAvailable();
                    synchronized (this) {
                        if (online) {
                            for (Item item : items) {
                                if (item.paused || item.waitingNetwork) continue;
                                if ("queued".equals(item.status)) {
                                    next = item;
                                    break;
                                }
                                if ("interrupted".equals(item.status) && item.nextRetryAt <= now) {
                                    next = item;
                                    break;
                                }
                            }
                        }
                    }
                    if (next == null) break;
                    run(next);
                }
            } finally {
                workerRunning.set(false);
                if (hasRunnable()) startWorker();
            }
        }, "locy-downloader");
        thread.setDaemon(true);
        thread.start();
    }

    private boolean hasRunnable() {
        long now = System.currentTimeMillis();
        synchronized (this) {
            for (Item item : items) {
                if (item.paused || item.waitingNetwork || item.cancelled) continue;
                if ("queued".equals(item.status)) return true;
                if ("interrupted".equals(item.status) && item.nextRetryAt <= now) return true;
            }
            return false;
        }
    }

    private HttpURLConnection openConnection(String url, long existing) throws Exception {
        String current = url;
        for (int hop = 0; hop <= 6; hop += 1) {
            HttpURLConnection connection = (HttpURLConnection) new URL(current).openConnection();
            connection.setRequestProperty("User-Agent", "LOCY/1.0 (Android)");
            connection.setConnectTimeout(25_000);
            connection.setReadTimeout(30_000);
            connection.setInstanceFollowRedirects(false);
            if (existing > 0) connection.setRequestProperty("Range", "bytes=" + existing + "-");
            int code = connection.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (location == null || location.isEmpty() || hop == 6) {
                    throw new java.io.IOException("The download server returned HTTP " + code + ".");
                }
                current = new URL(new URL(current), location).toString();
                continue;
            }
            return connection;
        }
        throw new java.io.IOException("Too many redirects from the download server.");
    }

    private static String toHex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) builder.append(String.format(Locale.US, "%02x", value & 0xff));
        return builder.toString();
    }

    private void run(Item item) {
        item.status = "downloading";
        item.paused = false;
        item.cancelled = false;
        emit(item, "update");
        HttpURLConnection connection = null;
        File partial = new File(item.destination + ".part");
        File destination = new File(item.destination);
        long existing = partial.exists() ? partial.length() : 0;

        try {
            connection = openConnection(item.sourceUrl, existing);

            int code = connection.getResponseCode();
            if (code == 416) {
                existing = 0;
                connection.disconnect();
                connection = openConnection(item.sourceUrl, 0);
                code = connection.getResponseCode();
            }
            if (code == 401 || code == 403) {
                throw new IllegalStateException("This model is gated. It cannot be downloaded without a Hugging Face token.");
            }
            if (code != 200 && code != 206) {
                throw new java.io.IOException("The download server returned HTTP " + code + ".");
            }
            if (code == 200) {
                existing = 0;
                if (partial.exists() && !partial.delete()) throw new IllegalStateException("The partial file could not be reset.");
            }

            long length = connection.getContentLengthLong();
            final boolean exactLength = length > 0;
            long total = length > 0 ? existing + length : item.totalBytes;
            if (total > 0) item.totalBytes = total;
            item.receivedBytes = existing;

            java.security.MessageDigest digest = null;
            if (item.sha256 != null && item.sha256.matches("[0-9a-f]{64}")) {
                digest = java.security.MessageDigest.getInstance("SHA-256");
                if (existing > 0 && partial.exists()) {
                    try (InputStream prefix = new java.io.FileInputStream(partial)) {
                        byte[] head = new byte[128 * 1024];
                        int count;
                        while ((count = prefix.read(head)) > 0) digest.update(head, 0, count);
                    }
                }
            }

            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(partial, existing > 0)) {
                byte[] buffer = new byte[128 * 1024];
                long lastEmit = 0;
                long windowBytes = 0;
                long windowStart = System.currentTimeMillis();
                int read;
                while ((read = input.read(buffer)) > 0) {
                    if (item.cancelled || item.id.equals(cancelId)) {
                        cancelId = null;
                        item.status = "canceled";
                        deletePartial(item);
                        persist();
                        emit(item, "removed");
                        return;
                    }
                    if (item.id.equals(pauseId) || item.paused) {
                        pauseId = null;
                        item.paused = true;
                        item.status = "paused";
                        persist();
                        emit(item, "update");
                        return;
                    }
                    output.write(buffer, 0, read);
                    if (digest != null) digest.update(buffer, 0, read);
                    item.receivedBytes += read;
                    windowBytes += read;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 300) {
                        double elapsed = (now - windowStart) / 1000.0;
                        if (elapsed > 0.3) {
                            double instant = windowBytes / elapsed;
                            item.speed = item.speed > 0 ? item.speed * 0.6 + instant * 0.4 : instant;
                            windowBytes = 0;
                            windowStart = now;
                        }
                        lastEmit = now;
                        persist();
                        emit(item, "update");
                    }
                }
            }

            long partialLength = partial.exists() ? partial.length() : 0;
            if (exactLength && item.totalBytes > 0 && partialLength < item.totalBytes) {
                throw new java.io.IOException("The connection closed early (" + partialLength + " of " + item.totalBytes + " bytes).");
            }
            if (digest != null && !toHex(digest.digest()).equals(item.sha256)) {
                partial.delete();
                throw new IllegalStateException("The download failed its integrity check and was deleted. Try again.");
            }
            if (destination.getName().toLowerCase().endsWith(".gguf") && !ModelStore.looksLikeGguf(partial)) {
                partial.delete();
                throw new IllegalStateException("The downloaded file is not a valid GGUF model.");
            }

            if (destination.exists() && !destination.delete()) {
                throw new IllegalStateException("The existing model file could not be replaced.");
            }
            if (!partial.renameTo(destination)) throw new IllegalStateException("The downloaded model could not be moved into place.");

            item.receivedBytes = destination.length();
            item.totalBytes = Math.max(item.totalBytes, item.receivedBytes);
            item.speed = 0;
            item.retryCount = 0;
            item.nextRetryAt = 0;
            item.waitingNetwork = false;
            item.status = "completed";
            item.completedAt = ModelStore.iso(System.currentTimeMillis());
            persist();
            autoLoad(item);
            DownloadService.notifyDone(context, item.filename);
            emit(item, "completed");
            MainActivity.emit("runtime:event", jsonOf("changed"));
        } catch (Exception error) {
            if (item.paused || item.waitingNetwork) {
                item.status = "paused";
                item.speed = 0;
                persist();
                emit(item, "update");
            } else if (isRetryable(error) && item.retryCount < 5) {
                item.retryCount += 1;
                long backoffMs = Math.min(120_000L, 8_000L * (1L << Math.min(item.retryCount, 4)));
                item.nextRetryAt = System.currentTimeMillis() + backoffMs;
                item.status = "interrupted";
                item.speed = 0;
                item.error = error.getMessage() == null ? error.toString() : error.getMessage();
                persist();
                emit(item, "update");
                retryHandler.postDelayed(() -> startWorker(), backoffMs);
            } else {
                item.status = "failed";
                item.speed = 0;
                item.error = error.getMessage() == null ? error.toString() : error.getMessage();
                persist();
                emit(item, "update");
            }
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static boolean isRetryable(Exception error) {
        if (error instanceof java.net.SocketTimeoutException) return true;
        if (error instanceof java.net.UnknownHostException) return true;
        if (error instanceof java.net.ConnectException) return true;
        if (error instanceof java.net.SocketException) return true;
        if (error instanceof java.io.EOFException) return true;
        if (error instanceof java.io.IOException) {
            String message = error.getMessage() == null ? "" : error.getMessage();
            return message.matches("(?i).*(timed out|timeout|reset|unreachable|network|connection|failed|http\\s*\\d{3}).*");
        }
        return false;
    }

    private void autoLoad(Item item) {
        String name = item.filename == null ? "" : item.filename.toLowerCase(Locale.US);
        if (!name.endsWith(".gguf") || name.contains("mmproj")) return;
        if (LlamaEngine.loadedPath() != null) return;
        File file = new File(item.destination);
        if (!file.isFile() || file.length() == 0) return;
        loadQuietly(file);
    }

    private void loadQuietly(File file) {
        try {
            int cores = Runtime.getRuntime().availableProcessors();
            int threads = Math.max(2, Math.min(4, cores - 1));
            LlamaEngine.load(file.getAbsolutePath(), threads, 2048);
            MainActivity.emit("runtime:event", jsonOf("changed"));
        } catch (Exception ignored) {
        }
    }

    private static JSONObject jsonOf(String type) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("type", type);
        } catch (Exception ignored) {
        }
        return payload;
    }

    public static String humanStatus(String status) {
        return status == null ? "queued" : status.toLowerCase(Locale.US);
    }
}
