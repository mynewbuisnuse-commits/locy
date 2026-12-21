// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.OpenableColumns;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class ModelStore {

    private static final Pattern QUANT = Pattern.compile(
            "(IQ\\d[A-Z0-9_]*|Q\\d[A-Z0-9_]*|BF16|FP16|F16|F32|FP32|MXFP4)", Pattern.CASE_INSENSITIVE);

    private ModelStore() {
    }

    public static boolean looksLikeGguf(File file) {
        if (file == null || !file.isFile() || file.length() < 4096) return false;
        try (java.io.RandomAccessFile reader = new java.io.RandomAccessFile(file, "r")) {
            byte[] magic = new byte[4];
            reader.readFully(magic);
            return magic[0] == 'G' && magic[1] == 'G' && magic[2] == 'U' && magic[3] == 'F';
        } catch (Exception error) {
            return false;
        }
    }

    public static File modelsDir(Context context) {
        File dir = context.getExternalFilesDir("models");
        if (dir == null) dir = new File(context.getFilesDir(), "models");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public static boolean storageAccessAvailable(Context context) {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        if (Build.VERSION.SDK_INT >= 23) {
            return context.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    public static File downloadsDir(Context context) {
        return modelsDir(context);
    }

    private static File[] externalRoots() {
        List<File> roots = new ArrayList<>();
        File downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File documents = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
        File sdcard = Environment.getExternalStorageDirectory();
        if (downloads != null) roots.add(downloads);
        if (documents != null) roots.add(documents);
        if (sdcard != null) {
            roots.add(new File(sdcard, "LOCY"));
            roots.add(new File(sdcard, "Models"));
            roots.add(new File(sdcard, "نماذج"));
            roots.add(new File(sdcard, "ai"));
            roots.add(new File(sdcard, "AI"));
        }
        return roots.toArray(new File[0]);
    }

    public static String iso(long millis) {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date(millis));
    }

    private static volatile JSONArray scanCache;
    private static volatile long scanCacheAt;
    private static final long SCAN_CACHE_MS = 4_000;

    public static JSONArray scan(Context context) {
        long now = System.currentTimeMillis();
        JSONArray cached = scanCache;
        if (cached != null && now - scanCacheAt < SCAN_CACHE_MS) return cached;
        JSONArray result = new JSONArray();
        ArrayList<File> files = new ArrayList<>();
        File localDir = modelsDir(context);
        File[] localFiles = localDir.listFiles();
        if (localFiles != null) {
            for (File file : localFiles) {
                if (file.isFile() && file.getName().toLowerCase(Locale.US).endsWith(".gguf")) files.add(file);
            }
        }
        if (storageAccessAvailable(context)) {
            scanExternal(externalRoots(), files, 0, new int[]{0}, System.currentTimeMillis());
        }
        File downloads = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "LOCY");
        File[] publicFiles = downloads.exists() && downloads.isDirectory() ? downloads.listFiles() : null;
        if (publicFiles != null) {
            for (File file : publicFiles) {
                if (file.isFile() && file.getName().toLowerCase(Locale.US).endsWith(".gguf") && !files.contains(file)) {
                    files.add(file);
                }
            }
        }
        files.sort((a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        String localPath = localDir.getAbsolutePath();
        long describeBudget = System.currentTimeMillis() + 6_000;
        for (File file : files) {
            boolean external = !file.getAbsolutePath().startsWith(localPath);
            if (System.currentTimeMillis() > describeBudget) {
                JSONObject record = basicRecord(file, external);
                result.put(record);
                continue;
            }
            result.put(describe(context, file, external));
        }
        scanCache = result;
        scanCacheAt = System.currentTimeMillis();
        return result;
    }

    private static JSONObject basicRecord(File file, boolean external) {
        JSONObject record = new JSONObject();
        String filename = file.getName();
        String stem = filename.substring(0, filename.length() - 5);
        try {
            record.put("id", file.getAbsolutePath());
            record.put("name", stem);
            record.put("stem", stem);
            record.put("filename", filename);
            record.put("path", file.getAbsolutePath());
            record.put("directory", file.getParent());
            record.put("format", "GGUF");
            record.put("sizeBytes", file.length());
            record.put("modifiedAt", iso(file.lastModified()));
            Matcher quant = QUANT.matcher(stem);
            record.put("architecture", JSONObject.NULL);
            record.put("parameterCount", JSONObject.NULL);
            record.put("quantization", quant.find() ? quant.group(1).toUpperCase(Locale.US) : JSONObject.NULL);
            record.put("contextLength", JSONObject.NULL);
            record.put("tensorCount", JSONObject.NULL);
            record.put("blockCount", JSONObject.NULL);
            record.put("unverified", true);
            record.put("parseError", JSONObject.NULL);
            record.put("incomplete", JSONObject.NULL);
            record.put("missingBytes", JSONObject.NULL);
            record.put("projector", filename.toLowerCase(Locale.US).contains("mmproj"));
            record.put("external", external);
            boolean loaded = file.getAbsolutePath().equals(LlamaEngine.loadedPath());
            record.put("loaded", loaded);
            if (loaded) {
                JSONObject owner = new JSONObject();
                owner.put("providerId", "llamacpp");
                owner.put("providerName", "llama.cpp");
                owner.put("modelId", file.getAbsolutePath());
                record.put("loadedBy", owner);
            } else {
                record.put("loadedBy", JSONObject.NULL);
            }
        } catch (Exception error) {
            try {
                record.put("parseError", error.getMessage());
            } catch (Exception ignored) {
            }
        }
        return record;
    }

    public static JSONArray scanUncached(Context context) {
        scanCache = null;
        return scan(context);
    }

    private static void scanExternal(File[] roots, List<File> out, int depth, int[] count, long deadline) {
        if (roots == null || depth > 3 || count[0] >= 32) return;
        if (System.currentTimeMillis() > deadline + 3_000) return;
        for (File root : roots) {
            if (out.size() >= 32) return;
            if (root == null || !root.isDirectory()) continue;
            String name = root.getName();
            if (name.startsWith(".") || "Android".equalsIgnoreCase(name)
                    || "obb".equalsIgnoreCase(name) || "cache".equalsIgnoreCase(name)) continue;
            File[] children;
            try {
                children = root.listFiles();
            } catch (SecurityException ignored) {
                continue;
            }
            if (children == null) continue;
            for (File child : children) {
                if (out.size() >= 64) return;
                if (child.isDirectory()) {
                    scanExternal(new File[]{child}, out, depth + 1, count, deadline);
                } else if (child.getName().toLowerCase(Locale.US).endsWith(".gguf")) {
                    out.add(child);
                    count[0] += 1;
                }
            }
        }
    }

    public static JSONObject describe(Context context, File file) {
        return describe(context, file, false);
    }

    public static JSONObject describe(Context context, File file, boolean external) {
        JSONObject record = new JSONObject();
        String filename = file.getName();
        String stem = filename.substring(0, filename.length() - 5);
        boolean projector = filename.toLowerCase(Locale.US).contains("mmproj");
        boolean loaded = !projector && file.getAbsolutePath().equals(LlamaEngine.loadedPath());
        try {
            record.put("id", file.getAbsolutePath());
            record.put("name", stem);
            record.put("stem", stem);
            record.put("filename", filename);
            record.put("path", file.getAbsolutePath());
            record.put("directory", file.getParent());
            record.put("format", "GGUF");
            record.put("sizeBytes", file.length());
            record.put("modifiedAt", iso(file.lastModified()));

            Gguf meta = projector ? null : readGguf(file);
            Matcher quant = QUANT.matcher(stem);
            String quantization = quant.find() ? quant.group(1).toUpperCase(Locale.US) : null;

            record.put("architecture", meta != null && meta.architecture != null ? meta.architecture : JSONObject.NULL);
            record.put("parameterCount", JSONObject.NULL);
            record.put("quantization", quantization != null ? quantization : (meta != null && meta.fileType != null ? meta.fileType : JSONObject.NULL));
            record.put("contextLength", meta != null && meta.contextLength > 0 ? meta.contextLength : JSONObject.NULL);
            record.put("tensorCount", meta != null && meta.tensorCount > 0 ? meta.tensorCount : JSONObject.NULL);
            record.put("blockCount", meta != null && meta.blockCount > 0 ? meta.blockCount : JSONObject.NULL);
            record.put("unverified", meta == null);
            record.put("parseError", JSONObject.NULL);
            record.put("incomplete", JSONObject.NULL);
            record.put("missingBytes", JSONObject.NULL);
            record.put("projector", projector);
            record.put("external", external);
            record.put("loaded", loaded);
            if (loaded) {
                JSONObject owner = new JSONObject();
                owner.put("providerId", "llamacpp");
                owner.put("providerName", "llama.cpp");
                owner.put("modelId", file.getAbsolutePath());
                record.put("loadedBy", owner);
            } else {
                record.put("loadedBy", JSONObject.NULL);
            }
        } catch (Exception error) {
            try {
                record.put("parseError", error.getMessage());
            } catch (Exception ignored) {
            }
        }
        return record;
    }

    public static JSONObject importUri(Context context, Uri uri) throws Exception {
        if (uri == null) throw new IllegalArgumentException("No file was selected.");
        ContentResolver resolver = context.getContentResolver();
        String name = null;
        long size = -1;
        try (Cursor cursor = resolver.query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (nameIndex >= 0) name = cursor.getString(nameIndex);
                if (sizeIndex >= 0) size = cursor.getLong(sizeIndex);
            }
        }
        if (name == null) name = "model.gguf";
        name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (!name.toLowerCase(Locale.US).endsWith(".gguf")) name = name + ".gguf";

        File target = new File(modelsDir(context), name);
        File partial = new File(modelsDir(context), name + ".part");
        try (InputStream input = resolver.openInputStream(uri);
             FileOutputStream output = new FileOutputStream(partial)) {
            if (input == null) throw new IllegalStateException("The selected file could not be read.");
            byte[] buffer = new byte[1024 * 256];
            int read;
            while ((read = input.read(buffer)) > 0) {
                output.write(buffer, 0, read);
            }
        }
        if (target.exists()) target.delete();
        if (!partial.renameTo(target)) {
            throw new IllegalStateException("The model could not be stored.");
        }
        scanCache = null;

        JSONObject result = new JSONObject();
        result.put("file", name);
        result.put("ok", true);
        result.put("destination", target.getAbsolutePath());
        result.put("format", "GGUF");
        result.put("sizeBytes", size >= 0 ? size : target.length());
        return result;
    }

    public static void delete(Context context, String path) throws Exception {
        if (path == null || path.isEmpty()) throw new IllegalArgumentException("Missing file path.");
        File file = new File(path);
        String absolute = file.getAbsolutePath();
        boolean allowed = false;

        File localParent = file.getParentFile();
        if (localParent != null && localParent.getAbsoluteFile().equals(modelsDir(context).getAbsoluteFile())) {
            allowed = true;
        }
        if (!allowed && storageAccessAvailable(context) && absolute.toLowerCase(Locale.US).endsWith(".gguf")) {
            for (File root : externalRoots()) {
                String rootPath = root == null ? null : root.getAbsolutePath();
                if (rootPath != null && absolute.startsWith(rootPath + File.separator)) {
                    allowed = true;
                    break;
                }
            }
            if (!allowed) {
                try {
                    File publicLocy = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "LOCY");
                    File parent = file.getParentFile();
                    allowed = publicLocy.isDirectory() && parent != null && parent.getAbsoluteFile().equals(publicLocy.getAbsoluteFile());
                } catch (Exception ignored) {
                    allowed = false;
                }
            }
        }
        if (!allowed) {
            throw new IllegalArgumentException("Only models the app downloaded, or files under the LOCY/Downloads/Documents folders, can be deleted.");
        }
        if (file.getAbsolutePath().equals(LlamaEngine.loadedPath())) LlamaEngine.unload();
        if (!file.delete()) throw new IllegalStateException("The model file could not be deleted.");
        scanCache = null;
    }

    public static long totalBytes(Context context) {
        long total = totalIn(modelsDir(context));
        try {
            File publicDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "LOCY");
            total += totalIn(publicDir);
        } catch (Exception ignored) {
        }
        return total;
    }

    private static long totalIn(File directory) {
        long total = 0;
        File[] files = directory == null ? null : directory.listFiles();
        if (files != null) for (File file : files) if (file.isFile()) total += file.length();
        return total;
    }

    static final class Gguf {
        String architecture;
        String fileType;
        int contextLength;
        int blockCount;
        int tensorCount;
    }

    static Gguf readGguf(File file) {
        Gguf cached = cachedGguf(file);
        if (cached != null) return cached;
        try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
            byte[] magic = new byte[4];
            input.readFully(magic);
            if (magic[0] != 'G' || magic[1] != 'G' || magic[2] != 'U' || magic[3] != 'F') return null;
            long version = readUInt32(input);
            if (version < 2 || version > 3) return null;
            long tensorCount = readUInt64(input);
            long kvCount = readUInt64(input);

            Gguf result = new Gguf();
            result.tensorCount = (int) Math.min(tensorCount, Integer.MAX_VALUE);

            long pairs = Math.min(kvCount, 2000);
            long started = System.currentTimeMillis();
            for (long index = 0; index < pairs; index += 1) {
                if ((index & 31) == 0 && System.currentTimeMillis() - started > 300) break;
                String key = readString(input);
                int type = (int) readUInt32(input);
                if (key == null) break;
                if (type == 9) {
                    skipArray(input, 0);
                    if (result.architecture != null && result.contextLength > 0 && result.blockCount > 0 && result.fileType != null) break;
                    continue;
                }
                Object value = readValue(input, type, 0);
                if ("general.architecture".equals(key) && value instanceof String) {
                    result.architecture = (String) value;
                } else if (key.endsWith(".context_length") && value instanceof Number) {
                    result.contextLength = ((Number) value).intValue();
                } else if (key.endsWith(".block_count") && value instanceof Number) {
                    result.blockCount = ((Number) value).intValue();
                } else if ("general.file_type".equals(key) && value instanceof Number) {
                    result.fileType = fileTypeName(((Number) value).intValue());
                }
                if (result.architecture != null && result.contextLength > 0 && result.blockCount > 0 && result.fileType != null) break;
            }
            cacheGguf(file, result);
            return result;
        } catch (Exception error) {
            return null;
        }
    }

    private static final int GGUF_CACHE_MAX = 64;

    static final class CachedMeta {
        long lastModified;
        long length;
        Gguf meta;
    }

    private static final java.util.LinkedHashMap<String, CachedMeta> g_ggufCache =
            new java.util.LinkedHashMap<>(GGUF_CACHE_MAX, 0.75f, true);

    private static Gguf cachedGguf(File file) {
        synchronized (g_ggufCache) {
            CachedMeta hit = g_ggufCache.get(file.getAbsolutePath());
            if (hit != null && hit.lastModified == file.lastModified() && hit.length == file.length()) {
                return hit.meta;
            }
            return null;
        }
    }

    private static void cacheGguf(File file, Gguf meta) {
        synchronized (g_ggufCache) {
            while (g_ggufCache.size() >= GGUF_CACHE_MAX) {
                String eldest = g_ggufCache.keySet().iterator().next();
                g_ggufCache.remove(eldest);
            }
            CachedMeta entry = new CachedMeta();
            entry.lastModified = file.lastModified();
            entry.length = file.length();
            entry.meta = meta;
            g_ggufCache.put(file.getAbsolutePath(), entry);
        }
    }

    private static void skipArray(RandomAccessFile input, int depth) throws Exception {
        int itemType = (int) readUInt32(input);
        long count = readUInt64(input);
        if (depth > 4 || count > 400_000) throw new IllegalStateException("Array too large");
        for (long index = 0; index < count; index += 1) {
            skipValue(input, itemType, depth + 1);
        }
    }

    private static void skipValue(RandomAccessFile input, int type, int depth) throws Exception {
        switch (type) {
            case 0: input.readUnsignedByte(); break;
            case 1: input.readByte(); break;
            case 2: case 3: input.skipBytes(2); break;
            case 4: case 5: case 6: input.skipBytes(4); break;
            case 7: input.skipBytes(1); break;
            case 8: {
                long length = readUInt64(input);
                if (length < 0 || length > 8_000_000) throw new IllegalStateException("Invalid string length");
                input.seek(input.getFilePointer() + length);
                break;
            }
            case 9: skipArray(input, depth + 1); break;
            case 10: case 11: case 12: input.skipBytes(8); break;
            default: throw new IllegalStateException("Unknown metadata type " + type);
        }
    }

    private static String fileTypeName(int type) {
        switch (type) {
            case 0: return "F32";
            case 1: return "F16";
            case 2: return "Q4_0";
            case 3: return "Q4_1";
            case 7: return "Q8_0";
            case 8: return "Q5_0";
            case 9: return "Q5_1";
            case 10: return "Q2_K";
            case 11: return "Q3_K_S";
            case 12: return "Q3_K_M";
            case 13: return "Q3_K_L";
            case 14: return "Q4_K_S";
            case 15: return "Q4_K_M";
            case 16: return "Q5_K_S";
            case 17: return "Q5_K_M";
            case 18: return "Q6_K";
            default: return null;
        }
    }

    private static long readUInt32(RandomAccessFile input) throws Exception {
        int a = input.read();
        int b = input.read();
        int c = input.read();
        int d = input.read();
        if (d < 0) throw new java.io.EOFException();
        return ((long) d << 24) | ((long) c << 16) | ((long) b << 8) | a;
    }

    private static long readUInt64(RandomAccessFile input) throws Exception {
        long low = readUInt32(input);
        long high = readUInt32(input);
        return (high << 32) | low;
    }

    private static String readString(RandomAccessFile input) throws Exception {
        long length = readUInt64(input);
        if (length < 0 || length > 8_000_000) throw new IllegalStateException("Invalid string length");
        byte[] bytes = new byte[(int) length];
        input.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static Object readValue(RandomAccessFile input, int type, int depth) throws Exception {
        switch (type) {
            case 0: return (long) input.readUnsignedByte();
            case 1: return (long) input.readByte();
            case 2: return (long) input.readShort() & 0xFFFF;
            case 3: return (long) input.readShort();
            case 4: return readUInt32(input);
            case 5: return (long) readUInt32Signed(input);
            case 6: return Float.intBitsToFloat((int) readUInt32(input));
            case 7: return input.readUnsignedByte() != 0;
            case 8: return readString(input);
            case 9: {
                int itemType = (int) readUInt32(input);
                long count = readUInt64(input);
                if (depth > 2 || count > 200_000) {
                    throw new IllegalStateException("Array too large");
                }
                for (long index = 0; index < count; index += 1) readValue(input, itemType, depth + 1);
                return null;
            }
            case 10: return readUInt64(input);
            case 11: return readUInt64(input);
            case 12: return Double.longBitsToDouble(readUInt64(input));
            default: throw new IllegalStateException("Unknown metadata type " + type);
        }
    }

    private static int readUInt32Signed(RandomAccessFile input) throws Exception {
        return (int) readUInt32(input);
    }
}
