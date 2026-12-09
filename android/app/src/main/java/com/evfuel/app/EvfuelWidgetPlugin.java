package com.evfuel.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/** Ponte fra l'app (JavaScript) e Android: dati del widget e foto condivise da altre app. */
@CapacitorPlugin(name = "EvfuelWidget")
public class EvfuelWidgetPlugin extends Plugin {

    private static final String FILE_FOTO = "foto_condivisa.bin";
    private static final String PREFS_FOTO = "foto_condivisa";
    private static final int MAX_BYTE = 25 * 1024 * 1024;

    @PluginMethod
    public void aggiorna(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json mancante");
            return;
        }
        Context ctx = getContext();
        ctx.getSharedPreferences(EvfuelWidgetProvider.PREFS, Context.MODE_PRIVATE)
                .edit().putString(EvfuelWidgetProvider.CHIAVE, json).apply();
        EvfuelWidgetProvider.aggiornaTutti(ctx);
        call.resolve();
    }

    /** Restituisce la foto condivisa in attesa (base64 + tipo) e la elimina, oppure presente=false. */
    @PluginMethod
    public void fotoCondivisa(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("presente", false);
        try {
            Context ctx = getContext();
            File f = new File(ctx.getCacheDir(), FILE_FOTO);
            if (f.exists()) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                try (InputStream in = new java.io.FileInputStream(f)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                }
                String mime = ctx.getSharedPreferences(PREFS_FOTO, Context.MODE_PRIVATE).getString("mime", "image/jpeg");
                ret.put("base64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                ret.put("mime", mime);
                ret.put("presente", true);
                f.delete();
            }
        } catch (Exception e) {
            ret.put("presente", false);
        }
        call.resolve(ret);
    }

    /** Copia l'immagine ricevuta con ACTION_SEND nella cache dell'app. Vero se c'era una foto. */
    static boolean salvaFotoCondivisa(Context ctx, Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return false;
        String tipo = intent.getType();
        if (tipo == null || !tipo.startsWith("image/")) return false;
        Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri == null) return false;
        try (InputStream in = ctx.getContentResolver().openInputStream(uri);
             OutputStream out = new FileOutputStream(new File(ctx.getCacheDir(), FILE_FOTO))) {
            if (in == null) return false;
            byte[] buf = new byte[8192];
            int n, tot = 0;
            while ((n = in.read(buf)) > 0) {
                tot += n;
                if (tot > MAX_BYTE) return false;
                out.write(buf, 0, n);
            }
        } catch (Exception e) {
            return false;
        }
        ctx.getSharedPreferences(PREFS_FOTO, Context.MODE_PRIVATE).edit().putString("mime", tipo).apply();
        // la stessa intent non deve essere rielaborata alla ripresa dell'app
        intent.setAction(Intent.ACTION_MAIN);
        return true;
    }

    /** Dice alla pagina che e' arrivata una foto. */
    static void avvisaPagina(Bridge bridge) {
        if (bridge == null) return;
        PluginHandle h = bridge.getPlugin("EvfuelWidget");
        if (h != null && h.getInstance() instanceof EvfuelWidgetPlugin) {
            ((EvfuelWidgetPlugin) h.getInstance()).notifyListeners("fotoCondivisa", new JSObject());
        }
    }
}
