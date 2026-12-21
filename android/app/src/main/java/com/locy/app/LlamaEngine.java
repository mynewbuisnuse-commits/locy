// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import org.json.JSONArray;
import org.json.JSONObject;

public final class LlamaEngine {

    static {
        System.loadLibrary("locyllama");
    }

    private static native void nativeInit();
    private static native String nativeSystemInfo();
    private static native long nativeLoad(String path, int threads, int context);
    private static native String nativeInfo();
    private static native String nativeDiag();
    private static native void nativeUnload();
    private static native void nativeStop();
    private static native boolean nativeBusy();
    private static native boolean nativeLoadVision(String model, String projector, int threads, int context);
    private static native String nativeVisionDescribe(String image, String question, int maxTokens, float temperature);
    private static native void nativeUnloadVision();
    private static native String nativeChat(
            String[] roles,
            String[] contents,
            String system,
            int maxTokens,
            float temperature,
            float topP,
            int seed,
            Sink sink);

    public static class Sink {
        public void emit(String piece) {
        }

        public void stats(int promptTokens, int completionTokens, int firstTokenMs, long durationMs) {
        }
    }

    private static String loadedPath;
    private static String infoJson = "{}";
    private static int contextSize = 0;
    private static final Object LOAD_LOCK = new Object();

    private LlamaEngine() {
    }

    private static boolean backendReady;

    public static synchronized void init() {
        if (!backendReady) {
            nativeInit();
            backendReady = true;
        }
    }

    public static synchronized String systemInfo() {
        return nativeSystemInfo();
    }

    public static synchronized String loadedPath() {
        return loadedPath;
    }

    public static synchronized String info() {
        return infoJson;
    }

    public static synchronized String diag() {
        return nativeDiag();
    }

    public static synchronized int contextSize() {
        return contextSize;
    }

    public static synchronized boolean isLoaded() {
        return loadedPath != null;
    }

    public static synchronized boolean isBusy() {
        return nativeBusy();
    }

    public static int load(String path, int threads, int context) {
        synchronized (LOAD_LOCK) {
            init();
            if (loadedPath != null) {
                nativeUnload();
                loadedPath = null;
                contextSize = 0;
                infoJson = "{}";
            }
            final long handle = nativeLoad(path, threads, context);
            if (handle == 0) {
                throw new IllegalStateException("The model could not be loaded. The file may be incomplete, or this device may not have enough free memory for it.");
            }
            loadedPath = path;
            infoJson = nativeInfo();
            try {
                contextSize = new JSONObject(infoJson).optInt("context", context);
            } catch (Exception ignored) {
                contextSize = context;
            }
            return contextSize;
        }
    }

    public static void unload() {
        synchronized (LOAD_LOCK) {
            nativeUnload();
            loadedPath = null;
            contextSize = 0;
            infoJson = "{}";
        }
    }

    public static void stop() {
        nativeStop();
    }

    public static boolean stopAndWait(long timeoutMs) {
        nativeStop();
        long deadline = System.currentTimeMillis() + Math.max(0L, timeoutMs);
        while (isBusy() && System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(30L);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return !isBusy();
    }

    public static synchronized boolean loadVision(String model, String projector, int threads, int context) {
        init();
        return nativeLoadVision(model, projector, threads, context);
    }

    public static synchronized String describeImage(String image, String question, int maxTokens, float temperature) {
        return nativeVisionDescribe(image, question, maxTokens, temperature);
    }

    public static synchronized void unloadVision() {
        nativeUnloadVision();
    }

    public static String generate(JSONArray messages, String system, int maxTokens, float temperature, float topP, int seed, Sink sink) {
        final int count = messages.length();
        String[] roles = new String[count];
        String[] contents = new String[count];
        for (int index = 0; index < count; index += 1) {
            JSONObject message = messages.optJSONObject(index);
            roles[index] = message != null ? message.optString("role", "user") : "user";
            contents[index] = message != null ? withAttachments(message) : "";
        }
        return nativeChat(roles, contents, system, maxTokens, temperature, topP, seed, sink);
    }

    private static String withAttachments(JSONObject message) {
        String text = message.optString("content", "");
        org.json.JSONArray attachments = message.optJSONArray("attachments");
        if (attachments == null) return text;
        StringBuilder prompt = new StringBuilder(text);
        boolean opened = false;
        for (int index = 0; index < attachments.length(); index += 1) {
            org.json.JSONObject attachment = attachments.optJSONObject(index);
            if (attachment == null) continue;
            String name = attachment.optString("name", "attachment");
            String body = attachment.optString("text", "");
            if (body.isEmpty()) continue;
            if (body.length() > 120_000) body = body.substring(0, 120_000) + "\n[…truncated]";
            if (!opened) {
                if (prompt.length() > 0) prompt.append("\n\n");
                prompt.append("<attached_files>\n");
                opened = true;
            }
            prompt.append("File: ").append(name).append("\n```\n").append(body).append("\n```\n\n");
        }
        if (opened) prompt.append("</attached_files>");
        return prompt.toString();
    }
}
