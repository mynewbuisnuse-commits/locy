// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Reminders.ACTION_FIRE.equals(intent.getAction())) return;
        Reminders.fire(context.getApplicationContext());
    }
}
