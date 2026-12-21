// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PushbackInputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class LocalServer {

    public static final int PORT = 8731;

    private static final Object PDF_LOCK = new Object();
    private static final int DEFAULT_PAGE_WIDTH = 1400;
    private static final int MIN_PAGE_WIDTH = 400;
    private static final int MAX_PAGE_WIDTH = 2400;
    private static final int JPEG_QUALITY = 82;
    private static final int INK_SAMPLE_EDGE = 128;
    private static final int INK_DARK_THRESHOLD = 200;
    private static final int HTTP_THREADS = 12;

    private final Context context;
    private final ExecutorService pool = Executors.newFixedThreadPool(HTTP_THREADS);
    private ServerSocket server;
    private Thread acceptor;
    private volatile boolean running;

    LocalServer(Context context) {
        this.context = context.getApplicationContext();
    }

    public int start() throws IOException {
        server = new ServerSocket();
        server.setReuseAddress(true);
        try {
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT));
        } catch (IOException busy) {
            server = new ServerSocket();
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
        }
        running = true;
        acceptor = new Thread(this::loop, "locy-http");
        acceptor.setDaemon(true);
        acceptor.start();
        return server.getLocalPort();
    }

    public void stop() {
        running = false;
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
        }
    }

    private void loop() {
        while (running) {
            try {
                final Socket socket = server.accept();
                pool.execute(() -> handle(socket));
            } catch (IOException error) {
                if (running) continue;
                return;
            }
        }
    }

    private void handle(Socket socket) {
        try (Socket client = socket) {
            client.setSoTimeout(15_000);
            PushbackInputStream input = new PushbackInputStream(new BufferedInputStream(client.getInputStream()), 8192);
            String requestLine = readLine(input);
            if (requestLine == null) return;
            String target = "/";
            String[] parts = requestLine.split(" ");
            if (parts.length >= 2) target = parts[1];

            String line;
            while ((line = readLine(input)) != null && !line.isEmpty()) {
            }

            String path = target;
            String query = "";
            int queryAt = path.indexOf('?');
            if (queryAt >= 0) {
                query = path.substring(queryAt + 1);
                path = path.substring(0, queryAt);
            }
            OutputStream output = client.getOutputStream();
            try {
                path = URLDecoder.decode(path, "UTF-8");
            } catch (Exception error) {
                respond(output, 400, "text/plain; charset=utf-8", "Bad request".getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (path.isEmpty() || path.equals("/")) path = "/index.html";

            if (path.contains("..")) {
                respond(output, 400, "text/plain; charset=utf-8", "Bad request".getBytes(StandardCharsets.UTF_8));
                return;
            }

            if (path.startsWith("/source-")) {
                handleSource(output, path, query);
                return;
            }

            AssetManager assets = context.getAssets();
            byte[] body = readAsset(assets, "www" + path);
            if (body == null) {
                if (hasFileExtension(path)) {
                    respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                body = readAsset(assets, "www/index.html");
            }
            if (body == null) {
                respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            respond(output, 200, mime(path), body);
        } catch (Exception ignored) {
        }
    }

    private void handleSource(OutputStream output, String path, String query) throws IOException {
        if (path.startsWith("/source-pdf/")) {
            String id = path.substring("/source-pdf/".length());
            if (!validId(id)) {
                respond(output, 400, "text/plain; charset=utf-8", "Bad request".getBytes(StandardCharsets.UTF_8));
                return;
            }
            File file = sourceFile(id);
            if (!file.isFile()) {
                respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            streamFile(output, file);
            return;
        }

        if (path.startsWith("/source-meta/")) {
            String id = path.substring("/source-meta/".length());
            if (!validId(id)) {
                respond(output, 400, "text/plain; charset=utf-8", "Bad request".getBytes(StandardCharsets.UTF_8));
                return;
            }
            File file = sourceFile(id);
            if (!file.isFile()) {
                respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            try {
                JSONObject meta = new JSONObject();
                meta.put("pageCount", pageCount(file));
                respond(output, 200, "application/json; charset=utf-8", meta.toString().getBytes(StandardCharsets.UTF_8));
            } catch (Exception error) {
                respond(output, 500, "application/json; charset=utf-8", "{\"error\":\"The PDF could not be read.\"}".getBytes(StandardCharsets.UTF_8));
            }
            return;
        }

        if (path.startsWith("/source-page/")) {
            String rest = path.substring("/source-page/".length());
            int slash = rest.indexOf('/');
            if (slash <= 0) {
                respond(output, 400, "text/plain; charset=utf-8", "Bad request".getBytes(StandardCharsets.UTF_8));
                return;
            }
            String id = rest.substring(0, slash);
            if (!validId(id)) {
                respond(output, 400, "text/plain; charset=utf-8", "Bad request".getBytes(StandardCharsets.UTF_8));
                return;
            }
            int pageNumber;
            try {
                pageNumber = Integer.parseInt(rest.substring(slash + 1));
            } catch (NumberFormatException error) {
                pageNumber = 0;
            }
            if (pageNumber < 1) {
                respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            File file = sourceFile(id);
            if (!file.isFile()) {
                respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            try {
                RenderedPage rendered = renderPage(file, pageNumber, pageWidth(query));
                respondBytes(output, 200, "image/jpeg", rendered.jpeg, "X-Page-Ink: " + rendered.ink);
            } catch (IllegalArgumentException error) {
                respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
            } catch (Exception error) {
                respond(output, 500, "text/plain; charset=utf-8", "The page could not be rendered.".getBytes(StandardCharsets.UTF_8));
            }
            return;
        }

        respond(output, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
    }

    private File sourceFile(String id) {
        return new File(context.getFilesDir(), "sources/" + id + ".pdf");
    }

    private static boolean validId(String id) {
        return id != null && id.matches("[A-Za-z0-9-]+");
    }

    private static boolean hasFileExtension(String path) {
        int slash = path.lastIndexOf('/');
        String last = slash >= 0 ? path.substring(slash + 1) : path;
        int dot = last.lastIndexOf('.');
        if (dot <= 0 || dot == last.length() - 1) return false;
        String extension = last.substring(dot + 1);
        for (int index = 0; index < extension.length(); index += 1) {
            if (!Character.isLetterOrDigit(extension.charAt(index))) return false;
        }
        return true;
    }

    private static int pageCount(File file) throws IOException {
        synchronized (PDF_LOCK) {
            try (ParcelFileDescriptor pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
                 PdfRenderer renderer = new PdfRenderer(pfd)) {
                return renderer.getPageCount();
            }
        }
    }

    private static RenderedPage renderPage(File file, int pageNumber, int width) throws IOException {
        synchronized (PDF_LOCK) {
            try (ParcelFileDescriptor pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
                 PdfRenderer renderer = new PdfRenderer(pfd)) {
                if (pageNumber > renderer.getPageCount()) throw new IllegalArgumentException("Page out of range");
                try (PdfRenderer.Page page = renderer.openPage(pageNumber - 1)) {
                    int sourceWidth = Math.max(1, page.getWidth());
                    int sourceHeight = Math.max(1, page.getHeight());
                    int targetWidth = width;
                    int targetHeight = Math.max(1, Math.round((float) targetWidth * sourceHeight / sourceWidth));
                    Bitmap bitmap = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888);
                    bitmap.eraseColor(Color.WHITE);
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    float ink = inkFraction(bitmap);
                    ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
                    bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, jpeg);
                    bitmap.recycle();
                    return new RenderedPage(jpeg.toByteArray(), String.format(Locale.US, "%.3f", ink));
                }
            }
        }
    }

    private static float inkFraction(Bitmap bitmap) {
        int width = bitmap.getWidth();
        int height = bitmap.getHeight();
        int longest = Math.max(width, height);
        float scale = longest > INK_SAMPLE_EDGE ? (float) INK_SAMPLE_EDGE / longest : 1f;
        int sampleWidth = Math.max(1, Math.round(width * scale));
        int sampleHeight = Math.max(1, Math.round(height * scale));
        Bitmap sample = Bitmap.createScaledBitmap(bitmap, sampleWidth, sampleHeight, true);
        int[] pixels = new int[sampleWidth * sampleHeight];
        sample.getPixels(pixels, 0, sampleWidth, 0, 0, sampleWidth, sampleHeight);
        if (sample != bitmap) sample.recycle();
        long dark = 0;
        for (int pixel : pixels) {
            int red = (pixel >> 16) & 0xff;
            int green = (pixel >> 8) & 0xff;
            int blue = pixel & 0xff;
            int luminance = (red * 299 + green * 587 + blue * 114) / 1000;
            if (luminance < INK_DARK_THRESHOLD) dark += 1;
        }
        float fraction = (float) dark / Math.max(1, pixels.length);
        if (fraction < 0f) return 0f;
        if (fraction > 1f) return 1f;
        return fraction;
    }

    private static int pageWidth(String query) {
        int width = DEFAULT_PAGE_WIDTH;
        if (query != null && !query.isEmpty()) {
            for (String part : query.split("&")) {
                int equals = part.indexOf('=');
                if (equals <= 0) continue;
                if (!"width".equals(part.substring(0, equals))) continue;
                try {
                    width = Integer.parseInt(URLDecoder.decode(part.substring(equals + 1), "UTF-8"));
                } catch (Exception error) {
                    width = DEFAULT_PAGE_WIDTH;
                }
            }
        }
        if (width < MIN_PAGE_WIDTH) width = MIN_PAGE_WIDTH;
        if (width > MAX_PAGE_WIDTH) width = MAX_PAGE_WIDTH;
        return width;
    }

    private static byte[] readAsset(AssetManager assets, String path) {
        try (InputStream stream = assets.open(path)) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream(Math.max(1024, stream.available()));
            byte[] chunk = new byte[16 * 1024];
            int read;
            while ((read = stream.read(chunk)) > 0) buffer.write(chunk, 0, read);
            return buffer.toByteArray();
        } catch (IOException error) {
            return null;
        }
    }

    private static void streamFile(OutputStream output, File file) throws IOException {
        String head = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: application/pdf\r\n"
                + "Content-Length: " + file.length() + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        output.write(head.getBytes(StandardCharsets.US_ASCII));
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) > 0) output.write(buffer, 0, read);
        }
        output.flush();
    }

    private static void respond(OutputStream output, int status, String mime, byte[] body) throws IOException {
        respondBytes(output, status, mime, body, null);
    }

    private static void respondBytes(OutputStream output, int status, String mime, byte[] body, String extraHeader) throws IOException {
        String head = "HTTP/1.1 " + status + " " + statusText(status) + "\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + (extraHeader == null ? "" : extraHeader + "\r\n")
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        output.write(head.getBytes(StandardCharsets.US_ASCII));
        output.write(body);
        output.flush();
    }

    private static String statusText(int status) {
        if (status == 200) return "OK";
        if (status == 400) return "Bad Request";
        if (status == 404) return "Not Found";
        if (status == 500) return "Internal Server Error";
        return "Error";
    }

    private static String mime(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private static String readLine(InputStream input) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(128);
        int value;
        while ((value = input.read()) != -1) {
            if (value == '\n') break;
            if (value != '\r') buffer.write(value);
            if (buffer.size() > 16_384) break;
        }
        if (value == -1 && buffer.size() == 0) return null;
        return buffer.toString("UTF-8");
    }

    private static final class RenderedPage {
        final byte[] jpeg;
        final String ink;

        RenderedPage(byte[] jpeg, String ink) {
            this.jpeg = jpeg;
            this.ink = ink;
        }
    }
}
