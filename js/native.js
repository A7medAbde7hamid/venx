// Venx — the Android bridge. When the app runs inside the Capacitor wrapper
// there is no folder picker that can hand back a durable handle, so the
// native side reads Android's media database instead (SAF-free, no copies of
// the library) and stages the single track being played in app cache.

const cap = () => window.Capacitor;
const plugin = () => cap()?.Plugins?.VenxMedia;

export const native = {
  available() {
    return !!(cap()?.isNativePlatform?.() && plugin());
  },

  async requestPermission() {
    if (!this.available()) return { ok: false, message: 'Not running on Android' };
    try {
      const res = await plugin().requestPermission();
      return res || { ok: false };
    } catch (e) {
      return { ok: false, message: String(e?.message || e) };
    }
  },

  async hasPermission() {
    if (!this.available()) return 'unavailable';
    try {
      const res = await plugin().hasPermission();
      return res?.granted ? 'granted' : 'prompt';
    } catch { return 'prompt'; }
  },

  async scan() {
    if (!this.available()) return [];
    try {
      const res = await plugin().scan();
      return res?.tracks || [];
    } catch (e) {
      console.warn('native scan failed', e);
      return [];
    }
  },

  async getArtwork(albumId) {
    if (!this.available()) return null;
    try {
      const res = await plugin().getArtwork({ albumId: String(albumId) });
      return res?.dataUrl || null;
    } catch { return null; }
  },

  async prepareTrack(track) {
    if (!this.available()) return null;
    try {
      const res = await plugin().prepareTrack({ id: String(track.nativeId), title: track.title });
      if (!res?.url) return null;
      return cap().convertFileSrc(res.url);
    } catch (e) {
      console.warn('prepareTrack failed', e);
      return null;
    }
  },
};
