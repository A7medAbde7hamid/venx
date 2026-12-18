// Venx — the Android bridge. When the app runs inside the Capacitor wrapper
// there is no folder picker that can hand back a durable handle, so the
// native side reads Android's media database instead (SAF-free, no copies of
// the library) and stages the single track being played in app cache.

const cap = () => window.Capacitor;
const plugin = () => cap()?.Plugins?.VenxMedia;

export const native = {
  available() {
    const c = cap();
    if (!c?.isNativePlatform?.()) return false;
    if (plugin()) return true;
    try { return !!c.isPluginAvailable?.('VenxMedia'); } catch { return false; }
  },

  async diagnostics() {
    if (!this.available()) return { available: false, native: !!cap()?.isNativePlatform?.() };
    try {
      const d = await plugin().diagnostics();
      return { available: true, ...d };
    } catch (e) {
      return { available: true, error: String(e?.message || e) };
    }
  },

  async takeIncomingFile() {
    if (!this.available()) return { uri: '', name: '' };
    try { return (await plugin().takeIncomingFile()) || { uri: '', name: '' }; } catch { return { uri: '', name: '' }; }
  },

  async downloadUrl(url, name) {
    if (!this.available()) return { ok: false, reason: 'unavailable' };
    try { return (await plugin().downloadUrl({ url, name })) || { ok: false }; } catch (e) { return { ok: false, reason: 'network', error: String(e?.message || e) }; }
  },

  async startWifiTransfer(port = 8123) {
    if (!this.available()) return { ok: false, error: 'Not running on Android' };
    try { return (await plugin().startWifiTransfer({ port })) || { ok: false }; } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },

  async stopWifiTransfer() {
    if (!this.available()) return { ok: false };
    try { return (await plugin().stopWifiTransfer()) || { ok: true }; } catch { return { ok: false }; }
  },

  onWifiUpload(cb) {
    if (!this.available()) return;
    plugin().addListener('wifiUpload', (data) => cb(data));
  },

  async setSleepTimer(endsAt) {
    if (!this.available()) return { ok: false };
    try { return (await plugin().setSleepTimer({ endsAt: endsAt || 0 })) || { ok: true }; } catch { return { ok: false }; }
  },

  async ensureBluetooth() {
    if (!this.available()) return { granted: false };
    try { return (await plugin().ensureBluetooth()) || { granted: false }; } catch { return { granted: false }; }
  },

  async setAutoPlay(prefs = {}) {
    if (!this.available()) return { ok: false };
    try { return (await plugin().setAutoPlay({ wired: !!prefs.wired, bluetooth: !!prefs.bluetooth })) || { ok: true }; } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },

  async watchAudioDevices() {
    if (!this.available()) return { ok: false, error: 'Not running on Android' };
    try { await plugin().watchAudioDevices(); return { ok: true }; } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },

  onAudioDevice(cb) {
    if (!this.available()) return;
    plugin().addListener('audioDevice', (data) => cb(data));
  },

  async shareFile({ name, data, base64, mime, title }) {
    if (!this.available()) return { ok: false, error: 'Not running on Android' };
    try {
      const res = await plugin().shareFile({ name, data, base64, mime, title });
      return res || { ok: false };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  },

  async analyseLoudness(path, maxSeconds = 25) {
    if (!this.available()) return { ok: false, error: 'Not running on Android' };
    try {
      const res = await plugin().analyseLoudness({ path, maxSeconds });
      return res || { ok: false };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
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

  async httpGet(url) {
    if (!this.available()) return null;
    const Http = cap()?.Plugins?.CapacitorHttp;
    if (!Http) return null;
    try {
      const res = await Http.get({ url, headers: { Accept: 'text/html,application/json' }, connectTimeout: 12000, readTimeout: 12000 });
      return { ok: res.status >= 200 && res.status < 400, status: res.status, data: typeof res.data === 'string' ? res.data : JSON.stringify(res.data) };
    } catch (e) {
      return { ok: false, status: 0, data: '' };
    }
  },

  async equalizerInfo() {
    if (!this.available()) return { ok: false, error: 'web' };
    try { return await plugin().equalizerInfo(); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },

  async setEqualizer(enabled, bands) {
    if (!this.available()) return { ok: false, error: 'web' };
    try { return await plugin().setEqualizer({ enabled: !!enabled, bands }); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },

  async scan() {
    if (!this.available()) return [];
    try {
      const res = await plugin().scan();
      if (res?.needsPermission) return { needsPermission: true };
      return res?.tracks || [];
    } catch (e) {
      console.warn('native scan failed', e);
      return [];
    }
  },

  async getArtwork(albumId, trackId) {
    if (!this.available()) return null;
    try {
      const args = {};
      if (trackId != null) args.trackId = String(trackId);
      if (albumId != null && albumId !== '') args.albumId = String(albumId);
      if (!Object.keys(args).length) return null;
      const res = await plugin().getArtwork(args);
      return res?.dataUrl || null;
    } catch { return null; }
  },

  async load({ uri, title, artist, album, artUrl, position = 0 }) {
    if (!this.available()) return false;
    try {
      const res = await plugin().load({ uri, title, artist, album, artUrl: artUrl || null, position });
      if (res && res.error) {
        this.lastError = res.message || res.error;
        return { ok: false, message: this.lastError };
      }
      return { ok: true };
    } catch (e) { console.warn('native load failed', e); return false; }
  },
  async play() { try { await plugin().play(); } catch {} },
  async pause() { try { await plugin().pause(); } catch {} },
  async seek(position) { try { await plugin().seek({ position }); } catch {} },
  async setVolume(volume) { try { await plugin().setVolume({ volume }); } catch {} },
  async setRate(rate) { try { await plugin().setRate({ rate }); } catch {} },
  onProgress(cb) {
    if (!this.available()) return;
    plugin().addListener('progress', (data) => cb(data));
  },
  onError(cb) {
    if (!this.available()) return;
    plugin().addListener('error', (data) => cb(data?.message || 'playback error'));
  },
  async stageFile(uri) {
    if (!this.available()) return null;
    try {
      const res = await plugin().stageFile({ uri });
      return res?.path || null;
    } catch { return null; }
  },
  async appendCrash(text) {
    if (!this.available()) return;
    try { await plugin().appendCrash({ text: String(text).slice(0, 4000) }); } catch {}
  },
  async crashLog() {
    if (!this.available()) return null;
    try {
      const res = await plugin().getCrashLog();
      return res?.log || null;
    } catch { return null; }
  },
  async clearCrashLog() {
    if (!this.available()) return;
    try { await plugin().clearCrashLog(); } catch {}
  },
  async setPlaylist(items, startIndex = 0, position = 0) {
    if (!this.available()) return { ok: false, error: 'web' };
    try { return await plugin().setPlaylist({ items, startIndex, position }); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },
  async takeOpenRequest() {
    if (!this.available()) return null;
    try { const r = await plugin().takeOpenRequest(); return r?.open || null; } catch { return null; }
  },
  async moveQueueItem(from, to) {
    if (!this.available()) return { ok: false, error: 'web' };
    try { return await plugin().moveQueueItem({ from, to }); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },
  async removeQueueItem(index) {
    if (!this.available()) return { ok: false, error: 'web' };
    try { return await plugin().removeQueueItem({ index }); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },
  async insertQueueItems(index, items) {
    if (!this.available()) return { ok: false, error: 'web' };
    try { return await plugin().insertQueueItems({ index, items }); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },
  async skipToIndex(index) {
    if (!this.available()) return { ok: false, error: 'web' };
    try { return await plugin().skipToIndex({ index }); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },
  onItemChanged(cb) {
    if (!this.available()) return;
    plugin().addListener('itemChanged', (data) => cb(data));
  },
  onEnded(cb) {
    if (!this.available()) return;
    plugin().addListener('ended', () => cb());
  },
  // The session needs a real picture: the launcher scales what it is given, so a
  // thumbnail arrives on the home screen as a thumbnail. A cover the app fetched
  // lives in the app, not inside the audio file, so the file lookup alone is not
  // enough - fall back to the stored cover and hand it over at 512px.
  async artDataUrl(track) {
    if (!this.available() || !track) return null;
    let url = null;
    try {
      const res = await plugin().getArtwork({ trackId: String(track.nativeId), albumId: String(track.albumId || '') });
      url = res?.dataUrl || null;
    } catch { /* no embedded artwork */ }
    if (url) return url;
    if (!track.artId) return null;
    try {
      const { db } = await import('./db.js');
      const row = await db.get('art', track.artId);
      if (!row?.blob) return null;
      return await this.blobToDataUrl(row.blob, 512);
    } catch { return null; }
  },

  async blobToDataUrl(blob, size = 512) {
    try {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, size / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
      if (bmp.close) bmp.close();
      return canvas.toDataURL('image/jpeg', 0.9);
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
