package com.evfuel.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.os.Build;

import androidx.core.app.NotificationCompat;

// Android lo avvia appena l'aggiornamento dell'app e' finito (la nuova versione e' gia' installata):
// manda la notifica "Aggiornamento installato", anche se nel frattempo si sta usando un'altra app.
public class AggiornatoReceiver extends BroadcastReceiver {
    private static final String CANALE = "aggiornamento_installato";
    private static final int ID = 0x0A03;

    @Override
    public void onReceive(Context c, Intent intent) {
        if (intent == null || !Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        String versione = "";
        try {
            PackageInfo info = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            if (info.versionName != null) versione = info.versionName;
        } catch (Exception e) {
            // la notifica parte lo stesso, senza il numero
        }
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(new NotificationChannel(
                    CANALE, "Aggiornamento installato", NotificationManager.IMPORTANCE_HIGH));
        }
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CANALE)
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle("EVFuel aggiornato")
                .setContentText(versione.isEmpty() ? "Aggiornamento installato" : "Ora hai la versione " + versione)
                .setAutoCancel(true);
        Intent apri = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (apri != null) {
            b.setContentIntent(PendingIntent.getActivity(c, 0, apri,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        nm.notify(ID, b.build());
    }
}
