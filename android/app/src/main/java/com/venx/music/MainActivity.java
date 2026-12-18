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
    // The lock screen card and the widget ask for the player itself, not for
    // whatever tab was open last. The request waits here until the web layer
    // takes it, so it works on a cold start and on a running app alike.
    static volatile String pendingOpen = null;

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
        if (pendingOpen != null) pushOpen();
    }

    // A running app gets told at once; a cold start is picked up by the web
    // layer asking for the request when it boots.
    private void pushOpen() {
        try {
            if (bridge != null && bridge.getWebView() != null) {
                bridge.getWebView().evaluateJavascript(
                        "(function(){try{if(window.__venxOpenPlayer)window.__venxOpenPlayer();}catch(e){}})()", null);
            }
        } catch (Throwable ignored) { /* the web layer will ask instead */ }
    }

    static String takeOpen() {
        String v = pendingOpen;
        pendingOpen = null;
        return v;
    }

    // Back is the app's own to decide. The web layer answers whether it used the
    // press; only when nothing claimed it does the app close, which means a
    // screen added later gets the right behaviour by claiming it rather than by
    // remembering to add a listener.
    private boolean backAnswered = false;

    @Override
    public void onBackPressed() {
        try {
            if (bridge != null && bridge.getWebView() != null) {
                bridge.getWebView().evaluateJavascript(
                        "(function(){try{return !!(window.__venxBack && window.__venxBack());}catch(e){return false;}})()",
                        value -> {
                            if (!"true".equals(value)) {
                                backAnswered = false;
                                MainActivity.super.onBackPressed();
                            }
                        });
                return;
            }
        } catch (Throwable ignored) { /* fall through to the platform */ }
        super.onBackPressed();
    }

    private void capture(Intent intent) {
        if (intent == null) return;
        String open = intent.getStringExtra("venx.open");
        if (open != null) pendingOpen = open;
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
