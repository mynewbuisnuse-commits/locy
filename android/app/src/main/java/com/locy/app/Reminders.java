// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.BitmapFactory;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

final class Reminders {

    static final String CHANNEL_ID = "locy-reminders";
    static final String ANSWER_CHANNEL_ID = "locy-answers";
    static final String ACTION_FIRE = "com.locy.app.REMINDER_FIRE";
    static final int NOTIFICATION_ID = 7401;
    static final int ANSWER_NOTIFICATION_ID = 7402;
    static final int PROGRESS_NOTIFICATION_ID = 7403;

    private static final String PREFS = "locy-reminders";
    private static final String KEY_PLAN = "plan";
    private static final int MAX_ITEMS = 16;
    private static final long GRACE_MS = 90_000L;
    private static final long STALE_MS = 3L * 60L * 60L * 1000L;

    static volatile boolean foreground;

    private Reminders() { }

    private static final class Item {
        final long at;
        final String title;
        final String body;

        Item(long at, String title, String body) {
            this.at = at;
            this.title = title;
            this.body = body;
        }
    }

    static synchronized int setPlan(Context context, JSONArray items) {
        List<Item> plan = new ArrayList<>();
        long now = System.currentTimeMillis();
        if (items != null) {
            for (int i = 0; i < items.length() && plan.size() < MAX_ITEMS; i++) {
                JSONObject object = items.optJSONObject(i);
                if (object == null) continue;
                long at = object.optLong("at", 0);
                String title = clip(object.optString("title", ""), 60);
                String body = clip(object.optString("body", ""), 240);
                if (at <= now || body.isEmpty()) continue;
                plan.add(new Item(at, title, body));
            }
        }
        sort(plan);
        save(context, plan);
        arm(context, plan);
        return plan.size();
    }

    static synchronized void arm(Context context) {
        arm(context, load(context));
    }

    private static void arm(Context context, List<Item> plan) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent pending = firePending(context);
        alarms.cancel(pending);
        if (plan.isEmpty()) return;
        long now = System.currentTimeMillis();
        long trigger = Math.max(plan.get(0).at, now + 1000L);
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending);
    }

    static synchronized void fire(Context context) {
        List<Item> plan = load(context);
        long now = System.currentTimeMillis();
        Item show = null;
        List<Item> rest = new ArrayList<>();
        for (Item item : plan) {
            if (item.at <= now + GRACE_MS) {
                if (item.at > now - STALE_MS) show = item;
            } else {
                rest.add(item);
            }
        }
        save(context, rest);
        arm(context, rest);
        if (show != null && !foreground) post(context, show.title, show.body);
    }

    static boolean enabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager != null && manager.areNotificationsEnabled();
    }

    static boolean post(Context context, String title, String body) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return false;
        ensureChannel(context, manager);

        Intent open = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(
                context, NOTIFICATION_ID, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Builder builder = new Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_lucy)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_RECOMMENDATION)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(content)
                .setAutoCancel(true)
                .setShowWhen(true);
        try {
            builder.setLargeIcon(BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher));
        } catch (Exception ignored) {
        }
        manager.notify(NOTIFICATION_ID, builder.build());
        return true;
    }

    static boolean postAnswer(Context context, String title, String body) {
        return postOnAnswerChannel(context, title, body, ANSWER_NOTIFICATION_ID, 0, 0, false);
    }

    static boolean postProgress(Context context, String title, String body, int done, int total) {
        return postOnAnswerChannel(context, title, body, PROGRESS_NOTIFICATION_ID, done, total, true);
    }

    static void cancelProgress(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(PROGRESS_NOTIFICATION_ID);
    }

    private static boolean postOnAnswerChannel(Context context, String title, String body, int id, int done, int total, boolean progress) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return false;
        ensureAnswerChannel(context, manager);

        Intent open = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(
                context, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Builder builder = new Notification.Builder(context, ANSWER_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_lucy)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(content)
                .setAutoCancel(true)
                .setShowWhen(true)
                .setOngoing(progress);
        if (progress && total > 0) builder.setProgress(total, Math.min(done, total), false);
        try {
            builder.setLargeIcon(BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher));
        } catch (Exception ignored) {
        }
        manager.notify(id, builder.build());
        return true;
    }

    private static void ensureAnswerChannel(Context context, NotificationManager manager) {
        if (manager.getNotificationChannel(ANSWER_CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                ANSWER_CHANNEL_ID,
                context.getString(R.string.answer_channel_name),
                NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(context.getString(R.string.answer_channel_description));
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    private static void ensureChannel(Context context, NotificationManager manager) {
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.reminder_channel_name),
                NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(context.getString(R.string.reminder_channel_description));
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    private static PendingIntent firePending(Context context) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(ACTION_FIRE);
        return PendingIntent.getBroadcast(
                context, NOTIFICATION_ID, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static void sort(List<Item> plan) {
        Collections.sort(plan, new Comparator<Item>() {
            @Override
            public int compare(Item a, Item b) {
                return Long.compare(a.at, b.at);
            }
        });
    }

    private static List<Item> load(Context context) {
        List<Item> plan = new ArrayList<>();
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            JSONArray array = new JSONArray(prefs.getString(KEY_PLAN, "[]"));
            for (int i = 0; i < array.length(); i++) {
                JSONObject object = array.getJSONObject(i);
                plan.add(new Item(object.getLong("at"), object.optString("title"), object.optString("body")));
            }
        } catch (Exception ignored) {
        }
        sort(plan);
        return plan;
    }

    private static void save(Context context, List<Item> plan) {
        JSONArray array = new JSONArray();
        try {
            for (Item item : plan) {
                JSONObject object = new JSONObject();
                object.put("at", item.at);
                object.put("title", item.title);
                object.put("body", item.body);
                array.put(object);
            }
        } catch (Exception ignored) {
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_PLAN, array.toString()).apply();
    }

    private static String clip(String value, int max) {
        if (value == null) return "";
        String trimmed = value.trim();
        return trimmed.length() <= max ? trimmed : trimmed.substring(0, max - 1) + "…";
    }
}
