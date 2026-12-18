package com.venx.music;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // A file handed over by another app - a voice note from WhatsApp, a track
    // from Telegram - waits here until the web layer picks it up.
    static volatile String pendingUri = null;
    static volatile String pendingName = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VenxMediaPlugin.class);
        super.onCreate(savedInstanceState);
        capture(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        capture(intent);
    }

    private void capture(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        Uri data = intent.getData();
        if (Intent.ACTION_SEND.equals(action)) {
            data = (Uri) intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (data == null) return;
        if (!"content".equals(data.getScheme()) && !"file".equals(data.getScheme())) return;
        pendingUri = data.toString();
        pendingName = String.valueOf(intent.getStringExtra(Intent.EXTRA_TITLE));
    }
}
