// LOCY - this app was made by Abalayla (Ammar)
package com.locy.app;

import android.app.Application;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

public class LocyApplication extends Application {

    static LocyApplication instance;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        Downloader.get(this);
        Thread restore = new Thread(() -> {
            try {
                Downloader.get(LocyApplication.this).resumeAfterRestart();
            } catch (Exception ignored) {
            }
        }, "locy-restore-model");
        restore.setDaemon(true);
        restore.start();
        Thread unpack = new Thread(this::unpackBundledModels, "locy-unpack-models");
        unpack.setDaemon(true);
        unpack.start();
    }

    private void unpackBundledModels() {
        File target = getExternalFilesDir("models");
        if (target == null) return;
        String[] names;
        try {
            names = getAssets().list("models");
        } catch (Exception error) {
            return;
        }
        if (names == null || names.length == 0) return;
        if (!target.exists() && !target.mkdirs()) return;
        byte[] buffer = new byte[1024 * 1024];
        for (String name : names) {
            if (!name.toLowerCase().endsWith(".gguf")) continue;
            File destination = new File(target, name);
            if (destination.exists() && destination.length() > 0) continue;
            File partial = new File(target, name + ".part");
            try (InputStream input = getAssets().open("models/" + name);
                 OutputStream output = new FileOutputStream(partial)) {
                int read;
                while ((read = input.read(buffer)) > 0) {
                    output.write(buffer, 0, read);
                }
            } catch (Exception error) {
                continue;
            }
            partial.renameTo(destination);
        }
    }
}
