package com.venx.music;

import android.app.PendingIntent;
import android.content.Intent;

import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.exoplayer.ExoPlayer;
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
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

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
}
