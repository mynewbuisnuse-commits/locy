// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

public final class DownloadService extends Service {

    static final String CHANNEL_ID = "locy-downloads";
    static final int PROGRESS_NOTIFICATION = 7301;
    static final int DONE_NOTIFICATION = 7302;

    private static final long THROTTLE_MS = 700;

    private static volatile boolean running;
    private static volatile long lastPush;
    private static volatile long wakeLockAt;
    private static PowerManager.WakeLock wakeLock;

    static synchronized void push(Context context, String title, String text, int percent, boolean indeterminate) {
        long now = System.currentTimeMillis();
        if (running && now - lastPush < THROTTLE_MS) return;
        lastPush = now;

        ensureChannel(context);
        keepAwake(context);
        Notification notification = buildProgress(context, title, text, percent, indeterminate);

        if (!running) {
            running = true;
            Intent intent = new Intent(context, DownloadService.class);
            intent.putExtra("title", title);
            intent.putExtra("text", text);
            intent.putExtra("percent", percent);
            intent.putExtra("indeterminate", indeterminate);
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
            else context.startService(intent);
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.notify(PROGRESS_NOTIFICATION, notification);
    }

    static synchronized void stop(Context context) {
        lastPush = 0;
        if (!running) return;
        running = false;
        context.stopService(new Intent(context, DownloadService.class));
    }

    static void notifyDone(Context context, String filename) {
        ensureChannel(context);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        String title = context.getString(R.string.download_done_title);
        String text = context.getString(R.string.download_done_text, filename);
        Notification notification = base(context)
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setOngoing(false)
                .setAutoCancel(true)
                .build();
        manager.notify(DONE_NOTIFICATION, notification);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannel(this);
        String title = intent != null ? intent.getStringExtra("title") : null;
        String text = intent != null ? intent.getStringExtra("text") : null;
        int percent = intent != null ? intent.getIntExtra("percent", 0) : 0;
        boolean indeterminate = intent != null && intent.getBooleanExtra("indeterminate", false);
        if (title == null) title = getString(R.string.download_title_many, 1);
        if (text == null) text = getString(R.string.download_starting);

        startForeground(PROGRESS_NOTIFICATION, buildProgress(this, title, text, percent, indeterminate));
        running = true;
        try {
            Downloader.get(getApplicationContext()).resumeAfterRestart();
        } catch (Exception ignored) {
        }
        return START_REDELIVER_INTENT;
    }

    @Override
    public void onDestroy() {
        running = false;
        releaseWakeLock();
        stopForeground(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static Notification.Builder base(Context context) {
        Notification.Builder builder = new Notification.Builder(context, CHANNEL_ID)
                .setContentIntent(openApp(context))
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOnlyAlertOnce(true);
        return builder;
    }

    private static Notification buildProgress(Context context, String title, String text, int percent, boolean indeterminate) {
        return base(context)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle(title)
                .setContentText(text)
                .setProgress(100, Math.max(0, Math.min(100, percent)), indeterminate)
                .setOngoing(true)
                .build();
    }

    private static PendingIntent openApp(Context context) {
        Intent launch = new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(context, 0, launch, flags);
    }

    private static void ensureChannel(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.download_channel_name),
                NotificationManager.IMPORTANCE_LOW);
        channel.setDescription(context.getString(R.string.download_channel_description));
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    static void keepAwake(Context context) {
        try {
            PowerManager power = (PowerManager) context.getApplicationContext().getSystemService(Context.POWER_SERVICE);
            if (power == null) return;
            long now = System.currentTimeMillis();
            PowerManager.WakeLock current = wakeLock;
            if (current != null && current.isHeld() && now - wakeLockAt < 45L * 60 * 1000) return;
            if (current != null) {
                try {
                    if (current.isHeld()) current.release();
                } catch (Exception ignored) {
                }
            }
            PowerManager.WakeLock fresh = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LOCY:download");
            fresh.setReferenceCounted(false);
            fresh.acquire(90L * 60 * 1000);
            wakeLock = fresh;
            wakeLockAt = now;
        } catch (Exception ignored) {
        }
    }

    private static void releaseWakeLock() {
        PowerManager.WakeLock lock = wakeLock;
        wakeLock = null;
        if (lock != null && lock.isHeld()) lock.release();
    }
}
