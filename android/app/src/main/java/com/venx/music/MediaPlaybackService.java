package com.venx.music;

import android.app.PendingIntent;
import android.content.Intent;

import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

/**
 * Holds the one ExoPlayer instance for the app. A mediaPlayback foreground
 * service is what keeps audio alive when the screen is off or the app is in
 * the background, and it is what publishes the media notification, the lock
 * screen controls and the Bluetooth/AVRCP session.
 */
public class MediaPlaybackService extends MediaSessionService {

    private static MediaPlaybackService instance;
    public static boolean isAlive() { return instance != null; }

    // The sleep timer lives here, not in the page: a WebView's timers are
    // throttled the moment the screen goes off, which is exactly when a sleep
    // timer matters.
    private static android.os.Handler sleepHandler;
    private static Runnable sleepRunnable;

    public static void setSleepAt(long endsAtMs) {
        MediaPlaybackService svc = instance;
        if (svc == null) return;
        cancelSleep();
        long delay = Math.max(0, endsAtMs - System.currentTimeMillis());
        sleepHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        sleepRunnable = () -> {
            try {
                if (svc.player != null) { svc.player.pause(); }
                svc.getSharedPreferences("venx_prefs", MODE_PRIVATE).edit().remove("sleepEndsAt").apply();
            } catch (Throwable ignored) {}
        };
        sleepHandler.postDelayed(sleepRunnable, delay);
        svc.getSharedPreferences("venx_prefs", MODE_PRIVATE).edit().putLong("sleepEndsAt", endsAtMs).apply();
    }

    public static void cancelSleep() {
        try { if (sleepHandler != null && sleepRunnable != null) sleepHandler.removeCallbacks(sleepRunnable); } catch (Throwable ignored) {}
        sleepRunnable = null;
        MediaPlaybackService svc = instance;
        if (svc != null) svc.getSharedPreferences("venx_prefs", MODE_PRIVATE).edit().remove("sleepEndsAt").apply();
    }
    public static String creationError = null;
    private ExoPlayer player;
    private MediaSession session;

    // Everything the rest of the app is allowed to read about playback lives in
    // these plain fields, written on the main thread as the player changes. Any
    // other thread can read them safely; nothing outside the main thread ever
    // touches the ExoPlayer instance itself, which is what crashed the app when
    // Device check was opened.
    private volatile boolean statePlayWhenReady = false;
    private volatile int statePlaybackState = 1;
    private volatile int stateItemCount = 0;
    private volatile int stateIndex = 0;
    private volatile long statePositionMs = 0;
    private volatile int stateSessionId = 0;
    private volatile boolean stateReady = false;
    private volatile boolean stateHasNext = false;
    private volatile boolean stateHasPrev = false;
    private volatile long loadStartedAt = 0;
    private volatile long firstAudioAt = 0;
    private volatile long loadLatencyMs = -1;
    // Gapless is a claim we can measure instead of hope for: the wall-clock gap
    // between the previous item reaching its end and the next one starting.
    private volatile long nearEndAtMs = 0;
    private volatile long lastTransitionAtMs = 0;
    private volatile long lastTransitionGapMs = -1;
    // A call takes audio focus away. The platform player pauses and gives it
    // back only if it was playing, and these two counters are the phone's own
    // record that it happened, so "does a call stop the music" needs no guess.
    private volatile int focusPauses = 0;
    private volatile int focusResumes = 0;
    private volatile long lastFocusAtMs = 0;
    private volatile int lastTransitionIndex = -1;

    public static MediaPlaybackService get() {
        return instance;
    }

    public ExoPlayer player() {
        return player;
    }

