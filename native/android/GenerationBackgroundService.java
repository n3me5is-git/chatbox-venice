package io.github.n3me5is.chatboxvenice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** Keeps the process awake for chat work initiated by the user. */
public class GenerationBackgroundService extends Service {
    private static final String CHANNEL = "chatbox_background_generation";
    static volatile int runningEpoch = -1;
    private PowerManager.WakeLock wakeLock;
    private int serviceEpoch;

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) { stopSelf(); return START_NOT_STICKY; }
        serviceEpoch = intent.getIntExtra("epoch", 0);
        String title = intent.getStringExtra("title"), text = intent.getStringExtra("text");
        if (title == null) title = "Chat generation in progress";
        if (text == null) text = "Open Chatbox to view progress.";
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26)
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW));
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        builder.setSmallIcon(android.R.drawable.stat_sys_upload).setContentTitle(title).setContentText(text)
            .setOngoing(true).setCategory(Notification.CATEGORY_SERVICE).setVisibility(Notification.VISIBILITY_SECRET);
        if (launch != null) builder.setContentIntent(PendingIntent.getActivity(this, 0, launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        startForeground(13503, builder.build());
        runningEpoch = serviceEpoch;
        if (!GenerationBackgroundPlugin.requested || serviceEpoch != GenerationBackgroundPlugin.epoch) {
            stopSelfResult(startId);
            return START_NOT_STICKY;
        }
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,
                getPackageName() + ":generation");
            wakeLock.setReferenceCounted(false);
        }
        if (!wakeLock.isHeld()) wakeLock.acquire(6 * 60 * 60 * 1000L);
        return START_NOT_STICKY;
    }

    @Override public void onTimeout(int startId, int fgsType) { stopSelf(); }
    @Override public void onTaskRemoved(Intent rootIntent) { stopSelf(); }
    @Override public void onDestroy() {
        if (runningEpoch == serviceEpoch) runningEpoch = -1;
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        GenerationBackgroundPlugin.stopped(serviceEpoch);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
