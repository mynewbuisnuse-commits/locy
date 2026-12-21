// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

final class LlamaServer {

    private static final String TAG = "locy-server";
    private static final String BINARY = "liblocysrv.so";
    private static final long HEALTH_TIMEOUT_MS = 240_000;

    private static volatile Process process;
    private static volatile Thread logThread;
    private static volatile int port = -1;
    private static volatile String loadedPath;
    private static volatile int contextSize;
    private static volatile String modelId = "locy";
    private static final AtomicBoolean busy = new AtomicBoolean(false);
    private static volatile boolean stopRequested;
    private static volatile HttpURLConnection activeConn;
    private static final java.util.ArrayDeque<String> logTail = new java.util.ArrayDeque<>();
    private static volatile File activePidFile;

    private LlamaServer() {
    }

    static File binary(Context context) {
        try {
            String dir = context.getApplicationInfo().nativeLibraryDir;
            if (dir == null || dir.isEmpty()) return null;
            File file = new File(dir, BINARY);
            return file.isFile() ? file : null;
        } catch (Exception error) {
            return null;
        }
    }

    static boolean binaryPresent(Context context) {
        return binary(context) != null;
    }

    static synchronized boolean isReady() {
        Process p = process;
        return p != null && p.isAlive() && loadedPath != null && port > 0;
    }

    static boolean isBusy() {
        return busy.get();
    }

    static String loadedPath() {
        return loadedPath;
    }

    static int contextSize() {
        return contextSize;
    }

    static String logTail() {
        synchronized (logTail) {
            return String.join("\n", logTail);
        }
    }

    private static File pidFile(Context context) {
        try {
            return new File(context.getFilesDir(), "locy-server.pid");
        } catch (Exception error) {
            return null;
        }
    }

