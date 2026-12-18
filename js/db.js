// Venx — IndexedDB layer. One database, small focused stores.
const DB_NAME = 'venx';
const DB_VERSION = 1;

let _db = null;

export function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tracks')) {
        const s = db.createObjectStore('tracks', { keyPath: 'id' });
        s.createIndex('album', 'albumKey');
        s.createIndex('artist', 'artistKey');
        s.createIndex('folder', 'folder');
        s.createIndex('fav', 'fav');
        s.createIndex('added', 'added');
        s.createIndex('playedAt', 'playedAt');
        s.createIndex('fp', 'fp');
      }
      if (!db.objectStoreNames.contains('art')) db.createObjectStore('art', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('lyrics')) db.createObjectStore('lyrics', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('sources')) db.createObjectStore('sources', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      void e;
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode = 'readonly') {
  return openDB().then((db) => db.transaction(store, mode).objectStore(store));
}

const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const db = {
  get: (store, key) => tx(store).then((s) => wrap(s.get(key))),
  getAll: (store) => tx(store).then((s) => wrap(s.getAll())),
  put: (store, value) => tx(store, 'readwrite').then((s) => wrap(s.put(value))),
  del: (store, key) => tx(store, 'readwrite').then((s) => wrap(s.delete(key))),
  clear: (store) => tx(store, 'readwrite').then((s) => wrap(s.clear())),
  count: (store) => tx(store).then((s) => wrap(s.count())),

  async bulkPut(store, values) {
    if (!values.length) return;
    const s = await tx(store, 'readwrite');
    for (const v of values) s.put(v);
    return new Promise((res, rej) => {
      s.transaction.oncomplete = () => res(true);
      s.transaction.onerror = () => rej(s.transaction.error);
    });
  },

  async byIndex(store, index, value) {
    const s = await tx(store);
    return wrap(s.index(index).getAll(value));
  },

  async allFromIndex(store, index) {
    const s = await tx(store);
    return wrap(s.index(index).getAll());
  },
};

// ---- settings ------------------------------------------------------------
export const DEFAULTS = {
  theme: 'ink',             // ink | amoled | porcelain | dune | tide | system
  layout: 'cover',          // cover | console
  seek: 'bar',              // bar | ring | arc | wave | segments | playring | side
  accent: 'blue',           // blue | auto | brass | rose | moss | ice | clay
  accentFromArt: false,
  npMotion: true,
  lang: 'en',              // en | ar - English is the app's own language
  autoPlay: { wired: false, bluetooth: false },  // start on connect: off by default
  normalise: true,         // even out loudness between tracks
  crossfade: 0,            // seconds of fade at the join; 0 is off
  hideCalls: true,         // keep phone call recordings out of the library           // a slow drift on the player while a track plays
  volume: 1,
  rate: 1,
  sort: 'title',            // title | artist | album | added | duration
  sortDir: 'asc',
  view: 'songs',            // songs | albums | artists | folders
  libraryView: 'list',
  showIndexNumbers: true,
  lastQueue: null,
};

let settingsCache = null;

export async function getSettings() {
  if (settingsCache) return settingsCache;
  const row = await db.get('meta', 'settings');
  settingsCache = Object.assign({}, DEFAULTS, row?.v || {});
  return settingsCache;
}

export async function setSettings(patch) {
  const cur = await getSettings();
  settingsCache = Object.assign({}, cur, patch);
  await db.put('meta', { k: 'settings', v: settingsCache });
  return settingsCache;
}

export async function getMeta(k, fallback = null) {
  const row = await db.get('meta', k);
  return row ? row.v : fallback;
}
export async function setMeta(k, v) {
  return db.put('meta', { k, v });
}