    // A connected pair of headphones is a reason to resume, but only when he
    // asked for it, and never for the phone's own speaker. This lives in the
    // service so it works with the app in the background or closed.
    private android.content.BroadcastReceiver routeReceiver;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        try {
            buildPlayer();
        } catch (Throwable e) {
            creationError = e.getClass().getSimpleName() + ": " + e.getMessage();
        }
        registerRouteReceiver();
        try {
            long endsAt = getSharedPreferences("venx_prefs", MODE_PRIVATE).getLong("sleepEndsAt", 0);
            if (endsAt > 0) {
                if (endsAt <= System.currentTimeMillis()) {
                    getSharedPreferences("venx_prefs", MODE_PRIVATE).edit().remove("sleepEndsAt").apply();
                } else {
                    setSleepAt(endsAt);
                }
            }
        } catch (Throwable ignored) {}
    }

    private void registerRouteReceiver() {
        try {
            routeReceiver = new android.content.BroadcastReceiver() {
                @Override public void onReceive(android.content.Context c, android.content.Intent i) {
                    try {
                        String action = i.getAction();
                        boolean connected = false;
                        String kind = null;
                        if (android.media.AudioManager.ACTION_HEADSET_PLUG.equals(action)) {
                            connected = i.getIntExtra("state", 0) == 1;
                            kind = "wired";
                        } else if ("android.bluetooth.a2dp.profile.action.CONNECTION_STATE_CHANGED".equals(action)) {
                            int st = i.getIntExtra("android.bluetooth.profile.extra.STATE", -1);
                            connected = st == 2;   // STATE_CONNECTED
                            kind = "bluetooth";
                        }
                        if (!connected || kind == null) return;
                        android.content.SharedPreferences sp = getSharedPreferences("venx_prefs", MODE_PRIVATE);
                        boolean want = "wired".equals(kind) ? sp.getBoolean("autoWired", false) : sp.getBoolean("autoBluetooth", false);
                        if (!want) return;
                        if (player == null) return;
                        if (player.isPlaying()) return;
                        if (player.getMediaItemCount() == 0) {
                            String uri = sp.getString("lastUri", null);
                            if (uri == null) return;
                            androidx.media3.common.MediaMetadata.Builder md = new androidx.media3.common.MediaMetadata.Builder()
                                    .setTitle(sp.getString("lastTitle", ""))
                                    .setArtist(sp.getString("lastArtist", ""));
                            player.setMediaItem(new androidx.media3.common.MediaItem.Builder()
                                    .setUri(android.net.Uri.parse(uri))
                                    .setMediaMetadata(md.build())
                                    .build(), (long) sp.getLong("lastPosMs", 0));
                            player.prepare();
                        }
                        player.play();
                    } catch (Throwable ignored) { /* a route change must never crash the service */ }
                }
            };
            android.content.IntentFilter f = new android.content.IntentFilter();
            f.addAction(android.media.AudioManager.ACTION_HEADSET_PLUG);
            f.addAction("android.bluetooth.a2dp.profile.action.CONNECTION_STATE_CHANGED");
            registerReceiver(routeReceiver, f);
        } catch (Throwable ignored) {}
    }

    private void buildPlayer() {
        // The notification is the app's face on the lock screen and in the shade.
        // It gets an explicit channel, an explicit small icon and an explicit id,
        // so nothing depends on a default resource that may not exist in this app.
        DefaultMediaNotificationProvider provider =
                new DefaultMediaNotificationProvider.Builder(this)
                        .setChannelId("venx_playback")
                        .setChannelName(R.string.playback_channel_name)
                        .setNotificationId(1041)
                        .build();
        provider.setSmallIcon(R.drawable.ic_stat_venx);
        setMediaNotificationProvider(provider);

        player = new ExoPlayer.Builder(this).build();
        player.setAudioAttributes(
                new AudioAttributes.Builder()
                        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                        .setUsage(C.USAGE_MEDIA)
                        .build(),
                true);
        player.setHandleAudioBecomingNoisy(true);
        // Gapless: an album should not have a hole between tracks. ExoPlayer
        // already joins MP3 and AAC frames whose files carry the priming
        // information; this makes sure it never pauses at a media boundary.
        player.setPauseAtEndOfMediaItems(false);

        // Tapping the card means "show me the player", not "show me the tab I
        // left open last".
        Intent open = new Intent(this, MainActivity.class)
                .putExtra("venx.open", "player")
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        session = new MediaSession.Builder(this, player)
                .setSessionActivity(contentIntent)
                .build();

        // The compact card shows three buttons and Android picks them from what
        // the session offers. Say explicitly which three, in this order, so next
        // is never the one that gets dropped.
        // What the system sees, so the app can report why a button is missing
        // instead of guessing. Device check prints these two facts.

        player.addListener(new Player.Listener() {
            @Override public void onMediaItemTransition(androidx.media3.common.MediaItem item, int reason) {
                lastTransitionAtMs = System.currentTimeMillis();
                lastTransitionGapMs = nearEndAtMs > 0 ? lastTransitionAtMs - nearEndAtMs : -1;
                nearEndAtMs = 0;
                lastTransitionIndex = player == null ? -1 : player.getCurrentMediaItemIndex();
                snapshot();
            }
            @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                if (reason == androidx.media3.common.Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS) {
                    focusPauses++;
                    lastFocusAtMs = System.currentTimeMillis();
                } else if (playWhenReady && lastFocusAtMs > 0) {
                    // focus came back and the player picked the track up again
                    focusResumes++;
                }
                snapshot();
            }
            @Override public void onPlaybackStateChanged(int playbackState) { snapshot(); }
            @Override public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying && loadStartedAt > 0 && firstAudioAt == 0) {
                    firstAudioAt = System.currentTimeMillis();
                    loadLatencyMs = firstAudioAt - loadStartedAt;
                }
                snapshot();
            }
        });
        snapshot();
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    // Swiping the app out of recents must not stop the music: the service keeps
    // the session alive while something is playing, and only lets go when it is
    // paused and the task is gone.
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady()) {
            stopSelf();
        }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try { if (routeReceiver != null) unregisterReceiver(routeReceiver); } catch (Throwable ignored) {}
        if (session != null) {
            session.release();
            session = null;
        }
        if (player != null) {
            player.release();
            player = null;
        }
        instance = null;
        super.onDestroy();
    }

    // Called on the main thread only, from the player listener and from onStart.
    private void snapshot() {
        try {
            // the widget mirrors whatever the session says, on the main thread
            try {
                androidx.media3.common.MediaMetadata meta = player.getMediaMetadata();
                android.graphics.Bitmap art = null;
                byte[] data = meta.artworkData;
                if (data != null && data.length > 0) {
                    art = android.graphics.BitmapFactory.decodeByteArray(data, 0, data.length);
                }
                VenxWidgetProvider.refresh(this, meta, player.isPlaying(), art);
            } catch (Throwable ignored) { /* a widget update must never break playback */ }
            if (player == null) { stateReady = false; return; }
            statePlayWhenReady = player.getPlayWhenReady();
            statePlaybackState = player.getPlaybackState();
            stateItemCount = player.getMediaItemCount();
            stateIndex = player.getCurrentMediaItemIndex();
            statePositionMs = player.getCurrentPosition();
            stateSessionId = player.getAudioSessionId();
            stateHasNext = player.getAvailableCommands().contains(
                    androidx.media3.common.Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM);
            stateHasPrev = player.getAvailableCommands().contains(
                    androidx.media3.common.Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM);
            long dur = player.getDuration();
            if (dur > 0 && player.getCurrentPosition() >= dur - 400 && nearEndAtMs == 0) {
                nearEndAtMs = System.currentTimeMillis();
            }
            stateReady = true;
        } catch (Throwable ignored) { /* a snapshot must never break playback */ }
    }

    /** Safe from any thread: reads the cached fields, never the player. */
    public String describe() {
        if (!stateReady) return "no player";
        return "playWhenReady=" + statePlayWhenReady
                + " state=" + statePlaybackState
                + " items=" + stateItemCount
                + " index=" + stateIndex
                + " session=" + (session != null);
    }

    public int sessionId() { return stateSessionId; }
    public boolean hasNext() { return stateHasNext; }
    public void markLoadStart() { loadStartedAt = System.currentTimeMillis(); firstAudioAt = 0; loadLatencyMs = -1; }
    public long loadLatency() { return loadLatencyMs; }
    public boolean hasPrev() { return stateHasPrev; }

    /** The measured gap across the last track change, in ms, or -1 if unknown. */
    public long lastTransitionGap() { return lastTransitionGapMs; }
    public int focusPauses() { return focusPauses; }
    public int focusResumes() { return focusResumes; }
    public long lastFocusAt() { return lastFocusAtMs; }
    public int lastTransitionTo() { return lastTransitionIndex; }
    public boolean playing() { return statePlayWhenReady; }

}
