package com.venx.music;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.concurrent.TimeUnit;
import android.content.ComponentName;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * The Android side of Venx: reads the device media library (no copies, no
 * broad storage access) and drives the ExoPlayer in MediaPlaybackService so
 * playback survives the app going to the background.
 */
@CapacitorPlugin(name = "VenxMedia")
public class VenxMediaPlugin extends Plugin {

    private static final int REQ_PERMISSIONS = 7101;
    private static final String MEDIA_URI = "content://media/external/audio/media/";

    private PluginCall permissionCall;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable ticker;
    private boolean endedSent = false;
    private static String lastError = null;
    private Equalizer equalizer = null;
    private int equalizerSession = -1;
    private static boolean errorListenerAttached = false;

    // ---------------- permissions ----------------

    private String audioPermission() {
        return Build.VERSION.SDK_INT >= 33
                ? Manifest.permission.READ_MEDIA_AUDIO
                : Manifest.permission.READ_EXTERNAL_STORAGE;
    }

    private boolean hasAudioPermission() {
        return ContextCompat.checkSelfPermission(getContext(), audioPermission())
                == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void hasPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasAudioPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (hasAudioPermission()) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
            return;
        }
        if (getActivity() == null) {
            call.reject("No activity");
            return;
        }
        permissionCall = call;
        List<String> perms = new ArrayList<>();
        perms.add(audioPermission());
        if (Build.VERSION.SDK_INT >= 33) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        getActivity().requestPermissions(perms.toArray(new String[0]), REQ_PERMISSIONS);
    }

    @Override
    protected void handleRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == 4711 && pendingBt != null) {
            boolean ok = grantResults.length > 0
                    && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            JSObject bt = new JSObject();
            bt.put("granted", ok);
            pendingBt.resolve(bt);
            pendingBt = null;
            return;
        }
        if (requestCode != REQ_PERMISSIONS || permissionCall == null) return;
        JSObject ret = new JSObject();
        boolean granted = hasAudioPermission();
        ret.put("ok", granted);
        if (!granted) {
            ret.put("message", "Venx needs access to your audio files to build the library. Nothing leaves the device.");
        }
        permissionCall.resolve(ret);
        permissionCall = null;
    }

    // ---------------- library scan ----------------

    @PluginMethod
    public void scan(PluginCall call) {
        if (!hasAudioPermission()) {
            JSObject ret = new JSObject();
            ret.put("tracks", new JSArray());
            ret.put("needsPermission", true);
            call.resolve(ret);
            return;
        }
        final PluginCall pending = call;
        // The query can take seconds on a big library; never on the UI thread.
        new Thread(new Runnable() {
            @Override
            public void run() {
                JSArray out = new JSArray();
                int seen = 0;
                String error = null;
                ContentResolver cr = getContext().getContentResolver();
                String[] projection = new String[]{
                        MediaStore.Audio.Media._ID,
                        MediaStore.Audio.Media.TITLE,
                        MediaStore.Audio.Media.ARTIST,
                        MediaStore.Audio.Media.ALBUM,
                        MediaStore.Audio.Media.ALBUM_ARTIST,
                        MediaStore.Audio.Media.ALBUM_ID,
                        MediaStore.Audio.Media.DURATION,
                        MediaStore.Audio.Media.SIZE,
                        MediaStore.Audio.Media.TRACK,
                        MediaStore.Audio.Media.YEAR,
                        MediaStore.Audio.Media.DATA,
                        MediaStore.Audio.Media.DISPLAY_NAME,
                        MediaStore.Audio.Media.DATE_MODIFIED,
                        MediaStore.Audio.Media.MIME_TYPE,
                };
                // No IS_MUSIC filter: Android's own flag hides plenty of real
                // files (no album tag, unusual folders). Take everything the
                // media database knows about and filter by duration below.
                String selection = MediaStore.Audio.Media.DURATION + " > 10000";
                Cursor c = null;
                try {
                    c = cr.query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, projection, selection, null,
                            MediaStore.Audio.Media.TITLE + " COLLATE NOCASE ASC");
                    if (c != null) {
                        int idCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
                        int titleCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
                        int artistCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
                        int albumCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
                        int albumArtistCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ARTIST);
                        int albumIdCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID);
                        int durCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION);
                        int sizeCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE);
                        int trackCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TRACK);
                        int yearCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.YEAR);
                        int dataCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DATA);
                        int nameCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME);
                        int modCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_MODIFIED);
                        int mimeCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE);
                        while (c.moveToNext()) {
                            seen++;
                            JSObject t = new JSObject();
                            long id = c.getLong(idCol);
                            t.put("id", id);
                            t.put("uri", MEDIA_URI + id);
                            t.put("title", c.getString(titleCol));
                            t.put("artist", c.getString(artistCol));
                            t.put("album", c.getString(albumCol));
                            t.put("albumArtist", c.getString(albumArtistCol));
                            t.put("albumId", c.getLong(albumIdCol));
                            t.put("duration", c.getLong(durCol));
                            t.put("size", c.getLong(sizeCol));
                            t.put("track", c.getInt(trackCol) % 1000);
                            t.put("year", c.getString(yearCol));
                            t.put("mtime", c.getLong(modCol) * 1000L);
                            t.put("mime", c.getString(mimeCol));
                            String path = c.getString(dataCol);
                            t.put("path", path);
                            t.put("folder", folderOf(path));
                            t.put("name", c.getString(nameCol));
                            out.put(t);
                        }
                    }
                } catch (Exception e) {
                    error = e.getClass().getSimpleName() + ": " + e.getMessage();
                } finally {
                    if (c != null) c.close();
                }
                JSObject ret = new JSObject();
                ret.put("tracks", out);
                ret.put("scanned", seen);
                if (error != null) ret.put("error", error);
                pending.resolve(ret);
            }
        }).start();
    }

    @PluginMethod
    public void diagnostics(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("sdk", Build.VERSION.SDK_INT);
        ret.put("permission", hasAudioPermission());
        ret.put("permissionName", audioPermission());
        ret.put("serviceAlive", MediaPlaybackService.get() != null);
        ret.put("serviceError", MediaPlaybackService.creationError);
        ret.put("lastError", lastError);
        // what the media session itself thinks: this is the row that says whether
        // the phone has a notification to show at all
        MediaPlaybackService svc = MediaPlaybackService.get();
        ret.put("session", svc == null ? "no service" : svc.describe());
        ret.put("loadLatencyMs", svc == null ? -1 : svc.loadLatency());
        ret.put("hasNext", svc != null && svc.hasNext());
        ret.put("hasPrev", svc != null && svc.hasPrev());
        ret.put("transitionGapMs", svc == null ? -1 : svc.lastTransitionGap());
        ret.put("transitionTo", svc == null ? -1 : svc.lastTransitionTo());
        ret.put("focusPauses", svc == null ? 0 : svc.focusPauses());
        ret.put("focusResumes", svc == null ? 0 : svc.focusResumes());
        ret.put("lastFocusAtMs", svc == null ? 0 : svc.lastFocusAt());
        // Facts the phone itself can confirm, so nobody has to be asked to look.
        try {
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            boolean posted = false;
            if (nm != null) {
                for (android.service.notification.StatusBarNotification sbn : nm.getActiveNotifications()) {
                    if (sbn.getId() == 1041) { posted = true; break; }
                }
            }
            ret.put("notificationPosted", posted);
        } catch (Throwable e) {
            ret.put("notificationPosted", "unknown");
        }
        try {
            boolean allowed = Build.VERSION.SDK_INT < 33
                    || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED;
            ret.put("notificationsAllowed", allowed);
        } catch (Throwable e) {
            ret.put("notificationsAllowed", "unknown");
        }
        try {
            android.media.AudioManager am =
                    (android.media.AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            ret.put("musicActive", am != null && am.isMusicActive());
        } catch (Throwable e) {
            ret.put("musicActive", "unknown");
        }
        try {
            ContentResolver cr = getContext().getContentResolver();
            Cursor c = cr.query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                    new String[]{MediaStore.Audio.Media._ID}, null, null, null);
            ret.put("mediaRows", c == null ? -1 : c.getCount());
            if (c != null) c.close();
        } catch (Exception e) {
            ret.put("mediaRows", -1);
            ret.put("mediaError", String.valueOf(e.getMessage()));
        }
        call.resolve(ret);
    }

    private String folderOf(String path) {
        if (path == null) return "";
        int i = path.lastIndexOf('/');
        return i > 0 ? path.substring(0, i) : "";
    }

    private static final java.util.HashMap<String, String> ART_CACHE = new java.util.HashMap<>();

    @PluginMethod
    public void getArtwork(PluginCall call) {
        String albumId = call.getString("albumId");
        String trackId = call.getString("trackId");
        String key = (trackId != null ? trackId : "") + "/" + (albumId != null ? albumId : "");
        JSObject ret = new JSObject();
        if (ART_CACHE.containsKey(key)) {
            ret.put("dataUrl", ART_CACHE.get(key));
            call.resolve(ret);
            return;
        }
        try {
            byte[] art = null;
            if (trackId != null) art = embeddedArt(Uri.parse(MEDIA_URI + trackId));
            if (art == null && albumId != null && albumId.length() > 0) {
                Uri albumUri = ContentUris.withAppendedId(
                        Uri.parse("content://media/external/audio/albumart"), Long.parseLong(albumId));
                art = embeddedArt(albumUri);
            }
            if (art != null) {
                // Never decode a full-size scan into memory: a 4000px cover is
                // 64MB as a bitmap and that is an OOM on a phone.
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(art, 0, art.length, bounds);
                int sample = 1;
                int maxSide = Math.max(bounds.outWidth, bounds.outHeight);
                while (maxSide / sample > 640) sample *= 2;

                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = sample;
                Bitmap bmp = BitmapFactory.decodeByteArray(art, 0, art.length, opts);
                if (bmp != null) {
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    bmp.compress(Bitmap.CompressFormat.JPEG, 82, bos);
                    bmp.recycle();
                    String dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                    ART_CACHE.put(key, dataUrl);
                    ret.put("dataUrl", dataUrl);
                }
            }
        } catch (Throwable ignored) {
        }
        call.resolve(ret);
    }

    private byte[] embeddedArt(Uri uri) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(getContext(), uri);
            return r.getEmbeddedPicture();
        } catch (Throwable e) {
            return null;
        } finally {
            try { r.release(); } catch (Throwable ignored) {}
        }
    }

    // ---------------- playback ----------------
    // Capacitor runs plugin methods on its own "CapacitorPlugins" thread.
    // ExoPlayer is single-threaded and throws IllegalStateException if it is
    // touched from anywhere but the main thread, so every call that reaches the
    // player is posted to the main looper. One helper, used everywhere.

    private void onMain(Runnable work) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            work.run();
        } else {
            handler.post(work);
        }
    }

    private boolean itemListenerAttached = false;

    // When ExoPlayer moves to another item on its own (the track ended, or the
    // notification's next was pressed), the web layer has to hear about it or
    // its idea of the current track drifts from what is playing.
    private void attachItemListener(ExoPlayer p) {
        if (p == null || itemListenerAttached) return;
        itemListenerAttached = true;
        p.addListener(new Player.Listener() {
            @Override
            public void onMediaItemTransition(androidx.media3.common.MediaItem item, int reason) {
                JSObject ev = new JSObject();
                ev.put("index", p.getCurrentMediaItemIndex());
                ev.put("reason", reason);
                notifyListeners("itemChanged", ev);
            }
        });
    }

    private ExoPlayer player() {
        MediaPlaybackService svc = MediaPlaybackService.get();
        return svc == null ? null : svc.player();
    }

    // A MediaController is how the service is meant to be started: connecting to
    // the session brings the service up and keeps the session (and therefore the
    // notification) alive, instead of starting the service and hoping a player
    // appears before the timeout.
    private MediaController controller = null;
    private ListenableFuture<MediaController> controllerFuture = null;

    private MediaController controllerBlocking(long ms) {
        if (controller != null && controller.isConnected()) return controller;
        Context ctx = getContext();
        try {
            SessionToken token = new SessionToken(ctx, new ComponentName(ctx, MediaPlaybackService.class));
            controllerFuture = new MediaController.Builder(ctx, token).buildAsync();
            controller = controllerFuture.get(ms, TimeUnit.MILLISECONDS);
            return controller;
        } catch (Throwable e) {
            lastError = "controller: " + e;
            return null;
        }
    }

    private boolean ensureService() {
        if (controllerBlocking(1500) != null) {
            // A controller only *binds*. A bound service can be torn down the
            // moment the last client goes away, which is exactly what happens
            // when the screen locks and the WebView lets go. Starting it as well
            // makes it a started service, which is what survives in the
            // background; Media3 then promotes it to foreground when playback
            // begins and posts the media notification.
            try {
                Context ctx = getContext();
                ctx.startService(new Intent(ctx, MediaPlaybackService.class));
            } catch (Throwable e) {
                lastError = "startService: " + e;
            }
            return true;
        }
        // Never call player() from this thread: the service being alive is the
        // only thing this method needs to know.
        if (MediaPlaybackService.get() != null) return true;
        Context ctx = getContext();
        try {
            ctx.startService(new Intent(ctx, MediaPlaybackService.class));
        } catch (Throwable e) {
            lastError = "startService: " + e;
            return false;
        }
        long deadline = System.currentTimeMillis() + 800;
        while (MediaPlaybackService.get() == null && System.currentTimeMillis() < deadline) {
            try { Thread.sleep(20); } catch (InterruptedException ignored) {}
        }
        return MediaPlaybackService.get() != null;
    }

    @PluginMethod
    public void load(PluginCall call) {
        final JSObject ret = new JSObject();
        try { MediaPlaybackService svc0 = MediaPlaybackService.get(); if (svc0 != null) svc0.markLoadStart(); } catch (Throwable ignored) {}
        if (!ensureService()) {
            ret.put("error", "service");
            ret.put("message", lastError != null ? lastError
                    : (MediaPlaybackService.creationError != null ? MediaPlaybackService.creationError
                    : "player service did not start"));
            call.resolve(ret);
            return;
        }
        final String uri = call.getString("uri");
        final String title = call.getString("title", "");
        final String artist = call.getString("artist", "");
        final String album = call.getString("album", "");
        final String artUrl = call.getString("artUrl");
        final double position = call.getDouble("position", 0d);
        if (uri == null) {
            ret.put("error", "uri");
            call.resolve(ret);
            return;
        }
        onMain(() -> {
            try {
                ExoPlayer p = player();
                if (p == null) {
                    ret.put("error", "service");
                    ret.put("message", "player is null");
                    call.resolve(ret);
                    return;
                }
                MediaMetadata.Builder meta = new MediaMetadata.Builder()
                        .setTitle(title)
                        .setArtist(artist)
                        .setAlbumTitle(album);
                if (artUrl != null && artUrl.startsWith("data:image")) {
                    int comma = artUrl.indexOf(',');
                    if (comma > 0) {
                        try {
                            byte[] art = Base64.decode(artUrl.substring(comma + 1), Base64.DEFAULT);
                            meta.setArtworkData(art, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
                        } catch (Throwable ignored) {}
                    }
                }
                MediaItem item = new MediaItem.Builder()
                        .setUri(Uri.parse(uri))
                        .setMediaMetadata(meta.build())
                        .build();
                try {
                    getContext().getSharedPreferences("venx_prefs", android.content.Context.MODE_PRIVATE).edit()
                            .putString("lastUri", uri)
                            .putString("lastTitle", title == null ? "" : title)
                            .putString("lastArtist", artist == null ? "" : artist)
                            .putLong("lastPosMs", (long) (position * 1000))
                            .apply();
                } catch (Throwable ignored) {}
                endedSent = false;
                if (!errorListenerAttached) {
                    errorListenerAttached = true;
                    p.addListener(new Player.Listener() {
                        @Override
                        public void onPlayerError(androidx.media3.common.PlaybackException error) {
                            lastError = "playback: " + error.getErrorCodeName() + " " + error.getMessage();
                            JSObject ev = new JSObject();
                            ev.put("message", lastError);
                            notifyListeners("error", ev);
                        }
                    });
                }
                MediaController c = controller;
                if (c != null && c.isConnected()) {
                    c.setMediaItem(item);
                    c.prepare();
                    if (position > 0) c.seekTo((long) (position * 1000));
                    c.play();
                } else {
                    p.setMediaItem(item);
                    p.prepare();
                    if (position > 0) p.seekTo((long) (position * 1000));
                    p.setPlayWhenReady(true);
                }
                startTicker();
                ret.put("ok", true);
            } catch (Throwable e) {
                lastError = e.getClass().getSimpleName() + ": " + e.getMessage();
                ret.put("error", "exception");
                ret.put("message", lastError);
            }
            call.resolve(ret);
        });
    }

    // ---------------- queue playback (gapless) ----------------
    // ExoPlayer only plays seamlessly when it owns the queue, so this hands it
    // the whole list at once. The old one-file-at-a-time path stays in place as
    // the fallback; nothing here runs unless the setting turns it on.
    @PluginMethod
    public void setPlaylist(PluginCall call) {
        try { MediaPlaybackService svc1 = MediaPlaybackService.get(); if (svc1 != null) svc1.markLoadStart(); } catch (Throwable ignored) {}
        final JSArray items = call.getArray("items");
        final int startIndex = call.getInt("startIndex", 0);
        final double position = call.getDouble("position", 0d);
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                ExoPlayer p = player();
                if (p == null) { ret.put("ok", false); ret.put("error", "service"); call.resolve(ret); return; }
                if (items == null || items.length() == 0) { ret.put("ok", false); ret.put("error", "empty"); call.resolve(ret); return; }
                java.util.List<MediaItem> list = new java.util.ArrayList<>();
                for (int i = 0; i < items.length(); i++) {
                    org.json.JSONObject row = items.getJSONObject(i);
                    String uri = row.optString("uri", null);
                    if (uri == null || uri.isEmpty()) continue;
                    MediaMetadata.Builder meta = new MediaMetadata.Builder()
                            .setTitle(row.optString("title", ""))
                            .setArtist(row.optString("artist", ""))
                            .setAlbumTitle(row.optString("album", ""));
                    list.add(new MediaItem.Builder().setUri(Uri.parse(uri)).setMediaMetadata(meta.build()).build());
                }
                if (list.isEmpty()) { ret.put("ok", false); ret.put("error", "empty"); call.resolve(ret); return; }
                endedSent = false;
                attachErrorListener(p);
                attachItemListener(p);
                int index = Math.max(0, Math.min(startIndex, list.size() - 1));
                MediaController c = controller;
                if (c != null && c.isConnected()) {
                    c.setMediaItems(list, index, (long) (position * 1000));
                    c.prepare();
                    c.play();
                } else {
                    p.setMediaItems(list, index, (long) (position * 1000));
                    p.prepare();
                    p.setPlayWhenReady(true);
                }
                startTicker();
                ret.put("ok", true);
                ret.put("count", list.size());
            } catch (Throwable e) {
                lastError = "setPlaylist: " + e;
                ret.put("ok", false);
                ret.put("error", String.valueOf(e.getMessage()));
            }
            call.resolve(ret);
        });
    }

    // Asked once at boot: did the app come up from the card or the widget?
    @PluginMethod
    public void takeOpenRequest(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("open", MainActivity.takeOpen());
        call.resolve(ret);
    }

    // Queue edits happen on the phone's own player, not by re-sending the whole
    // list. Re-sending restarts the current track; moving one item does not.
    @PluginMethod
    public void moveQueueItem(PluginCall call) {
        final int from = call.getInt("from", -1);
        final int to = call.getInt("to", -1);
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                ExoPlayer p = player();
                int n = p == null ? 0 : p.getMediaItemCount();
                if (p == null || from < 0 || to < 0 || from >= n || to >= n) {
                    ret.put("ok", false); ret.put("error", "range"); call.resolve(ret); return;
                }
                p.moveMediaItem(from, to);
                ret.put("ok", true);
            } catch (Throwable e) {
                ret.put("ok", false); ret.put("error", String.valueOf(e.getMessage()));
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void removeQueueItem(PluginCall call) {
        final int index = call.getInt("index", -1);
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                ExoPlayer p = player();
                int n = p == null ? 0 : p.getMediaItemCount();
                if (p == null || index < 0 || index >= n) {
                    ret.put("ok", false); ret.put("error", "range"); call.resolve(ret); return;
                }
                p.removeMediaItem(index);
                ret.put("ok", true);
            } catch (Throwable e) {
                ret.put("ok", false); ret.put("error", String.valueOf(e.getMessage()));
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void insertQueueItems(PluginCall call) {
        final JSArray items = call.getArray("items");
        final int at = call.getInt("index", -1);
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                ExoPlayer p = player();
                if (p == null || items == null || items.length() == 0) {
                    ret.put("ok", false); ret.put("error", "empty"); call.resolve(ret); return;
                }
                java.util.List<MediaItem> list = new java.util.ArrayList<>();
                for (int i = 0; i < items.length(); i++) {
                    org.json.JSONObject row = items.getJSONObject(i);
                    String uri = row.optString("uri", null);
                    if (uri == null || uri.isEmpty()) continue;
                    MediaMetadata.Builder meta = new MediaMetadata.Builder()
                            .setTitle(row.optString("title", ""))
                            .setArtist(row.optString("artist", ""))
                            .setAlbumTitle(row.optString("album", ""));
                    list.add(new MediaItem.Builder().setUri(Uri.parse(uri)).setMediaMetadata(meta.build()).build());
                }
                if (list.isEmpty()) { ret.put("ok", false); ret.put("error", "empty"); call.resolve(ret); return; }
                int n = p.getMediaItemCount();
                int index = at < 0 ? n : Math.min(at, n);
                p.addMediaItems(index, list);
                ret.put("ok", true);
                ret.put("count", list.size());
            } catch (Throwable e) {
                ret.put("ok", false); ret.put("error", String.valueOf(e.getMessage()));
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void skipToIndex(PluginCall call) {
        final int index = call.getInt("index", 0);
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                MediaController c = controller;
                if (c != null && c.isConnected()) {
                    if (index < 0 || index >= c.getMediaItemCount()) { ret.put("ok", false); ret.put("error", "range"); call.resolve(ret); return; }
                    c.seekToDefaultPosition(index);
                    c.play();
                    ret.put("ok", true);
                    call.resolve(ret);
                    return;
                }
                ExoPlayer p = player();
                if (p == null) { ret.put("ok", false); call.resolve(ret); return; }
                int count = p.getMediaItemCount();
                if (index < 0 || index >= count) { ret.put("ok", false); ret.put("error", "range"); call.resolve(ret); return; }
                p.seekTo(index, 0);
                p.setPlayWhenReady(true);
                ret.put("ok", true);
            } catch (Throwable e) {
                ret.put("ok", false);
                ret.put("error", String.valueOf(e.getMessage()));
            }
            call.resolve(ret);
        });
    }

    private void attachErrorListener(ExoPlayer p) {
        if (errorListenerAttached) return;
        errorListenerAttached = true;
        p.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(androidx.media3.common.PlaybackException error) {
                lastError = "playback: " + error.getErrorCodeName() + " " + error.getMessage();
                JSObject ev = new JSObject();
                ev.put("message", lastError);
                notifyListeners("error", ev);
            }

            @Override
            public void onMediaItemTransition(MediaItem item, int reason) {
                JSObject ev = new JSObject();
                ev.put("index", p.getCurrentMediaItemIndex());
                ev.put("reason", reason);
                notifyListeners("itemChanged", ev);
            }
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        onMain(() -> {
            MediaController c = controller;
            if (c != null && c.isConnected()) { c.play(); startTicker(); call.resolve(); return; }
            ExoPlayer p = player();
            if (p != null) {
                p.setPlayWhenReady(true);
                startTicker();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        onMain(() -> {
            MediaController c = controller;
            if (c != null && c.isConnected()) { c.pause(); call.resolve(); return; }
            ExoPlayer p = player();
            if (p != null) p.setPlayWhenReady(false);
            call.resolve();
        });
    }

    @PluginMethod
    public void seek(PluginCall call) {
        final double seconds = call.getDouble("position", 0d);
        onMain(() -> {
            MediaController c = controller;
            if (c != null && c.isConnected()) { c.seekTo((long) (seconds * 1000)); call.resolve(); return; }
            ExoPlayer p = player();
            if (p != null) p.seekTo((long) (seconds * 1000));
            call.resolve();
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        final double v = call.getDouble("volume", 1d);
        onMain(() -> {
            ExoPlayer p = player();
            if (p != null) p.setVolume((float) v);
            call.resolve();
        });
    }

    // A script error in the web layer is a crash to the person holding the
    // phone, so it belongs in the same file the Device check reads.
    @PluginMethod
    public void appendCrash(PluginCall call) {
        final String body = call.getString("text", "");
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                java.io.File f = new java.io.File(getContext().getFilesDir(), VenxApp.CRASH_FILE);
                java.io.FileWriter w = new java.io.FileWriter(f, true);
                w.write("\n--- script error " + new java.util.Date() + " ---\n" + body + "\n");
                w.close();
                ret.put("ok", true);
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("error", String.valueOf(t.getMessage()));
            }
            call.resolve(ret);
        }).start();
    }

    // Reads the same file back. Without this the Device check row could only
    // ever say "no crash recorded", because writing and reading are separate
    // plugin methods and only the writer existed.
    @PluginMethod
    public void getCrashLog(PluginCall call) {
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                java.io.File f = new java.io.File(getContext().getFilesDir(), VenxApp.CRASH_FILE);
                if (!f.exists()) { ret.put("log", ""); call.resolve(ret); return; }
                java.io.FileInputStream in = new java.io.FileInputStream(f);
                byte[] buf = new byte[(int) Math.min(f.length(), 40000L)];
                int n = in.read(buf);
                in.close();
                String s = new String(buf, 0, Math.max(n, 0), "UTF-8");
                if (s.length() > 12000) s = s.substring(s.length() - 12000);
                ret.put("log", s);
            } catch (Throwable t) {
                ret.put("log", "");
                ret.put("error", String.valueOf(t.getMessage()));
            }
            call.resolve(ret);
        }).start();
    }

    @PluginMethod
    public void clearCrashLog(PluginCall call) {
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                java.io.File f = new java.io.File(getContext().getFilesDir(), VenxApp.CRASH_FILE);
                ret.put("ok", !f.exists() || f.delete());
            } catch (Throwable t) {
                ret.put("ok", false);
            }
            call.resolve(ret);
        }).start();
    }

    // ---------------- equaliser ----------------
    // An Android audio effect bound to the player's session. Everything here is
    // optional: a phone that refuses the effect still plays, it just sounds flat.

    // Loudness of a file, measured by decoding a slice of it. This is what makes
    // normalisation honest: the number comes from the audio, not from a tag the
    // file probably does not carry. Runs on a worker thread with a hard ceiling,
    // so a bad file costs one skipped track and never the app.

    // Hand a file to the rest of the phone through the share sheet. The WebView
    // download path is unreliable on Android and fails silently, which is the
    // worst way to fail when the user believes they just made a backup.

    // Headphones or a car kit appearing is a moment the app can act on: some
    // people want music to start, most do not want it starting at a desk. The
    // app only reports what was plugged in; the decision lives in settings.
    private android.media.AudioDeviceCallback deviceCallback;



    // A file downloaded by URL, straight to disk. The web layer cannot fetch a
    // Drive link (redirects, then CORS), so the phone does it and hands back a
    // path. HTML coming back instead of audio is the "not shared publicly" case.

    // The file another app handed over, taken once and then forgotten.
    @PluginMethod
    public void takeIncomingFile(PluginCall call) {
        JSObject ret = new JSObject();
        String uri = MainActivity.pendingUri;
        String name = MainActivity.pendingName;
        MainActivity.pendingUri = null;
        MainActivity.pendingName = null;
        ret.put("uri", uri == null ? "" : uri);
        ret.put("name", name == null ? "" : name);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadUrl(PluginCall call) {
        final String url = call.getString("url", "");
        final String name = call.getString("name", "download.mp3");
        if (url == null || url.isEmpty()) { call.reject("no url"); return; }
        new Thread(() -> {
            JSObject ret = new JSObject();
            java.net.HttpURLConnection conn = null;
            try {
                java.io.File dir = new java.io.File(getContext().getFilesDir(), "downloads");
                if (!dir.exists()) dir.mkdirs();
                String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                java.io.File out = new java.io.File(dir, System.currentTimeMillis() + "-" + safe);
                java.net.URL u = new java.net.URL(url);
                for (int hop = 0; hop < 6; hop++) {
                    conn = (java.net.HttpURLConnection) u.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "Venx/1.0");
                    int code = conn.getResponseCode();
                    String location = conn.getHeaderField("Location");
                    if (code >= 300 && code < 400 && location != null) {
                        u = new java.net.URL(u, location);
                        conn.disconnect();
                        continue;
                    }
                    break;
                }
                String type = conn == null ? "" : String.valueOf(conn.getContentType());
                if (type != null && type.contains("text/html")) {
                    // Drive answers with a page when the file is not public, or
                    // when it wants the virus-scan confirmation.
                    java.io.InputStream es = conn.getErrorStream() != null ? conn.getErrorStream() : conn.getInputStream();
                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    byte[] b = new byte[8192]; int r;
                    while ((r = es.read(b)) > 0 && bos.size() < 400000) bos.write(b, 0, r);
                    String html = bos.toString("UTF-8");
                    String token = null;
                    int at = html.indexOf("confirm=");
                    if (at > 0) {
                        int end = at + 8;
                        while (end < html.length() && "0123456789".indexOf(html.charAt(end)) >= 0) end++;
                        token = html.substring(at + 8, end);
                    }
                    if (token != null && !token.isEmpty()) {
                        String sep = url.contains("?") ? "&" : "?";
                        String retry = url + sep + "confirm=" + token;
                        ret.put("retry", retry);
                        ret.put("ok", false);
                        ret.put("reason", "confirm");
                        call.resolve(ret);
                        return;
                    }
                    ret.put("ok", false);
                    ret.put("reason", "not-shared");
                    call.resolve(ret);
                    return;
                }
                java.io.InputStream in = conn.getInputStream();
                java.io.FileOutputStream fos = new java.io.FileOutputStream(out);
                byte[] buf = new byte[128 * 1024];
                long total = 0; int read;
                while ((read = in.read(buf)) > 0) { fos.write(buf, 0, read); total += read; }
                fos.close(); in.close();
                ret.put("ok", total > 1024);
                ret.put("path", out.getAbsolutePath());
                ret.put("bytes", total);
                ret.put("type", type);
                if (total <= 1024) { out.delete(); ret.put("reason", "empty"); }
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("reason", "network");
                ret.put("error", String.valueOf(t.getMessage()));
            } finally {
                try { if (conn != null) conn.disconnect(); } catch (Throwable ignored) {}
            }
            call.resolve(ret);
        }).start();
    }

    // ---------- Wi-Fi transfer ----------
    // A tiny HTTP server on the local network: the phone shows an address, the
    // computer opens it and drops files in. Nothing leaves the network, there is
    // no account, and it stops when the person leaves the screen or says stop.
    private java.net.ServerSocket wifiServer;
    private Thread wifiThread;
    private volatile boolean wifiRunning = false;
    private int wifiPort = 8123;
    private String wifiCode = "";
    private final java.util.List<String> wifiReceived = new java.util.ArrayList<>();

    @PluginMethod
    public void startWifiTransfer(PluginCall call) {
        final int port = call.getInt("port", 8123);
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                if (wifiRunning) { ret.put("ok", true); ret.put("port", wifiPort); ret.put("url", wifiUrl() + "?c=" + wifiCode); ret.put("code", wifiCode); call.resolve(ret); return; }
                wifiPort = port;
                wifiCode = String.valueOf(1000 + new java.util.Random().nextInt(9000));
                wifiServer = new java.net.ServerSocket(port);
                wifiServer.setReuseAddress(true);
                wifiRunning = true;
                wifiThread = new Thread(this::serveLoop, "venx-wifi");
                wifiThread.setDaemon(true);
                wifiThread.start();
                ret.put("ok", true);
                ret.put("port", port);
                ret.put("url", wifiUrl() + "?c=" + wifiCode);
                ret.put("code", wifiCode);
            } catch (Throwable t) {
                wifiRunning = false;
                ret.put("ok", false);
                ret.put("error", String.valueOf(t.getMessage()));
            }
            call.resolve(ret);
        }).start();
    }

    @PluginMethod
    public void stopWifiTransfer(PluginCall call) {
        stopWifi();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private void stopWifi() {
        wifiRunning = false;
        try { if (wifiServer != null) wifiServer.close(); } catch (Throwable ignored) {}
        wifiServer = null;
    }

    private String wifiUrl() {
        try {
            java.util.Enumeration<java.net.NetworkInterface> ifs = java.net.NetworkInterface.getNetworkInterfaces();
            while (ifs.hasMoreElements()) {
                java.net.NetworkInterface ni = ifs.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                java.util.Enumeration<java.net.InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    java.net.InetAddress a = addrs.nextElement();
                    if (a instanceof java.net.Inet4Address && !a.isLoopbackAddress()) {
                        return "http://" + a.getHostAddress() + ":" + wifiPort + "/";
                    }
                }
            }
        } catch (Throwable ignored) {}
        return "http://127.0.0.1:" + wifiPort + "/";
    }

    private void serveLoop() {
        while (wifiRunning && wifiServer != null) {
            try {
                java.net.Socket s = wifiServer.accept();
                new Thread(() -> handleWifi(s), "venx-wifi-req").start();
            } catch (Throwable t) {
                if (wifiRunning) { /* keep serving unless stopped */ }
                break;
            }
        }
    }

    private void handleWifi(java.net.Socket socket) {
        try {
            socket.setSoTimeout(30000);
            java.io.InputStream in = socket.getInputStream();
            java.io.OutputStream out = socket.getOutputStream();
            java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(in, "UTF-8"));
            String requestLine = reader.readLine();
            if (requestLine == null) { socket.close(); return; }
            String[] parts = requestLine.split(" ");
            String method = parts.length > 0 ? parts[0] : "GET";
            String path = parts.length > 1 ? parts[1] : "/";
            int length = 0;
            String header;
            while ((header = reader.readLine()) != null && !header.isEmpty()) {
                String lower = header.toLowerCase();
                if (lower.startsWith("content-length:")) {
                    length = Integer.parseInt(header.substring(15).trim());
                }
            }
            boolean codeOk = wifiCode.isEmpty() || path.contains("c=" + wifiCode);
            if ("POST".equals(method) && path.startsWith("/upload") && !codeOk) {
                byte[] no = "{\"ok\":false,\"error\":\"code\"}".getBytes("UTF-8");
                out.write(("HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: " + no.length + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
                out.write(no);
            } else if ("POST".equals(method) && path.startsWith("/upload")) {
                String name = "upload.bin";
                int q = path.indexOf("name=");
                if (q >= 0) name = java.net.URLDecoder.decode(path.substring(q + 5), "UTF-8");
                name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (!name.matches("(?i).*\\.(mp3|m4a|aac|flac|ogg|wav|opus)$")) name = name + ".mp3";
                java.io.File dir = new java.io.File(getContext().getFilesDir(), "wifi-inbox");
                if (!dir.exists()) dir.mkdirs();
                java.io.File target = new java.io.File(dir, System.currentTimeMillis() + "-" + name);
                java.io.FileOutputStream fos = new java.io.FileOutputStream(target);
                byte[] buf = new byte[64 * 1024];
                int remaining = length;
                while (remaining > 0) {
                    int read = in.read(buf, 0, Math.min(buf.length, remaining));
                    if (read < 0) break;
                    fos.write(buf, 0, read);
                    remaining -= read;
                }
                fos.close();
                synchronized (wifiReceived) { wifiReceived.add(target.getAbsolutePath()); }
                JSObject ev = new JSObject();
                ev.put("path", target.getAbsolutePath());
                ev.put("name", name);
                ev.put("size", target.length());
                notifyListeners("wifiUpload", ev);
                byte[] ok = "{\"ok\":true}".getBytes("UTF-8");
                out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + ok.length + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
                out.write(ok);
            } else {
                byte[] page = wifiPage(wifiCode).getBytes("UTF-8");
                out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + page.length + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
                out.write(page);
            }
            out.flush();
            socket.close();
        } catch (Throwable ignored) {
            try { socket.close(); } catch (Throwable ignored2) {}
        }
    }

    private String wifiPage(String code) {
        return "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            + "<title>Venx</title><style>body{font-family:system-ui;background:#0b0b0f;color:#eee;display:grid;place-items:center;height:100vh;margin:0}"
            + "#d{border:2px dashed #555;border-radius:18px;padding:56px 40px;text-align:center;max-width:520px}"
            + "h1{font-size:20px;font-weight:600;margin:0 0 8px}p{color:#9a9a9a;font-size:14px;margin:0}"
            + "b{color:#7fd4a0}#l{margin-top:18px;font-size:13px;color:#9a9a9a;white-space:pre-line}</style>"
            + "<div id=d><h1>Drop music here</h1><p>or click to choose files. Nothing leaves your network.</p><p style='margin-top:10px;font-size:12px;color:#6f6f6f'>Venx</p><div id=l></div></div>"
            + "<script>const CODE='" + code + "';const d=document.getElementById('d'),l=document.getElementById('l');"
            + "d.onclick=()=>{const i=document.createElement('input');i.type='file';i.multiple=true;i.accept='audio/*';i.onchange=()=>send(i.files);i.click()};"
            + "d.ondragover=e=>{e.preventDefault();d.style.borderColor='#7fd4a0'};d.ondragleave=()=>d.style.borderColor='#555';"
            + "d.ondrop=e=>{e.preventDefault();d.style.borderColor='#555';send(e.dataTransfer.files)};"
            + "async function send(files){let n=0;for(const f of files){l.textContent='Sending '+f.name+'…';"
            + "const r=await fetch('/upload?c='+CODE+'&name='+encodeURIComponent(f.name),{method:'POST',body:f});"
            + "if(r.ok){n++;l.textContent=n+' of '+files.length+' sent'}else{l.textContent='Failed: '+f.name}}"
            + "l.textContent='Done. '+n+' file(s) sent.'}</script>";
    }

    private PluginCall pendingBt;

    @PluginMethod
    public void ensureBluetooth(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            if (android.os.Build.VERSION.SDK_INT < 31) { ret.put("granted", true); call.resolve(ret); return; }
            if (getContext().checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                ret.put("granted", true);
                call.resolve(ret);
                return;
            }
            if (getActivity() == null) { ret.put("granted", false); call.resolve(ret); return; }
            pendingBt = call;
            androidx.core.app.ActivityCompat.requestPermissions(getActivity(),
                    new String[]{android.Manifest.permission.BLUETOOTH_CONNECT}, 4711);
        } catch (Throwable t) {
            ret.put("granted", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        try {
            double endsAt = call.getDouble("endsAt", 0d);
            if (endsAt <= 0) MediaPlaybackService.cancelSleep();
            else MediaPlaybackService.setSleepAt((long) endsAt);
        } catch (Throwable ignored) {}
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setAutoPlay(PluginCall call) {
        try {
            getContext().getSharedPreferences("venx_prefs", android.content.Context.MODE_PRIVATE).edit()
                    .putBoolean("autoWired", Boolean.TRUE.equals(call.getBoolean("wired", false)))
                    .putBoolean("autoBluetooth", Boolean.TRUE.equals(call.getBoolean("bluetooth", false)))
                    .apply();
        } catch (Throwable ignored) {}
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void watchAudioDevices(PluginCall call) {
        onMain(() -> {
            try {
                if (deviceCallback == null) {
                    android.media.AudioManager am =
                            (android.media.AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
                    deviceCallback = new android.media.AudioDeviceCallback() {
                        @Override
                        public void onAudioDevicesAdded(android.media.AudioDeviceInfo[] added) {
                            for (android.media.AudioDeviceInfo d : added) {
                                JSObject ev = new JSObject();
                                ev.put("kind", deviceKind(d));
                                ev.put("name", String.valueOf(d.getProductName()));
                                ev.put("added", true);
                                notifyListeners("audioDevice", ev);
                            }
                        }
                        @Override
                        public void onAudioDevicesRemoved(android.media.AudioDeviceInfo[] removed) {
                            for (android.media.AudioDeviceInfo d : removed) {
                                JSObject ev = new JSObject();
                                ev.put("kind", deviceKind(d));
                                ev.put("added", false);
                                notifyListeners("audioDevice", ev);
                            }
                        }
                    };
                    am.registerAudioDeviceCallback(deviceCallback, handler);
                }
                call.resolve(new JSObject());
            } catch (Throwable t) {
                call.reject(String.valueOf(t.getMessage()));
            }
        });
    }

    private static String deviceKind(android.media.AudioDeviceInfo d) {
        switch (d.getType()) {
            case android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case android.media.AudioDeviceInfo.TYPE_USB_HEADSET:
                return "wired";
            case android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
            case android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
                return "bluetooth";
            default:
                return "other";
        }
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        final String name = call.getString("name", "venx-file");
        final String text = call.getString("data", "");
        final String base64 = call.getString("base64", null);
        final String mime = call.getString("mime", "application/octet-stream");
        final String dialogTitle = call.getString("title", "");
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                java.io.File dir = new java.io.File(getContext().getCacheDir(), "share");
                if (!dir.exists()) dir.mkdirs();
                java.io.File out = new java.io.File(dir, name);
                java.io.FileOutputStream fos = new java.io.FileOutputStream(out);
                if (base64 != null) {
                    fos.write(android.util.Base64.decode(base64, android.util.Base64.DEFAULT));
                } else {
                    fos.write(text.getBytes("UTF-8"));
                }
                fos.close();
                android.net.Uri uri = androidx.core.content.FileProvider.getUriForFile(
                        getContext(), getContext().getPackageName() + ".fileprovider", out);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(send, dialogTitle);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
                ret.put("ok", true);
                ret.put("path", out.getAbsolutePath());
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("error", String.valueOf(t.getMessage()));
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void analyseLoudness(PluginCall call) {
        final String path = call.getString("path", "");
        final double maxSeconds = call.getDouble("maxSeconds", 25d);
        if (path == null || path.isEmpty()) { call.reject("no path"); return; }
        new Thread(() -> {
            JSObject ret = new JSObject();
            MediaExtractor ex = new MediaExtractor();
            MediaCodec codec = null;
            try {
                if (path.startsWith("content://")) ex.setDataSource(getContext(), android.net.Uri.parse(path), null);
                else ex.setDataSource(path);
                int track = -1;
                for (int i = 0; i < ex.getTrackCount(); i++) {
                    String mime = ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
                    if (mime != null && mime.startsWith("audio/")) { track = i; break; }
                }
                if (track < 0) { ret.put("ok", false); ret.put("error", "no audio track"); call.resolve(ret); return; }
                MediaFormat fmt = ex.getTrackFormat(track);
                ex.selectTrack(track);
                String mime = fmt.getString(MediaFormat.KEY_MIME);
                codec = MediaCodec.createDecoderByType(mime);
                codec.configure(fmt, null, null, 0);
                codec.start();

                MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
                long deadline = System.currentTimeMillis() + (long) (maxSeconds * 1000);
                double sumSq = 0;
                long samples = 0;
                boolean inputDone = false;
                int channels = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 2;
                while (System.currentTimeMillis() < deadline) {
                    if (!inputDone) {
                        int in = codec.dequeueInputBuffer(2000);
                        if (in >= 0) {
                            java.nio.ByteBuffer buf = codec.getInputBuffer(in);
                            int size = ex.readSampleData(buf, 0);
                            if (size < 0) {
                                codec.queueInputBuffer(in, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                inputDone = true;
                            } else {
                                codec.queueInputBuffer(in, 0, size, ex.getSampleTime(), 0);
                                ex.advance();
                            }
                        }
                    }
                    int out = codec.dequeueOutputBuffer(info, 2000);
                    if (out >= 0) {
                        java.nio.ByteBuffer buf = codec.getOutputBuffer(out);
                        if (buf != null && info.size > 0) {
                            buf.position(info.offset);
                            java.nio.ShortBuffer pcm = buf.order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer();
                            int n = pcm.remaining();
                            for (int i = 0; i < n; i++) {
                                double v = pcm.get(i) / 32768.0;
                                sumSq += v * v;
                            }
                            samples += n;
                        }
                        codec.releaseOutputBuffer(out, false);
                        if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
                    }
                    if (inputDone && samples > 0 && out < 0) break;
                }
                if (samples < 1000) { ret.put("ok", false); ret.put("error", "too little audio"); call.resolve(ret); return; }
                double rms = Math.sqrt(sumSq / samples);
                double db = 20 * Math.log10(Math.max(rms, 1e-6));
                ret.put("ok", true);
                ret.put("db", Math.round(db * 10) / 10.0);
                ret.put("samples", samples);
                ret.put("channels", channels);
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("error", String.valueOf(t.getMessage()));
            } finally {
                try { if (codec != null) { codec.stop(); codec.release(); } } catch (Throwable ignored) {}
                try { ex.release(); } catch (Throwable ignored) {}
            }
            call.resolve(ret);
        }).start();
    }

    @PluginMethod
    public void equalizerInfo(PluginCall call) {
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                ExoPlayer p = player();
                int session = p == null ? 0 : p.getAudioSessionId();
                Equalizer probe = new Equalizer(0, session);
                short bands = probe.getNumberOfBands();
                short[] range = probe.getBandLevelRange();
                int[] freqs = new int[bands];
                for (short i = 0; i < bands; i++) freqs[i] = probe.getCenterFreq(i) / 1000;
                JSArray arr = new JSArray();
                for (int f : freqs) arr.put(f);
                ret.put("ok", true);
                ret.put("bands", bands);
                ret.put("freqs", arr);
                ret.put("minLevel", range[0] / 100);
                ret.put("maxLevel", range[1] / 100);
                probe.release();
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("error", String.valueOf(t.getMessage()));
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void setEqualizer(PluginCall call) {
        final boolean enabled = call.getBoolean("enabled", true);
        final JSArray bands = call.getArray("bands");
        onMain(() -> {
            JSObject ret = new JSObject();
            try {
                ExoPlayer p = player();
                if (p == null) { ret.put("ok", false); ret.put("error", "no player"); call.resolve(ret); return; }
                int session = p.getAudioSessionId();
                if (equalizer == null || equalizerSession != session) {
                    if (equalizer != null) { try { equalizer.release(); } catch (Throwable ignored) {} }
                    equalizer = new Equalizer(0, session);
                    equalizerSession = session;
                }
                equalizer.setEnabled(enabled);
                if (bands != null) {
                    short[] range = equalizer.getBandLevelRange();
                    short count = equalizer.getNumberOfBands();
                    int n = Math.min(bands.length(), count);
                    for (int i = 0; i < n; i++) {
                        double gain = bands.getDouble(i);
                        double frac = Math.max(0d, Math.min(1d, (gain + 12d) / 24d));
                        short level = (short) (range[0] + frac * (range[1] - range[0]));
                        equalizer.setBandLevel((short) i, level);
                    }
                }
                // Read the effect back and report what the phone actually holds,
                // not what we asked for. This is the difference between a screen
                // that looks right and an equaliser that is really attached.
                ret.put("ok", true);
                ret.put("session", session);
                ret.put("native", true);
                ret.put("enabled", equalizer.getEnabled());
                JSArray actual = new JSArray();
                short count = equalizer.getNumberOfBands();
                short[] range = equalizer.getBandLevelRange();
                for (short i = 0; i < count; i++) {
                    double span = Math.max(1, range[1] - range[0]);
                    actual.put(Math.round(((equalizer.getBandLevel(i) - range[0]) / span) * 24d - 12d));
                }
                ret.put("levels", actual);
            } catch (Throwable t) {
                lastError = "setEqualizer: " + t;
                ret.put("ok", false);
                ret.put("error", String.valueOf(t.getMessage()));
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        final double r = call.getDouble("rate", 1d);
        onMain(() -> {
            try {
                ExoPlayer p = player();
                if (p != null) p.setPlaybackSpeed((float) r);
            } catch (Throwable e) {
                lastError = "setRate: " + e;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        onMain(() -> {
            ExoPlayer p = player();
            if (p != null) {
                p.stop();
                p.clearMediaItems();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getState(PluginCall call) {
        final JSObject ret = new JSObject();
        onMain(() -> {
            ExoPlayer p = player();
            if (p != null) {
                ret.put("position", p.getCurrentPosition() / 1000.0);
                ret.put("duration", p.getDuration() > 0 ? p.getDuration() / 1000.0 : 0);
                ret.put("playing", p.isPlaying());
            }
            call.resolve(ret);
        });
    }

    private void startTicker() {
        if (ticker != null) return;
        ticker = new Runnable() {
            @Override
            public void run() {
                try {
                    tick();
                } catch (Throwable e) {
                    lastError = "ticker: " + e;
                }
                handler.postDelayed(this, 500);
            }

            private void tick() {
                ExoPlayer p = player();
                if (p == null) {
                    handler.removeCallbacks(this);
                    ticker = null;
                    return;
                }
                JSObject ev = new JSObject();
                ev.put("position", p.getCurrentPosition() / 1000.0);
                ev.put("duration", p.getDuration() > 0 ? p.getDuration() / 1000.0 : 0);
                ev.put("playing", p.isPlaying());
                notifyListeners("progress", ev);

                if (p.getPlaybackState() == Player.STATE_ENDED && !endedSent) {
                    endedSent = true;
                    notifyListeners("ended", new JSObject());
                }
                if (p.getPlaybackState() == Player.STATE_READY && p.getPlayWhenReady()) {
                    endedSent = false;
                }
            }
        };
        handler.post(ticker);
    }

    @Override
    protected void handleOnDestroy() {
        if (ticker != null) handler.removeCallbacks(ticker);
        super.handleOnDestroy();
    }
}
