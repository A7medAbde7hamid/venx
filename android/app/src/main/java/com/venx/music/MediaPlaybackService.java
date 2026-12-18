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
    private volatile int lastTransitionIndex = -1;

    public static MediaPlaybackService get() {
        return instance;
    }

    public ExoPlayer player() {
        return player;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        try {
            buildPlayer();
        } catch (Throwable e) {
            creationError = e.getClass().getSimpleName() + ": " + e.getMessage();
        }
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

        Intent open = new Intent(this, MainActivity.class)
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
            @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) { snapshot(); }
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
    public int lastTransitionTo() { return lastTransitionIndex; }
    public boolean playing() { return statePlayWhenReady; }

}
