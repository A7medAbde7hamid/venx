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
import android.media.MediaMetadataRetriever;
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

    @PluginMethod
    public void getArtwork(PluginCall call) {
        String albumId = call.getString("albumId");
        String trackId = call.getString("trackId");
        JSObject ret = new JSObject();
        try {
            byte[] art = null;
            if (trackId != null) {
                art = embeddedArt(Uri.parse(MEDIA_URI + trackId));
            }
            if (art == null && albumId != null) {
                Uri albumUri = ContentUris.withAppendedId(
                        Uri.parse("content://media/external/audio/albumart"), Long.parseLong(albumId));
                art = embeddedArt(albumUri);
            }
            if (art != null) {
                Bitmap bmp = BitmapFactory.decodeByteArray(art, 0, art.length);
                if (bmp != null) {
                    int max = 640;
                    float scale = Math.min(1f, (float) max / Math.max(bmp.getWidth(), bmp.getHeight()));
                    Bitmap scaled = Bitmap.createScaledBitmap(bmp,
                            Math.max(1, (int) (bmp.getWidth() * scale)),
                            Math.max(1, (int) (bmp.getHeight() * scale)), true);
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    scaled.compress(Bitmap.CompressFormat.JPEG, 86, bos);
                    ret.put("dataUrl", "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                }
            }
        } catch (Exception ignored) {
        }
        call.resolve(ret);
    }

    private byte[] embeddedArt(Uri uri) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(getContext(), uri);
            return r.getEmbeddedPicture();
        } catch (Exception e) {
            return null;
        } finally {
            try { r.release(); } catch (Exception ignored) {}
        }
    }

    // ---------------- playback ----------------

    private ExoPlayer player() {
        MediaPlaybackService svc = MediaPlaybackService.get();
        return svc == null ? null : svc.player();
    }

    private boolean ensureService() {
        Context ctx = getContext();
        try {
            Intent i = new Intent(ctx, MediaPlaybackService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception e) {
            try {
                ctx.startService(new Intent(ctx, MediaPlaybackService.class));
            } catch (Exception ignored) {}
        }
        long deadline = System.currentTimeMillis() + 1500;
        while (player() == null && System.currentTimeMillis() < deadline) {
            try { Thread.sleep(30); } catch (InterruptedException ignored) {}
        }
        return player() != null;
    }

    @PluginMethod
    public void load(PluginCall call) {
        if (!ensureService()) {
            JSObject err = new JSObject();
            err.put("error", "service");
            call.resolve(err);
            return;
        }
        ExoPlayer p = player();
        String uri = call.getString("uri");
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        String album = call.getString("album", "");
        String artUrl = call.getString("artUrl");
        double position = call.getDouble("position", 0d);

        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(artist)
                .setAlbumTitle(album);
        byte[] art = null;
        if (artUrl != null && artUrl.startsWith("data:image")) {
            int comma = artUrl.indexOf(',');
            if (comma > 0) {
                try {
                    art = Base64.decode(artUrl.substring(comma + 1), Base64.DEFAULT);
                } catch (Exception ignored) {}
            }
        }
        if (art != null) meta.setArtworkData(art, MediaMetadata.PICTURE_TYPE_FRONT_COVER);

        MediaItem item = new MediaItem.Builder()
                .setUri(Uri.parse(uri))
                .setMediaMetadata(meta.build())
                .build();

        endedSent = false;
        p.setMediaItem(item);
        p.prepare();
        if (position > 0) p.seekTo((long) (position * 1000));
        p.setPlayWhenReady(true);
        startTicker();
        call.resolve();
    }

    @PluginMethod
    public void play(PluginCall call) {
        ExoPlayer p = player();
        if (p != null) {
            p.setPlayWhenReady(true);
            startTicker();
        }
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        ExoPlayer p = player();
        if (p != null) p.setPlayWhenReady(false);
        call.resolve();
    }

    @PluginMethod
    public void seek(PluginCall call) {
        ExoPlayer p = player();
        double seconds = call.getDouble("position", 0d);
        if (p != null) p.seekTo((long) (seconds * 1000));
        call.resolve();
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        ExoPlayer p = player();
        double v = call.getDouble("volume", 1d);
        if (p != null) p.setVolume((float) v);
        call.resolve();
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        ExoPlayer p = player();
        double r = call.getDouble("rate", 1d);
        if (p != null) {
            p.setPlaybackSpeed((float) r);
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        ExoPlayer p = player();
        if (p != null) {
            p.stop();
            p.clearMediaItems();
        }
        call.resolve();
    }

    @PluginMethod
    public void getState(PluginCall call) {
        JSObject ret = new JSObject();
        ExoPlayer p = player();
        if (p != null) {
            ret.put("position", p.getCurrentPosition() / 1000.0);
            ret.put("duration", p.getDuration() > 0 ? p.getDuration() / 1000.0 : 0);
            ret.put("playing", p.isPlaying());
        }
        call.resolve(ret);
    }

    private void startTicker() {
        if (ticker != null) return;
        ticker = new Runnable() {
            @Override
            public void run() {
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
                handler.postDelayed(this, 500);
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
