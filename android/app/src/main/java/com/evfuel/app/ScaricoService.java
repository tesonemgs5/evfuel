package com.evfuel.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

// Tiene viva l'app mentre scarica l'aggiornamento: si puo' passare ad altre app senza
// fermare il download. La notifica mostra l'avanzamento e, alla fine, avvisa che e' pronto.
public class ScaricoService extends Service {
    private static final String CANALE = "scarico_aggiornamento";
    private static final String CANALE_PRONTO = "aggiornamento_pronto";
    private static final int ID = 0x0A01;
    private static final int ID_PRONTO = 0x0A02;
    private static volatile boolean attivo = false;
    private static int ultima = -2;
    private PowerManager.WakeLock sveglia;

    public static void avvia(Context c) {
        attivo = true;
        ultima = -2;
        togliPronto(c);
        try {
            Intent i = new Intent(c, ScaricoService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) c.startForegroundService(i);
            else c.startService(i);
        } catch (Exception e) {
            attivo = false; // Android rifiuta il servizio: il download va avanti come prima
        }
    }

    public static void ferma(Context c) {
        attivo = false;
        c.stopService(new Intent(c, ScaricoService.class));
    }

    public static void avanzamento(Context c, int percento) {
        if (!attivo || percento == ultima) return;
        ultima = percento;
        c.getSystemService(NotificationManager.class).notify(ID, scarico(c, percento));
    }

    public static void pronto(Context c) {
        ferma(c);
        canale(c, CANALE_PRONTO, "Aggiornamento pronto", NotificationManager.IMPORTANCE_HIGH);
        c.getSystemService(NotificationManager.class).notify(ID_PRONTO,
                base(c, CANALE_PRONTO)
                        .setSmallIcon(android.R.drawable.stat_sys_download_done)
                        .setContentTitle("Aggiornamento pronto")
                        .setContentText("Tocca per installare")
                        .setAutoCancel(true)
                        .build());
    }

    public static void togliPronto(Context c) {
        c.getSystemService(NotificationManager.class).cancel(ID_PRONTO);
    }

    private static void canale(Context c, String id, String nome, int importanza) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        c.getSystemService(NotificationManager.class)
                .createNotificationChannel(new NotificationChannel(id, nome, importanza));
    }

    private static NotificationCompat.Builder base(Context c, String id) {
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, id);
        Intent apri = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (apri != null) {
            b.setContentIntent(PendingIntent.getActivity(c, 0, apri,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        return b;
    }

    private static Notification scarico(Context c, int percento) {
        canale(c, CANALE, "Download aggiornamento", NotificationManager.IMPORTANCE_LOW);
        return base(c, CANALE)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("Scarico l'aggiornamento")
                .setContentText(percento >= 0 ? percento + "%" : "In corso…")
                .setProgress(100, Math.max(percento, 0), percento < 0)
                .setOnlyAlertOnce(true)
                .setOngoing(true)
                .build();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        sveglia = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":scarico");
        sveglia.setReferenceCounted(false);
        sveglia.acquire(30L * 60L * 1000L);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(ID, scarico(this, -1), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(ID, scarico(this, -1));
        }
        if (!attivo) stopSelf();
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (sveglia != null && sveglia.isHeld()) sveglia.release();
        super.onDestroy();
    }
}