    static void killStale(Context context) {
        File file = pidFile(context);
        if (file == null || !file.isFile()) return;
        try {
            String pid = new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8).trim();
            if (!pid.isEmpty() && pid.chars().allMatch(Character::isDigit) && isServerPid(pid)) {
                try { new ProcessBuilder("kill", "-9", pid).start().waitFor(); } catch (Exception ignored) {   }
            }
            file.delete();
        } catch (Exception ignored) {
        }
    }

    private static boolean isServerPid(String pid) {
        try {
            byte[] raw = java.nio.file.Files.readAllBytes(new File("/proc/" + pid + "/cmdline").toPath());
            return new String(raw, StandardCharsets.UTF_8).contains(BINARY);
        } catch (Exception error) {
            return false;
        }
    }

    static synchronized boolean start(Context context, String modelPath, int threads, int ctxSize) throws Exception {
        stopInternal();
        killStale(context);
        File bin = binary(context);
        if (bin == null) throw new IllegalStateException("Server binary is not installed in this build.");
        port = pickPort();
        int batchThreads = Math.max(threads, Math.min(6, Runtime.getRuntime().availableProcessors() - 1));

        List<String> cmd = new ArrayList<>();
        cmd.add(bin.getAbsolutePath());
        cmd.add("-m"); cmd.add(modelPath);
        cmd.add("--host"); cmd.add("127.0.0.1");
        cmd.add("--port"); cmd.add(Integer.toString(port));
        cmd.add("-c"); cmd.add(Integer.toString(ctxSize));
        cmd.add("-t"); cmd.add(Integer.toString(threads));
        cmd.add("-tb"); cmd.add(Integer.toString(batchThreads));
        cmd.add("-b"); cmd.add("1024");
        cmd.add("-ub"); cmd.add("256");
        cmd.add("-fa"); cmd.add("on");
        cmd.add("-ctk"); cmd.add("q8_0");
        cmd.add("-ctv"); cmd.add("q8_0");
        cmd.add("--reasoning"); cmd.add("off");
        cmd.add("--no-reasoning-preserve");
        cmd.add("--offline");
        cmd.add("-np"); cmd.add("1");

        ProcessBuilder builder = new ProcessBuilder(cmd);
        String libDir = context.getApplicationInfo().nativeLibraryDir;
        builder.environment().put("LD_LIBRARY_PATH", libDir);
        builder.environment().put("GGML_CPU_ALL_VARIANTS", "0");
        builder.redirectErrorStream(true);
        synchronized (logTail) { logTail.clear(); }
        process = builder.start();
        try {
            File pid = pidFile(context);
            String pidText = findServerPid();
            if (pid != null && pidText != null) {
                java.nio.file.Files.write(pid.toPath(), pidText.getBytes(StandardCharsets.UTF_8));
                activePidFile = pid;
            }
        } catch (Exception ignored) {
        }

        final Process started = process;
        logThread = new Thread(() -> drainLog(started), "locy-server-log");
        logThread.setDaemon(true);
        logThread.start();

        long deadline = System.currentTimeMillis() + HEALTH_TIMEOUT_MS;
        while (System.currentTimeMillis() < deadline) {
            if (!started.isAlive()) {
                throw new IllegalStateException("The local server exited while loading the model. " + tailText());
            }
            if (healthOk()) {
                loadedPath = modelPath;
                contextSize = ctxSize;
                modelId = fetchModelId();
                Log.i(TAG, "ready on port " + port + " model=" + modelId);
                return true;
            }
            Thread.sleep(700);
        }
        throw new IllegalStateException("The local server did not become ready in time. " + tailText());
    }

    private static String findServerPid() {
        try {
            Process pg = new ProcessBuilder("pgrep", "-f", "liblocysrv.so").start();
            String found = null;
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(pg.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    line = line.trim();
                    if (!line.isEmpty()) { found = line; break; }
                }
            }
            pg.waitFor();
            return found;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String tailText() {
        String tail = logTail();
        return tail.isEmpty() ? "" : ("Log tail: " + tail.substring(Math.max(0, tail.length() - 300)));
    }

    private static void drainLog(Process p) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                synchronized (logTail) {
                    logTail.addLast(line);
                    while (logTail.size() > 40) logTail.removeFirst();
                }
            }
        } catch (Exception ignored) {
        }
    }

    private static int pickPort() throws Exception {
        for (int candidate = 18123; candidate < 18140; candidate++) {
            try (ServerSocket socket = new ServerSocket()) {
                socket.setReuseAddress(false);
                socket.bind(new InetSocketAddress("127.0.0.1", candidate));
                return candidate;
            } catch (Exception ignored) {
            }
        }
        try (ServerSocket socket = new ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1"))) {
            return socket.getLocalPort();
        }
    }

    private static boolean healthOk() {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/health").openConnection();
            conn.setConnectTimeout(2000);
            conn.setReadTimeout(2000);
            conn.setRequestMethod("GET");
            return conn.getResponseCode() == 200;
        } catch (Exception error) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String fetchModelId() {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/v1/models").openConnection();
            conn.setConnectTimeout(3000);
            conn.setReadTimeout(3000);
            if (conn.getResponseCode() != 200) return "locy";
            String body = readAll(conn);
            JSONArray data = new JSONObject(body).optJSONArray("data");
            if (data != null && data.length() > 0) {
                String id = data.optJSONObject(0).optString("id", "");
                if (!id.isEmpty()) return id;
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return "locy";
    }

    private static String readAll(HttpURLConnection conn) throws Exception {
        java.io.InputStream stream = conn.getResponseCode() >= 400 ? conn.getErrorStream() : conn.getInputStream();
        if (stream == null) return "";
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            StringBuilder out = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) out.append(line).append('\n');
            return out.toString();
        }
    }

    static synchronized void stop() {
        stopInternal();
    }

    private static void stopInternal() {
        stopGenerate();
        Process p = process;
        process = null;
        loadedPath = null;
        contextSize = 0;
        port = -1;
        if (p != null) {
            try {
                p.destroy();
                if (!p.waitFor(3, java.util.concurrent.TimeUnit.SECONDS)) {
                    p.destroyForcibly();
                    p.waitFor(2, java.util.concurrent.TimeUnit.SECONDS);
                }
            } catch (Exception ignored) {
                try { p.destroyForcibly(); } catch (Exception ignored2) {   }
            }
        }
        if (logThread != null) {
            logThread.interrupt();
            logThread = null;
        }
        File pid = activePidFile;
        activePidFile = null;
        if (pid != null) {
            try { pid.delete(); } catch (Exception ignored) {   }
        }
    }

    static void stopGenerate() {
        stopRequested = true;
        HttpURLConnection conn = activeConn;
        if (conn != null) {
            try { conn.disconnect(); } catch (Exception ignored) {   }
        }
    }

    static String generate(JSONArray messages, String system, int maxTokens, float temperature,
                           float topP, int seed, LlamaEngine.Sink sink) {
        if (!isReady()) return "The local server is not running.";
        busy.set(true);
        stopRequested = false;
        long started = System.currentTimeMillis();
        long firstTokenAt = 0;
        int promptTokens = 0;
        int completionTokens = 0;
        HttpURLConnection conn = null;
        try {
            JSONObject body = new JSONObject();
            body.put("model", modelId);
            body.put("stream", true);
            body.put("cache_prompt", true);
            body.put("max_tokens", maxTokens);
            body.put("temperature", temperature);
            body.put("top_p", topP > 0 ? topP : 0.95);
            if (seed > 0) body.put("seed", seed);
            JSONArray wire = new JSONArray();
            if (system != null && !system.isEmpty()) {
                wire.put(new JSONObject().put("role", "system").put("content", system));
            }
            for (int i = 0; i < messages.length(); i++) {
                JSONObject message = messages.optJSONObject(i);
                if (message == null) continue;
                String role = message.optString("role", "user");
                String content = withAttachments(message);
                wire.put(new JSONObject().put("role", role).put("content", content));
            }
            body.put("messages", wire);

            conn = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/v1/chat/completions").openConnection();
            activeConn = conn;
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(0);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Accept", "text/event-stream");
            try (OutputStream out = conn.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            if (code != 200) {
                String errorBody = readAll(conn);
                return "Local server error " + code + ": " + errorBody.substring(0, Math.min(200, errorBody.length()));
            }
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (stopRequested) break;
                    if (line == null || !line.startsWith("data:")) continue;
                    String data = line.substring(5).trim();
                    if (data.equals("[DONE]")) break;
                    JSONObject chunk;
                    try { chunk = new JSONObject(data); } catch (Exception ignored) { continue; }
                    JSONObject usage = chunk.optJSONObject("usage");
                    if (usage != null) {
                        promptTokens = usage.optInt("prompt_tokens", promptTokens);
                        completionTokens = usage.optInt("completion_tokens", completionTokens);
                    }
                    JSONArray choices = chunk.optJSONArray("choices");
                    if (choices == null || choices.length() == 0) continue;
                    JSONObject delta = choices.optJSONObject(0).optJSONObject("delta");
                    if (delta == null || delta.isNull("content")) continue;
                    String piece = delta.optString("content", "");
                    if (piece.isEmpty() || piece.equals("null")) continue;
                    if (firstTokenAt == 0) firstTokenAt = System.currentTimeMillis();
                    sink.emit(piece);
                }
            }
            sink.stats(promptTokens, completionTokens,
                    firstTokenAt == 0 ? 0 : (int) (firstTokenAt - started),
                    System.currentTimeMillis() - started);
            return "";
        } catch (Exception error) {
            if (stopRequested) return "";
            return "Local server: " + String.valueOf(error.getMessage());
        } finally {
            busy.set(false);
            if (activeConn == conn) activeConn = null;
            if (conn != null) conn.disconnect();
        }
    }

    private static String withAttachments(JSONObject message) {
        String text = message.optString("content", "");
        JSONArray attachments = message.optJSONArray("attachments");
        if (attachments == null) return text;
        StringBuilder prompt = new StringBuilder(text);
        boolean opened = false;
        for (int i = 0; i < attachments.length(); i++) {
            JSONObject attachment = attachments.optJSONObject(i);
            if (attachment == null) continue;
            String body = attachment.optString("text", "");
            if (body.isEmpty()) continue;
            if (body.length() > 120_000) body = body.substring(0, 120_000) + "\n[…truncated]";
            if (!opened) {
                if (prompt.length() > 0) prompt.append("\n\n");
                prompt.append("<attached_files>\n");
                opened = true;
            }
            prompt.append("File: ").append(attachment.optString("name", "attachment")).append("\n```\n").append(body).append("\n```\n\n");
        }
        if (opened) prompt.append("</attached_files>");
        return prompt.toString();
    }
}
