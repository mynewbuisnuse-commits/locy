// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

public final class ForegroundKeepAlive extends Service {

    static final String EXTRA_TITLE = "title";
    static final String EXTRA_BODY = "body";
    static final String EXTRA_DONE = "done";
    static final String EXTRA_TOTAL = "total";

    private PowerManager.WakeLock wakeLock;
    private static volatile boolean alive;

    static void start(Context context, String title, String body, int done, int total) {
        String safeTitle = title == null || title.isEmpty() ? "LOCY" : title;
        String safeBody = body == null ? "" : body;
        if (alive) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.notify(Reminders.PROGRESS_NOTIFICATION_ID,
                        buildNotification(context, safeTitle, safeBody, done, total));
            }
            return;
        }
        Intent intent = new Intent(context, ForegroundKeepAlive.class)
                .putExtra(EXTRA_TITLE, safeTitle)
                .putExtra(EXTRA_BODY, safeBody)
                .putExtra(EXTRA_DONE, done)
                .putExtra(EXTRA_TOTAL, total);
        try {
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
            else context.startService(intent);
        } catch (Exception ignored) {
        }
    }

    static void stop(Context context) {
        try {
            context.stopService(new Intent(context, ForegroundKeepAlive.class));
        } catch (Exception ignored) {
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(Reminders.PROGRESS_NOTIFICATION_ID);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        alive = true;
        acquireWakeLock();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        int done = intent.getIntExtra(EXTRA_DONE, 0);
        int total = intent.getIntExtra(EXTRA_TOTAL, 0);
        Notification notification = buildNotification(
                this,
                title != null ? title : "LOCY",
                body != null ? body : "",
                done, total);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(Reminders.PROGRESS_NOTIFICATION_ID, notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(Reminders.PROGRESS_NOTIFICATION_ID, notification);
            }
        } catch (Exception error) {
            try {
                startForeground(Reminders.PROGRESS_NOTIFICATION_ID, notification);
            } catch (Exception ignored) {
            }
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        alive = false;
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
        }
        wakeLock = null;
        try {
            stopForeground(true);
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    private void acquireWakeLock() {
        try {
            PowerManager manager = getSystemService(PowerManager.class);
            if (manager != null && (wakeLock == null || !wakeLock.isHeld())) {
                wakeLock = manager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LOCY:KeepAlive");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(6L * 60L * 60L * 1000L);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static Notification buildNotification(Context context, String title, String body, int done, int total) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null && manager.getNotificationChannel(Reminders.ANSWER_CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(
                    Reminders.ANSWER_CHANNEL_ID,
                    context.getString(R.string.answer_channel_name),
                    NotificationManager.IMPORTANCE_LOW);
            channel.setDescription(context.getString(R.string.answer_channel_description));
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
        }
        Intent open = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(
                context, Reminders.PROGRESS_NOTIFICATION_ID, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder builder = new Notification.Builder(context, Reminders.ANSWER_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_lucy)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(content)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false);
        if (total > 0) builder.setProgress(total, Math.min(done, total), false);
        else builder.setProgress(0, 0, true);
        try {
            builder.setLargeIcon(BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher));
        } catch (Exception ignored) {
        }
        return builder.build();
    }
}
