// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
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

    private final Context context;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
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
            int query = path.indexOf('?');
            if (query >= 0) path = path.substring(0, query);
            path = URLDecoder.decode(path, "UTF-8");
            if (path.isEmpty() || path.equals("/")) path = "/index.html";
            if (path.contains("..")) {
                respond(client.getOutputStream(), 400, "text/plain", "Bad request".getBytes(StandardCharsets.UTF_8));
                return;
            }
            if (path.startsWith("/source-pdf/")) {
                String id = path.substring("/source-pdf/".length());
                if (!id.matches("[A-Za-z0-9-]+")) {
                    respond(client.getOutputStream(), 400, "text/plain", "Bad request".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                java.io.File file = new java.io.File(context.getFilesDir(), "sources/" + id + ".pdf");
                if (!file.isFile()) {
                    respond(client.getOutputStream(), 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                streamFile(client.getOutputStream(), file);
                return;
            }

            AssetManager assets = context.getAssets();
            byte[] body = readAsset(assets, "www" + path);
            if (body == null) body = readAsset(assets, "www/index.html");
            if (body == null) {
                respond(client.getOutputStream(), 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            respond(client.getOutputStream(), 200, mime(path), body);
        } catch (Exception ignored) {
        }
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

    private static void streamFile(OutputStream output, java.io.File file) throws IOException {
        String head = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: application/pdf\r\n"
                + "Content-Length: " + file.length() + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        output.write(head.getBytes(StandardCharsets.US_ASCII));
        try (InputStream input = new java.io.FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) > 0) output.write(buffer, 0, read);
        }
        output.flush();
    }

    private static void respond(OutputStream output, int status, String mime, byte[] body) throws IOException {
        String head = "HTTP/1.1 " + status + " " + (status == 200 ? "OK" : "Not Found") + "\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        output.write(head.getBytes(StandardCharsets.US_ASCII));
        output.write(body);
        output.flush();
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
}
