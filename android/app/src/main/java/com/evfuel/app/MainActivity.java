package com.evfuel.app;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // il plugin del widget va registrato PRIMA di super.onCreate
        registerPlugin(EvfuelWidgetPlugin.class);
        registerPlugin(EvfuelUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        // foto condivisa che ha avviato l'app (avvio a freddo)
        EvfuelWidgetPlugin.salvaFotoCondivisa(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // foto condivisa mentre l'app e' gia' aperta: avvisa la pagina
        if (EvfuelWidgetPlugin.salvaFotoCondivisa(this, intent)) {
            EvfuelWidgetPlugin.avvisaPagina(getBridge());
        }
    }
}
