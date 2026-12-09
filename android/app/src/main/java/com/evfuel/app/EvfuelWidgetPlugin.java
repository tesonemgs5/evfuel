package com.evfuel.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;

/** Ponte fra l'app (JavaScript) e Android: dati del widget e foto condivise da altre app. */
@CapacitorPlugin(name = "EvfuelWidget")
public class EvfuelWidgetPlugin extends Plugin {

    private static final String PREFS_FOTO = "foto_condivisa";
    private static final int MAX_FOTO = 6;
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

    /** Restituisce le foto condivise in attesa (base64 + tipo) e le elimina. */
    @PluginMethod
    public void fotoCondivisa(PluginCall call) {
        JSArray foto = new JSArray();
        Context ctx = getContext();
        try {
            for (int i = 0; i < MAX_FOTO; i++) {
                File f = new File(ctx.getCacheDir(), "foto_condivisa_" + i + ".bin");
                if (!f.exists()) continue;
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                try (InputStream in = new FileInputStream(f)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                }
                JSObject o = new JSObject();
                o.put("base64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                o.put("mime", ctx.getSharedPreferences(PREFS_FOTO, Context.MODE_PRIVATE).getString("mime_" + i, "image/jpeg"));
                foto.put(o);
                f.delete();
            }
        } catch (Exception e) {
            // si restituisce quanto letto finora
        }
        JSObject ret = new JSObject();
        ret.put("foto", foto);
        call.resolve(ret);
    }

    private static final int MAX_FOTO_SCELTA = 12;

    /** Legge dagli appunti di Android tutte le immagini copiate. */
    @PluginMethod
    public void leggiAppunti(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            ArrayList<Uri> uris = new ArrayList<>();
            try {
                ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                ClipData clip = cm != null ? cm.getPrimaryClip() : null;
                if (clip != null) {
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) uris.add(u);
                    }
                }
            } catch (Exception e) {
                // appunti non leggibili: elenco vuoto
            }
            consegna(call, uris);
        });
    }

    /** Apre la Galleria del telefono (con le date) per scegliere piu' foto. */
    @PluginMethod
    public void scegliFoto(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_PICK);
        intent.setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        PackageManager pm = getContext().getPackageManager();
        String[] gallerie = {"com.sec.android.gallery3d", "com.miui.gallery", "com.coloros.gallery3d", "com.oneplus.gallery", "com.android.gallery3d"};
        for (String pkg : gallerie) {
            Intent prova = new Intent(intent);
            prova.setPackage(pkg);
            if (prova.resolveActivity(pm) != null) { intent = prova; break; }
        }
        startActivityForResult(call, intent, "risultatoScelta");
    }

    @ActivityCallback
    private void risultatoScelta(PluginCall call, ActivityResult result) {
        if (call == null) return;
        ArrayList<Uri> uris = new ArrayList<>();
        Intent d = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && d != null) {
            ClipData cd = d.getClipData();
            if (cd != null) {
                for (int i = 0; i < cd.getItemCount(); i++) {
                    Uri u = cd.getItemAt(i).getUri();
                    if (u != null) uris.add(u);
                }
            } else if (d.getData() != null) {
                uris.add(d.getData());
            }
        }
        consegna(call, uris);
    }

    /** Legge le immagini degli indirizzi dati e le restituisce come base64 + tipo. */
    private void consegna(PluginCall call, ArrayList<Uri> uris) {
        final Context ctx = getContext();
        new Thread(() -> {
            JSArray foto = new JSArray();
            for (Uri uri : uris) {
                if (foto.length() >= MAX_FOTO_SCELTA) break;
                try {
                    String tipo = ctx.getContentResolver().getType(uri);
                    if (tipo == null || !tipo.startsWith("image/")) continue;
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    boolean troppo = false;
                    try (InputStream in = ctx.getContentResolver().openInputStream(uri)) {
                        if (in == null) continue;
                        byte[] buf = new byte[8192];
                        int n, tot = 0;
                        while ((n = in.read(buf)) > 0) {
                            tot += n;
                            if (tot > MAX_BYTE) { troppo = true; break; }
                            bos.write(buf, 0, n);
                        }
                    }
                    if (troppo) continue;
                    JSObject o = new JSObject();
                    o.put("base64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                    o.put("mime", tipo);
                    foto.put(o);
                } catch (Exception e) {
                    // foto non leggibile: si salta
                }
            }
            JSObject ret = new JSObject();
            ret.put("foto", foto);
            call.resolve(ret);
        }).start();
    }

    /** Copia le immagini ricevute con ACTION_SEND / SEND_MULTIPLE nella cache dell'app. Vero se ne ha salvata almeno una. */
    @SuppressWarnings("deprecation")
    static boolean salvaFotoCondivisa(Context ctx, Intent intent) {
        if (intent == null) return false;
        String azione = intent.getAction();
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(azione)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(azione)) {
            ArrayList<Uri> l = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        } else {
            return false;
        }
        String tipoIntent = intent.getType();
        int salvate = 0;
        for (Uri uri : uris) {
            if (salvate >= MAX_FOTO) break;
            String tipo = ctx.getContentResolver().getType(uri);
            if (tipo == null) tipo = tipoIntent;
            if (tipo == null || !tipo.startsWith("image/")) continue;
            try (InputStream in = ctx.getContentResolver().openInputStream(uri);
                 OutputStream out = new FileOutputStream(new File(ctx.getCacheDir(), "foto_condivisa_" + salvate + ".bin"))) {
                if (in == null) continue;
                byte[] buf = new byte[8192];
                int n, tot = 0;
                boolean troppo = false;
                while ((n = in.read(buf)) > 0) {
                    tot += n;
                    if (tot > MAX_BYTE) { troppo = true; break; }
                    out.write(buf, 0, n);
                }
                if (troppo) continue;
            } catch (Exception e) {
                continue;
            }
            ctx.getSharedPreferences(PREFS_FOTO, Context.MODE_PRIVATE).edit().putString("mime_" + salvate, tipo).apply();
            salvate++;
        }
        // la stessa intent non deve essere rielaborata alla ripresa dell'app
        intent.setAction(Intent.ACTION_MAIN);
        return salvate > 0;
    }

    /** Dice alla pagina che sono arrivate delle foto. */
    static void avvisaPagina(Bridge bridge) {
        if (bridge == null) return;
        PluginHandle h = bridge.getPlugin("EvfuelWidget");
        if (h != null && h.getInstance() instanceof EvfuelWidgetPlugin) {
            ((EvfuelWidgetPlugin) h.getInstance()).notifyListeners("fotoCondivisa", new JSObject());
        }
    }
}
