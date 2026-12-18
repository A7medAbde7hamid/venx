// Venx — views. Plain render functions that build markup; interaction is
// delegated in main.js so a re-render never leaves stale listeners behind.
import { lib, albums, artists, splitArtists, mergeArtists, folders, sortedTracks, favourites, recentlyPlayed, recentlyAdded, search, stats, listeningStats, listPlaylists, mixes, folderName, albumTitleOf, updateTrackInfo, setCoverFor, searchCovers, coverBlobFromUrl, duplicateGroups, keepOneOf } from './library.js';
import { player, setQueue, position, duration, setVolume } from './player.js';
import { $, $$, escapeHtml as esc, fmtTime, fmtCount, artUrl, hydrateArt, openSheet, closeSheet, toast, toastAction, ensureArt, bus } from './ui.js';
import { getSettings, setSettings } from './db.js';
import { t, tf, t as tr } from './i18n.js';
import { describe as describeRules } from './smart.js';
import { lib as libState } from './library.js';
// a native bridge that is missing or unhappy must never take a screen with it
const canNative = () => { try { return native.available(); } catch { return false; } };
import { searchCatalog, searchArchive, archiveFileUrl, playPreview, stopPreview, previewing } from './catalog.js';
import { seekUI } from './seek.js';
import { native } from './native.js';


// A card that is only partly in the frame shows its cover and nothing else: half
// a word in the gutter reads as a broken row, a picture peeking in reads as
// "there is more this way".
export function wireRailPeek(root = document) {
  const rails = root.querySelectorAll('.scroller');
  rails.forEach((rail) => {
    const mark = () => {
      const r = rail.getBoundingClientRect();
      rail.querySelectorAll(':scope > .card').forEach((card) => {
        const c = card.getBoundingClientRect();
        const fully = c.left >= r.left - 1 && c.right <= r.right + 1;
        card.classList.toggle('is-peek', !fully);
      });
    };
    mark();
    if (!rail._peekBound) {
      rail.addEventListener('scroll', mark, { passive: true });
      rail._peekBound = true;
    }
  });
}

export const viewState = {
  selectMode: false,
  selected: new Set(),
  route: { name: 'library' },
  list: [],          // the list currently shown, used as the play queue
  context: 'Library',
  query: '',
  vlist: null,
};

// ---------- small builders ----------
function phFor(text) {
  let h = 0;
  const key = String(text || '');
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % 360;
}

function initialsFor(t) {
  const src = (t?.album || t?.title || '').trim();
  if (!src) return '♪';
  const words = src.split(/\s+/).filter(Boolean);
  return (words[0]?.[0] || '') + (words[1]?.[0] || '');
}

function artBox(track, cls = 'track-art', icon = 'i-note') {
  const t = typeof track === 'string' ? { artId: track } : (track || {});
  const hue = phFor(`${t.album || ''}${t.artist || ''}${t.title || ''}`);
  const layer = `<span class="art-ph-layer" style="--ph-h:${hue}"><span dir="auto">${esc(initialsFor(t))}</span></span>`;
  if (!t.artId) return `<span class="${cls} art-box">${layer}</span>`;
  const url = artUrl(t.artId);
  return `<span class="${cls} art-box">${layer}<img data-art="${esc(t.artId)}" alt="" loading="lazy" decoding="async" ${url ? `src="${url}"` : 'style="opacity:0"'}></span>`;
}

function trackRow(t, i, { showArt = true, sub = null } = {}) {
  const playing = player.current?.id === t.id;
  const subHtml = sub
    ? esc(sub)
    : `<bdi dir="auto">${esc(t.artist || '')}</bdi>${t.album ? `<span class="dot">·</span><bdi dir="auto">${esc(t.album)}</bdi>` : ''}`;
  // without artwork the row needs its own column set, or the text lands in the
  // art column and gets squeezed to a few characters
  return `<div class="track ${showArt ? '' : 'no-art'} ${playing ? 'is-playing' : ''}" data-track-id="${esc(t.id)}" role="button" tabindex="0" aria-label="${esc(t.title)} by ${esc(t.artist)}">
    <span class="idx">${showArt ? i + 1 : (t.trackNo || i + 1)}</span>
    <span class="eq"><i></i><i></i><i></i></span>
    ${showArt ? artBox(t) : ''}
    <span class="track-meta">
      <span class="track-name" dir="auto">${esc(t.title)}</span>
      <span class="track-sub">${subHtml}</span>
    </span>
    <span class="track-end">
      ${viewState.selectMode
        ? `<i class="pick ${viewState.selected.has(t.id) ? 'is-on' : ''}"></i>`
        : `<span class="track-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
           <button class="track-add" data-act="queue-add" data-id="${esc(t.id)}" aria-label="${tr('addToQueue')}"><svg class="ico"><use href="#i-plus"/></svg></button>
           <button class="track-more" data-act="track-menu" data-id="${esc(t.id)}" aria-label="More options"><svg class="ico"><use href="#i-more"/></svg></button>`}
    </span>
  </div>`;
}

function albumCard(a) {
  return `<button class="card" data-album-key="${esc(a.key)}" data-group-ids="${a.tracks.map((t) => esc(t.id)).join(',')}">
    ${artBox({ artId: a.artId, album: a.album, artist: a.artist }, 'card-art', 'i-disc')}
    <span class="card-title" dir="auto">${esc(a.album)}</span>
    <span class="card-sub"><bdi dir="auto">${esc(a.artist)}</bdi></span>
  </button>`;
}

function artistCard(a) {
  return `<button class="card round" data-artist-key="${esc(a.key)}" data-group-ids="${a.tracks.map((t) => esc(t.id)).join(',')}">
    ${artBox({ artId: a.artId, album: a.artist, artist: a.artist }, 'card-art', 'i-person')}
    <span class="card-title" dir="auto">${esc(a.artist)}</span>
    <span class="card-sub">${fmtCount(a.tracks.length, 'track')}</span>
  </button>`;
}

// ---------- virtual list ----------
export class VirtualList {
  constructor(mount, { rowH = 61, render, overscan = 8 } = {}) {
    this.mount = mount;
    this.rowH = rowH;
    this.render = render;
    this.overscan = overscan;
    this.items = [];
    this.start = -1;
    this.end = -1;
    this.onScroll = () => {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = null; this.draw(); });
    };
    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('resize', this.onScroll, { passive: true });
  }
  set(items) {
    this.items = items;
    this.start = -1;
    this.draw(true);
  }
  destroy() {
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('resize', this.onScroll);
  }
  draw(force = false) {
    const { mount } = this;
    if (!mount || !document.body.contains(mount)) return;
    const top = mount.getBoundingClientRect().top + window.scrollY;
    const viewH = window.innerHeight;
    const rel = window.scrollY - top;
    const per = Math.ceil(viewH / this.rowH);
    const start = Math.max(0, Math.floor(rel / this.rowH) - this.overscan);
    const end = Math.min(this.items.length, start + per + this.overscan * 2);
    if (!force && start === this.start && end === this.end) return;
    this.start = start; this.end = end;
    const slice = this.items.slice(start, end);
    // reserve the whole list height, so a jump to a letter can actually reach it
    const bottom = Math.max(0, (this.items.length - end) * this.rowH);
    mount.innerHTML = `<div style="height:${start * this.rowH}px"></div>${slice.map((t, i) => this.render(t, start + i)).join('')}<div style="height:${bottom}px"></div>`;
    hydrateArt(mount);
  }
}

// Album and artist pages list tracks that all share one cover, so the row is a
// number, the text and the duration. Laid out with flex, not the grid the
// library rows use, so nothing depends on an artwork column existing.
function albumRow(t, i) {
  const playing = player.current?.id === t.id;
  return `<div class="track album-row ${playing ? 'is-playing' : ''}" data-track-id="${esc(t.id)}" role="button" tabindex="0" aria-label="${esc(t.title)} by ${esc(t.artist)}">
    <span class="album-no">${t.trackNo || i + 1}</span>
    <span class="track-meta">
      <span class="track-name" dir="auto">${esc(t.title)}</span>
      <span class="track-sub"><bdi dir="auto">${esc(t.artist || '')}</bdi></span>
    </span>
    <span class="track-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
    <button class="track-more" data-act="track-menu" data-id="${esc(t.id)}" aria-label="More options"><svg class="ico"><use href="#i-more"/></svg></button>
  </div>`;
}

// ---------- letter rail ----------
function azEntries(items, keyOf) {
  const out = [];
  let last = '';
  items.forEach((it, i) => {
    const ch = String(keyOf(it) || '').trim().charAt(0);
    // files named "1", "2", "3" have no letters to jump by: group them under
    // one marker instead of filling the rail with digits
    const letter = /[a-z\u0600-\u06ff]/i.test(ch) ? ch.toUpperCase() : '#';
    if (letter !== last) { out.push({ letter, index: i }); last = letter; }
  });
  return out;
}

function azRail(entries) {
  if (entries.length < 4) return '';
  return `<div class="az-rail">${entries
    .map((e) => `<button data-az="${e.index}" aria-label="${esc(e.letter)}">${esc(e.letter)}</button>`)
    .join('')}</div>`;
}

// One rail for every list that is sorted by name. A virtual list jumps by row
// height; a grid finds the card itself, because a grid has no single row height
// that survives a change of column count.
function attachRail(view, items, keyOf, { rowH = 61, selector = null } = {}) {
  const entries = azEntries(items, keyOf);
  const letters = entries.filter((e) => e.letter !== '#');
  const hashBucket = entries.find((e) => e.letter === '#');
  const numericShare = hashBucket ? (items.length - hashBucket.index) / items.length : 0;
  // a rail made of digits helps nobody: only show it when names are mostly words
  if (items.length < 20 || letters.length < 6 || numericShare >= 0.6) return;
  view.insertAdjacentHTML('beforeend', azRail(entries));
  const rail = view.querySelector('.az-rail');
  if (!rail) return;
  rail.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-az]');
    if (!btn) return;
    const i = Number(btn.dataset.az);
    if (!Number.isFinite(i)) return;
    if (selector) {
      const els = view.querySelectorAll(selector);
      els[i]?.scrollIntoView({ block: 'start', behavior: 'auto' });
    } else {
      const mount = view.querySelector('#trackList') || view.querySelector('.tracks');
      if (!mount) return;
      const top = mount.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: Math.max(0, top + i * rowH - 10), behavior: 'auto' });
    }
    rail.querySelectorAll('button').forEach((b) => b.classList.toggle('is-on', b === btn));
  });
}

// ---------- library ----------
export async function renderLibrary() {
  const s = await getSettings();
  const st = stats();
  const view = $('#view');
  const recent = recentlyPlayed(10);
  const justAdded = recentlyAdded(10);
  const mixList = mixes();
  const counts = {
    all: lib.tracks.length,
    untagged: lib.tracks.filter((t) => !t.album).length,
    nocover: lib.tracks.filter((t) => !t.artId).length,
    fav: lib.tracks.filter((t) => t.fav).length,
  };

  if (!lib.tracks.length) { view.innerHTML = onboarding(); return; }

  let playlists = [];
  try { playlists = await listPlaylists(); } catch { playlists = []; }
  const playlistShelf = `<section class="section" style="margin-top:14px">
      <div class="section-head"><h2 class="section-title">${t('playlists')}</h2>
        <button class="linkbtn" data-act="new-playlist">${t('newPlaylist')}</button>
        <button class="linkbtn" data-act="new-smart">${t('newSmart')}</button></div>
      <div class="scroller">${playlists.map((p) => `<button class="card pl-card" data-playlist-id="${esc(p.id)}">
        <span class="pl-art ${p.smart ? 'is-smart' : ''}">${p.smart ? '<svg class="ico"><use href="#i-spark"/></svg>' : p.trackIds.length}</span>
        <span class="track-name" dir="auto">${esc(p.name)}</span>
        <span class="track-sub">${p.smart ? esc(describeRules(p.smart)) : fmtCount(p.trackIds.length, 'track', 'tracks')}</span></button>`).join('')
        || `<button class="card pl-card is-empty" data-act="new-playlist">
             <span class="pl-art"><svg class="ico"><use href="#i-plus"/></svg></span>
             <span class="track-name">${t('newPlaylist')}</span>
             <span class="track-sub">${t('playlistEmptyHint')}</span></button>`}</div>
    </section>`;
  const listeningLink = `<button class="listening-link" data-nav="stats">
      <svg class="ico"><use href="#i-eq"/></svg><span>${t('listening')}</span>
      <span class="val">${t('listeningOpen')}</span></button>`;
  const tabs = [['songs', 'Tracks'], ['albums', 'Albums'], ['artists', 'Artists'], ['genres', 'Genres'], ['folders', 'Folders']];
  const head = `
    ${listeningLink}
    ${playlistShelf}
    ${justAdded.length ? `<section class="section" style="margin-top:14px">
      <div class="section-head"><h2 class="section-title">${t('justAdded')}</h2></div>
      <div class="scroller">${justAdded.map((t) => `<button class="card" data-track-id="${esc(t.id)}" data-ctx="library">
        ${artBox(t, 'card-art')}
        <span class="card-title" dir="auto">${esc(t.title)}</span>
        <span class="card-sub"><bdi dir="auto">${esc(t.artist)}</bdi></span></button>`).join('')}</div>
    </section>` : ''}
    ${recent.length ? `<section class="section" style="margin-top:14px">
      <div class="section-head"><h2 class="section-title">${t('recentlyPlayed')}</h2>
        <button class="section-link" data-nav="recent">${t('seeAll')}</button></div>
      <div class="scroller">${recent.map((t) => `<button class="card" data-track-id="${esc(t.id)}" data-ctx="recent">
        ${artBox(t, 'card-art')}
        <span class="card-title" dir="auto">${esc(t.title)}</span>
        <span class="card-sub"><bdi dir="auto">${esc(t.artist)}</bdi></span>
      </button>`).join('')}</div>
    </section>` : ''}
    ${mixList.length ? `<section class="section">
      <div class="section-head"><h2 class="section-title">${t('madeForYou')}</h2></div>
      <div class="scroller">${mixList.map((m) => `<button class="card mix-card ${mixList.length === 1 ? 'is-solo' : ''}" data-mix="${esc(m.id)}">
        ${artBox({ artId: m.artId, album: m.title, artist: m.sub }, 'card-art')}
        <span class="card-title">${esc(m.title)}</span>
        <span class="card-sub">${esc(m.sub)}</span>
      </button>`).join('')}</div>
    </section>` : ''}
    <div class="tabbar-top" role="tablist">
      ${tabs.map(([k, label]) => `<button role="tab" data-seg="${k}" class="${s.view === k ? 'is-on' : ''}">${t(k)}</button>`).join('')}
      <button class="tab-sort" data-act="sort-sheet" aria-label="Sort"><svg class="ico"><use href="#i-sort"/></svg></button>
    </div>
    <div class="lib-stats">${t('stats')(st.tracks.toLocaleString(), st.albums.toLocaleString(), fmtTime(st.seconds))}</div>
    ${s.view === 'songs' ? `<div class="filter-row">
      ${[['all', t('all')], ['untagged', t('noAlbum')], ['nocover', t('noCover')], ['fav', t('favourites')]]
        .map(([k, label]) => `<button class="filter-chip ${(s.filter || 'all') === k ? 'is-on' : ''}" data-filter="${k}">${label}<i>${counts[k].toLocaleString()}</i></button>`).join('')}
    </div>` : ''}
  `;

  if (s.view === 'albums') {
    const list = albums();
    view.innerHTML = `${head}<div class="grid-albums stagger">${list.map((a, i) => `<div style="--i:${Math.min(i, 10)}">${albumCard(a)}</div>`).join('')}</div>`;
    attachRail(view, list, (a) => a.album, { selector: '[data-album-key]' });
    hydrateArt(view);
    wireRailPeek(view);
    return;
  }
  if (s.view === 'artists') {
    const list = artists();
    view.innerHTML = `${head}<div class="grid-albums stagger">${list.map((a, i) => `<div style="--i:${Math.min(i, 10)}">${artistCard(a)}</div>`).join('')}</div>`;
    attachRail(view, list, (a) => a.artist, { selector: '[data-artist-key]' });
    hydrateArt(view);
    wireRailPeek(view);
    return;
  }
  if (s.view === 'genres') {
    const map = new Map();
    for (const t of lib.tracks) {
      const g = (t.genre || '').trim() || 'Unknown genre';
      if (!map.has(g)) map.set(g, { key: g, genre: g, tracks: [], artId: t.artId });
      const e = map.get(g);
      e.tracks.push(t);
      if (!e.artId && t.artId) e.artId = t.artId;
    }
    const list = Array.from(map.values()).sort((a, b) => a.genre.localeCompare(b.genre));
    view.innerHTML = `${head}<div class="tracks stagger">${list.map((g, i) => `<div class="track" data-genre-key="${esc(g.key)}" role="button" tabindex="0" style="--i:${Math.min(i, 10)}">
      ${artBox(g.artId, 'track-art')}
      <span class="track-meta"><span class="track-name" dir="auto">${esc(g.genre)}</span>
        <span class="track-sub">${fmtCount(g.tracks.length, 'track')}</span></span>
      <span class="track-end"><svg class="ico chev" style="width:16px;height:16px;opacity:.5"><use href="#i-chevron-right"/></svg></span>
    </div>`).join('')}</div>`;
    hydrateArt(view);
    wireRailPeek(view);
    return;
  }
  if (s.view === 'folders') {
    const list = folders();
    // The same card the artists grid uses: square picture, then the name and the
    // count underneath. A folder is a thing with a picture, not a row.
    const folderCard = (f, i) => {
      const covers = (f.covers || []).slice(0, 4);
      // one cover fills the tile; two to four fill every cell of the mosaic
      const art = covers.length
        ? (covers.length === 1
          ? `<span class="card-art folder-single"><img data-art="${esc(covers[0])}" alt="" loading="lazy" decoding="async"></span>`
          : `<span class="card-art folder-mosaic n${covers.length}">${covers.map((a) => `<img data-art="${esc(a)}" alt="" loading="lazy" decoding="async">`).join('')}</span>`)
        : `<span class="card-art folder-glyph" style="--ph-h:${(phFor(f.key) % 360)}"><svg class="ico"><use href="#i-library"/></svg></span>`;
      return `<div style="--i:${Math.min(i, 10)}"><button class="card folder-card" data-folder-key="${esc(f.key)}" data-group-ids="${f.tracks.map((t) => esc(t.id)).join(',')}">
        ${art}
        <span class="card-title" dir="auto">${esc(f.name === '(root)' ? t('rootFolder') : f.name)}</span>
        <span class="card-sub" dir="auto">${f.parent ? `${esc(f.parent)} · ` : ''}${fmtCount(f.tracks.length, 'track')}</span>
      </button></div>`;
    };
    // Playlists live in the same grid as folders, because that is where he
    // looks for "things I put together myself".
    const plCard = (p) => `<div><button class="card folder-card" data-playlist-id="${esc(p.id)}">
        <span class="card-art folder-glyph" style="--ph-h:${(phFor(p.id) % 360)}"><svg class="ico"><use href="#i-queue"/></svg></span>
        <span class="card-title" dir="auto">${esc(p.name)}</span>
        <span class="card-sub">${fmtCount(p.trackIds.length, 'track')}</span></button></div>`;
    const plNew = `<div><button class="card folder-card" data-act="new-playlist">
        <span class="card-art folder-glyph is-new"><svg class="ico"><use href="#i-plus"/></svg></span>
        <span class="card-title">${t('newPlaylist')}</span>
        <span class="card-sub">${t('playlistEmptyHint')}</span></button></div>`;
    const plCards = (playlists || []).map(plCard).join('') + plNew;
    view.innerHTML = `${head}<div class="grid-albums stagger">${plCards}${list.map(folderCard).join('')}</div>`;
    attachRail(view, list, (f) => (f.name === '(root)' ? t('rootFolder') : f.name), { selector: '[data-folder-key]' });
    hydrateArt(view);
    wireRailPeek(view);
    return;
  }

  const filter = s.filter || 'all';
  const base = filter === 'untagged' ? lib.tracks.filter((t) => !t.album)
    : filter === 'nocover' ? lib.tracks.filter((t) => !t.artId)
    : filter === 'fav' ? lib.tracks.filter((t) => t.fav)
    : lib.tracks;
  const list = sortedTracks(base, s.sort, s.sortDir);
  viewState.list = list;
  viewState.context = 'Library';
  const emptyMsg = filter === 'untagged' ? 'Every track already has an album name.'
    : filter === 'nocover' ? 'Every track already has a cover.'
    : filter === 'fav' ? 'Nothing is marked as a favourite yet.'
    : 'Nothing to show.';
  view.innerHTML = list.length
    ? `${head}<div class="tracks" id="trackList"></div>`
    : `${head}<div class="empty"><h3>${t('emptyNothing')}</h3><p>${esc(emptyMsg)}</p>
        <button class="btn btn-ghost" data-filter="all">Show all tracks</button></div>`;
  hydrateArt(view);
  const mount = $('#trackList');
  if (!mount) return;
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => trackRow(t, i) });
  viewState.vlist.set(list);
  attachRail(view, list, (x) => x.title);
}

function onboarding() {
  if (canNative()) return nativeOnboarding();
  return `<div class="onboard">
    <div class="onboard-kicker">Venx</div>
    <h2>Bring your<br><em>whole</em> library.</h2>
    <p class="lede">Venx plays the music you already own, straight from your folders. Nothing is uploaded, nothing is copied, nothing is converted.</p>
    <div class="onboard-actions">
      <button class="btn btn-primary" data-act="import-folder"><svg class="ico"><use href="#i-folder-plus"/></svg>Choose a folder</button>
      <button class="btn btn-ghost" data-act="import-files"><svg class="ico"><use href="#i-upload"/></svg>Pick files instead</button>
    </div>
    <div class="onboard-facts">
      <div class="fact"><svg class="ico"><use href="#i-lock"/></svg><div><b>Stays on this device</b><span>Your library is read from disk and indexed locally. Nothing is sent anywhere.</span></div></div>
      <div class="fact"><svg class="ico"><use href="#i-spark"/></svg><div><b>Built for a big library</b><span>Thousands of tracks stay quick: the list is virtualised and artwork is cached.</span></div></div>
      <div class="fact"><svg class="ico"><use href="#i-note"/></svg><div><b>No account, no ads</b><span>No sign in, no tracking, no recommendation feed.</span></div></div>
    </div>
    <div class="onboard-foot"><svg class="ico"><use href="#i-lock"/></svg><span>On desktop and Android Chrome you can point Venx at a folder once and it stays connected.</span></div>
  </div>`;
}

function nativeOnboarding() {
  return `<div class="onboard">
    <div class="onboard-kicker">Venx</div>
    <h2>Your music.<br><em>This phone.</em></h2>
    <p class="lede">Venx reads the music already on this device. Nothing is uploaded, nothing is copied, and no account is needed.</p>
    <div class="onboard-actions">
      <button class="btn btn-primary" data-act="import-native"><svg class="ico"><use href="#i-phone"/></svg>Allow access and scan</button>
    </div>
    <div class="onboard-facts">
      <div class="fact"><svg class="ico"><use href="#i-lock"/></svg><div><b>Stays on this phone</b><span>Venx reads your media library directly. Your files are never moved or sent anywhere.</span></div></div>
      <div class="fact"><svg class="ico"><use href="#i-note"/></svg><div><b>Plays in the background</b><span>Notification, lock screen and Bluetooth controls come from the system player.</span></div></div>
    </div>
    <div class="onboard-foot"><svg class="ico"><use href="#i-lock"/></svg><span>If your music is on an SD card or a folder Android has not indexed yet, it may not appear. Rescan from Settings after the phone indexes it.</span></div>
  </div>`;
}

// ---------- simple lists ----------
export function renderRecent() {
  const list = recentlyPlayed(200);
  viewState.list = list;
  viewState.context = 'Recently played';
  renderListPage('Recently played', list, { empty: t('emptyRecent'), kicker: 'History' });
}

export function renderFavourites() {
  const list = favourites();
  viewState.list = list;
  viewState.context = 'Favourites';
  renderListPage('Favourites', list, { empty: 'Tap the heart on a track to keep it here.', kicker: 'Your picks' });
}

function renderListPage(title, list, { empty, kicker } = {}) {
  const view = $('#view');
  if (!list.length) {
    view.innerHTML = `<div class="empty"><svg class="ico"><use href="#i-heart"/></svg><h3>${esc(title)}</h3><p>${esc(empty || '')}</p></div>`;
    return;
  }
  view.innerHTML = `
    <div class="lib-stats" style="margin-top:6px">${esc(kicker || '')} <span style="opacity:.4">·</span> ${fmtCount(list.length, 'track')} <span style="opacity:.4">·</span> ${fmtTime(list.reduce((n, t) => n + (t.duration || 0), 0))}</div>
    <div class="hero-actions"><button class="btn btn-primary" style="height:44px;padding:0 22px;flex:none" data-act="play-list"><svg class="ico"><use href="#i-play"/></svg>Play</button>
        <button class="btn btn-ghost" style="height:44px;padding:0 16px;flex:none" data-act="queue-list"><svg class="ico"><use href="#i-queue"/></svg>${t('addToQueue')}</button>
      <button class="btn btn-ghost" style="height:44px;padding:0 18px;flex:none" data-act="shuffle-list"><svg class="ico"><use href="#i-shuffle"/></svg>Shuffle</button></div>
    <div class="tracks" id="trackList"></div>`;
  const mount = $('#trackList');
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => trackRow(t, i) });
  viewState.vlist.set(list);
}

// ---------- search ----------
export function renderCatalog() {
  const view = $('#view');
  view.innerHTML = `
    <div class="section" style="margin-top:12px">
      <p style="color:var(--muted);font-size:12.5px;line-height:1.6;margin:0 0 10px">${esc(t('catalogHint'))}</p>
      <div class="cat-search">
        <input id="catInput" type="search" placeholder="${esc(t('catalogPlaceholder'))}" autocomplete="off">
        <button class="btn btn-ghost" id="catGo">${esc(t('catalogSearch'))}</button>
      </div>
      <div id="catResults" class="cat-results"><div class="empty"><p>${esc(t('catalogEmpty'))}</p></div></div>
      <div class="section" style="margin-top:16px">
        <div class="section-head"><h2 class="section-title">${esc(t('archiveTitle'))}</h2></div>
        <p style="color:var(--muted);font-size:12px;margin:0 0 8px">${esc(t('archiveHint'))}</p>
        <div id="arcResults" class="cat-results"></div>
      </div>
      <div class="link-add">
        <b>${esc(t('addFromLink'))}</b>
        <span>${esc(t('addFromLinkHint'))}</span>
        <div class="cat-search">
          <input id="linkInput" type="url" placeholder="${esc(t('linkPlaceholder'))}" autocomplete="off">
          <button class="btn btn-ghost" id="linkGo">${esc(t('linkAdd'))}</button>
        </div>
      </div>
    </div>`;
}

export async function runCatalogSearch(query) {
  const box = $('#catResults');
  if (!box) return;
  const q = String(query || '').trim();
  if (!q) { box.innerHTML = `<div class="empty"><p>${esc(t('catalogEmpty'))}</p></div>`; return; }
  box.innerHTML = `<div class="empty"><p>${esc(t('catalogSearch'))}…</p></div>`;
  const results = await searchCatalog(q);
  viewState.catalogResults = results;
  if (!results.length) { box.innerHTML = `<div class="empty"><p>${esc(t('catalogNoResults'))}</p></div>`; return; }
  const arc = await searchArchive(q);
  const arcBox = $('#arcResults');
  if (arcBox) {
    arcBox.innerHTML = arc.length ? arc.map((r) => `
      <div class="cat-row">
        <div class="cat-art">${r.art ? `<img src="${esc(r.art)}" alt="" loading="lazy">` : ''}</div>
        <div class="cat-text">
          <b dir="auto">${esc(r.title)}</b>
          <span dir="auto">${esc(r.artist)}</span>
          <i class="cat-badge is-dl">${esc(t('archiveTitle'))}</i>
        </div>
        <button class="cat-play" data-arc-dl="${esc(r.id)}">${esc(t('archiveDownload'))}</button>
      </div>`).join('') : `<div class="empty"><p>${esc(t('catalogNoResults'))}</p></div>`;
  }
  box.innerHTML = results.map((r) => `
    <div class="cat-row" data-cat-id="${esc(r.id)}">
      <div class="cat-art">${r.art ? `<img src="${esc(r.art)}" alt="" loading="lazy">` : ''}</div>
      <div class="cat-text">
        <b dir="auto">${esc(r.title)}</b>
        <span dir="auto">${esc(r.artist)}${r.album ? ` · ${esc(r.album)}` : ''}</span>
        <i class="cat-badge">${esc(t('previewOnly'))}</i>
      </div>
      <button class="cat-play" data-cat-play="${esc(r.id)}">${previewing() === r.id ? esc(t('previewStop')) : esc(t('previewPlay'))}</button>
    </div>`).join('');
}

export function renderSearch() {
  const view = $('#view');
  view.innerHTML = `
    <div class="search-field">
      <svg class="ico"><use href="#i-search"/></svg>
      <input id="searchInput" type="search" placeholder="Songs, artists, albums" autocomplete="off" spellcheck="false" value="${esc(viewState.query)}">
    </div>
    <div id="searchResults"></div>`;
  const input = $('#searchInput');
  input.addEventListener('input', () => {
    viewState.query = input.value;
    drawSearchResults();
  });
  if (window.matchMedia('(min-width:920px)').matches) input.focus();
  drawSearchResults();
}

function drawSearchResults() {
  const host = $('#searchResults');
  if (!host) return;
  const q = viewState.query.trim();
  if (!q) {
    const recent = recentlyPlayed(8);
    host.innerHTML = `
      <div class="section"><div class="section-head"><h2 class="section-title">Search your library</h2></div>
      <p style="color:var(--muted);font-size:13px;line-height:1.6">Everything is matched on this device, as you type. Titles, artists, albums, folders.</p></div>
      <div class="section"><div class="section-head"><h2 class="section-title">Try the catalog</h2></div>
        <div class="chip-row">${['Arabic pop', 'Rap', 'Classic', 'Quran', 'Piano'].map((c) => `<button class="chip" data-cat-try="${esc(c)}">${esc(c)}</button>`).join('')}</div></div>
      ${recent.length ? `<div class="section"><div class="section-head"><h2 class="section-title">${t('recentlyPlayed')}</h2></div>
        <div class="scroller">${recent.map((t) => `<button class="card" data-track-id="${esc(t.id)}" data-ctx="recent">
          ${artBox(t, 'card-art')}
          <span class="card-title" dir="auto">${esc(t.title)}</span><span class="card-sub"><bdi dir="auto">${esc(t.artist)}</bdi></span></button>`).join('')}</div></div>` : ''}`;
    hydrateArt(host);
    return;
  }
  const results = search(q, 80);
  viewState.list = results;
  viewState.context = 'Search';
  if (!results.length) {
    host.innerHTML = `<div class="empty"><svg class="ico"><use href="#i-search"/></svg><h3>${t('emptyNoMatches')}</h3><p>${t('emptyNoMatchesBody')(esc(q))}</p></div>
      <div id="catSection"></div>`;
    drawCatalogSection(q);
    return;
  }
  host.innerHTML = `<div class="lib-stats" style="margin-top:16px">${fmtCount(results.length, 'result')}</div><div class="tracks" id="trackList"></div>
    <div id="catSection"></div>`;
  const mount = $('#trackList');
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => trackRow(t, i) });
  viewState.vlist.set(results);
  drawCatalogSection(q);
}

// The catalog lives on this screen rather than behind a button: his library is
// a local answer and always arrives first, and the network section fills in
// under it, saying so while it looks and if it cannot be reached.
let catSeq = 0;
async function drawCatalogSection(q) {
  const host = document.getElementById('catSection');
  if (!host) return;
  const seq = ++catSeq;
  host.innerHTML = `<div class="section"><div class="section-head"><h2 class="section-title">From the catalog</h2></div>
    <p class="cat-note" id="catNote">Looking…</p><div id="catList"></div></div>`;
  let items = [];
  try {
    const { searchCatalog } = await import('./catalog.js');
    items = await searchCatalog(q, { limit: 12 });
  } catch { items = []; }
  if (seq !== catSeq) return;
  const note = document.getElementById('catNote');
  const list = document.getElementById('catList');
  if (!list) return;
  if (!items.length) {
    if (note) note.textContent = 'The catalog did not answer. Your library results above are complete.';
    return;
  }
  if (note) note.textContent = 'Streaming catalogue — thirty-second previews.';
  list.innerHTML = items.map((r) => `
    <div class="cat-row" data-cat-id="${esc(r.id)}">
      <div class="cat-art">${r.art ? `<img src="${esc(r.art)}" alt="" loading="lazy">` : ''}</div>
      <div class="cat-text"><b dir="auto">${esc(r.title)}</b><span dir="auto">${esc(r.artist)}</span></div>
      <button class="cat-play" data-cat-play="${esc(r.id)}">${esc(t('previewPlay'))}</button>
    </div>`).join('');
  viewState.catalogResults = items;
}

// ---------- album / artist / folder / playlist ----------
export function albumTitleFor(key) {
  const a = albums().find((x) => x.key === key);
  return a?.album || '';
}

export function artistNameFor(key) {
  const a = artists().find((x) => x.key === key);
  return a?.artist || '';
}

export function renderAlbum(key) {
  const a = albums().find((x) => x.key === key);
  const view = $('#view');
  if (!a) { view.innerHTML = `<div class="empty"><h3>${t('emptyAlbum')}</h3></div>`; return; }
  viewState.list = a.tracks;
  viewState.context = a.album;
  view.innerHTML = `<div class="hero">
    ${artBox({ artId: a.artId, album: a.album, artist: a.artist }, 'hero-art', 'i-disc')}
    <div>
      <h2 dir="auto">${esc(a.album)}</h2>
      <div class="hero-meta">${esc(a.artist)}<span style="opacity:.4">·</span>${a.year ? `${esc(a.year)}<span style="opacity:.4">·</span>` : ''}${fmtCount(a.tracks.length, 'track')}<span style="opacity:.4">·</span>${fmtTime(a.duration)}</div>
      <div class="hero-actions">
        <button class="btn btn-primary" style="height:44px;padding:0 22px;flex:none" data-act="play-list"><svg class="ico"><use href="#i-play"/></svg>Play</button>
        <button class="btn btn-ghost" style="height:44px;padding:0 16px;flex:none" data-act="queue-list"><svg class="ico"><use href="#i-queue"/></svg>${t('addToQueue')}</button>
        <button class="iconbtn" data-act="shuffle-list" aria-label="Shuffle"><svg class="ico"><use href="#i-shuffle"/></svg></button>
        <button class="iconbtn" data-act="album-menu" aria-label="More"><svg class="ico"><use href="#i-more"/></svg></button>
      </div>
    </div>
  </div>
  <div class="tracks" id="trackList" style="margin-top:22px"></div>`;
  hydrateArt(view);
  const mount = $('#trackList');
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => albumRow(t, i) });
  viewState.vlist.set(a.tracks);
}

export async function openMergeArtistSheet(currentName) {
  const list = artists().filter((a) => a.artist.toLowerCase() !== String(currentName).toLowerCase());
  openSheet({
    title: t('mergeArtist'),
    body: `<p class="dup-safe">${esc(t('mergeArtistHint'))}</p>
      <div class="dup-list">${list.slice(0, 200).map((a) => `
        <div class="dup-row">
          <div class="dup-text"><b dir="auto">${esc(a.artist)}</b><span>${esc(t('dupCount')(a.tracks.length))}</span></div>
          <button class="btn btn-ghost" data-merge-into="${esc(a.artist)}">${esc(t('mergeInto'))}</button>
        </div>`).join('')}</div>`,
    onMount: (host) => {
      host.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-merge-into]');
        if (!btn) return;
        btn.disabled = true;
        const into = btn.dataset.mergeInto;
        const n = await mergeArtists(currentName, into);
        closeSheet();
        toast(t('mergedCount')(n), 3000);
        location.hash = `#/artist/${encodeURIComponent(into.toLowerCase())}`;
        bus.emit('library', null);
      });
    },
  });
}

export function renderArtist(key) {
  const a = artists().find((x) => x.key === key);
  const view = $('#view');
  if (!a) { view.innerHTML = `<div class="empty"><h3>${t('emptyArtist')}</h3></div>`; return; }
  viewState.list = sortedTracks(a.tracks, 'album', 'asc');
  viewState.context = a.artist;
  const albs = albums().filter((al) => a.tracks.some((t) => t.albumKey === al.key));
  view.innerHTML = `<div class="hero">
    ${artBox({ artId: a.artId, album: a.artist, artist: a.artist }, 'hero-art round', 'i-person')}
    <div>
      <h2 dir="auto">${esc(a.artist)}</h2>
      <div class="hero-meta">${fmtCount(a.tracks.length, 'track')}<span style="opacity:.4">·</span>${fmtCount(albs.length, 'album')}</div>
      <div class="hero-actions">
        <button class="btn btn-primary" style="height:44px;padding:0 22px;flex:none" data-act="play-list"><svg class="ico"><use href="#i-play"/></svg>Play</button>
        <button class="btn btn-ghost" style="height:44px;padding:0 16px;flex:none" data-act="queue-list"><svg class="ico"><use href="#i-queue"/></svg>${t('addToQueue')}</button>
        <button class="iconbtn" data-act="shuffle-list" aria-label="Shuffle"><svg class="ico"><use href="#i-shuffle"/></svg></button>
        <button class="iconbtn" data-act="merge-artist" data-name="${esc(a.artist)}" aria-label="${esc(t('mergeArtist'))}"><svg class="ico"><use href="#i-plus"/></svg></button>
      </div>
    </div>
  </div>
  <section class="section"><div class="section-head"><h2 class="section-title">Albums</h2></div>
    <div class="scroller">${albs.map(albumCard).join('')}</div></section>
  <section class="section"><div class="section-head"><h2 class="section-title">All tracks</h2></div>
    <div class="tracks" id="trackList"></div></section>`;
  hydrateArt(view);
  const mount = $('#trackList');
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => trackRow(t, i) });
  viewState.vlist.set(viewState.list);
}

export function renderGenre(key) {
  const all = lib.tracks.filter((t) => ((t.genre || '').trim() || 'Unknown genre') === key);
  const list = sortedTracks(all, 'artist', 'asc');
  viewState.list = list;
  viewState.context = key;
  view.innerHTML = `<div class="lib-stats" style="margin-top:6px">${esc(key)} · ${fmtCount(list.length, 'track')}</div>
    <div class="hero-actions"><button class="btn btn-primary" style="height:44px;padding:0 22px;flex:none" data-act="play-list"><svg class="ico"><use href="#i-play"/></svg>Play</button>
        <button class="btn btn-ghost" style="height:44px;padding:0 16px;flex:none" data-act="queue-list"><svg class="ico"><use href="#i-queue"/></svg>${t('addToQueue')}</button></div>
    <div class="tracks" id="trackList"></div>`;
  const mount = $('#trackList');
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => trackRow(t, i) });
  viewState.vlist.set(list);
}

export function renderFolder(key) {
  const f = folders().find((x) => x.key === key);
  const view = $('#view');
  if (!f) { view.innerHTML = `<div class="empty"><h3>${t('emptyFolder')}</h3></div>`; return; }
  const list = sortedTracks(f.tracks, 'title', 'asc');
  viewState.list = list;
  viewState.context = f.folder;
  view.innerHTML = `<div class="lib-stats" style="margin-top:6px">${esc(f.folder)} <span style="opacity:.4">·</span> ${fmtCount(list.length, 'track')}</div>
    <div class="hero-actions"><button class="btn btn-primary" style="height:44px;padding:0 22px;flex:none" data-act="play-list"><svg class="ico"><use href="#i-play"/></svg>Play</button>
        <button class="btn btn-ghost" style="height:44px;padding:0 16px;flex:none" data-act="queue-list"><svg class="ico"><use href="#i-queue"/></svg>${t('addToQueue')}</button></div>
    <div class="tracks" id="trackList"></div>`;
  const mount = $('#trackList');
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => trackRow(t, i) });
  viewState.vlist.set(list);
}

export async function renderPlaylist(id) {
  const pls = await listPlaylists();
  const p = pls.find((x) => x.id === id);
  const view = $('#view');
  if (!p) { view.innerHTML = `<div class="empty"><h3>${t('emptyPlaylist')}</h3></div>`; return; }
  const list = p.trackIds.map((tid) => lib.byId.get(tid)).filter(Boolean);
  viewState.list = list;
  viewState.context = p.name;
  view.innerHTML = `<div class="hero"><div>
      <h2 style="font-size:40px">${esc(p.name)}</h2>
      <div class="hero-meta">${fmtCount(list.length, 'track')}<span style="opacity:.4">·</span>${fmtTime(list.reduce((n, t) => n + (t.duration || 0), 0))}</div>
      <div class="hero-actions">
        <button class="btn btn-primary" style="height:44px;padding:0 22px;flex:none" data-act="play-list"><svg class="ico"><use href="#i-play"/></svg>Play</button>
        <button class="btn btn-ghost" style="height:44px;padding:0 16px;flex:none" data-act="queue-list"><svg class="ico"><use href="#i-queue"/></svg>${t('addToQueue')}</button>
        <button class="iconbtn" data-act="playlist-menu" data-id="${esc(p.id)}" aria-label="More"><svg class="ico"><use href="#i-more"/></svg></button>
      </div></div></div>
    <div class="tracks" id="trackList"></div>`;
  const mount = $('#trackList');
  if (viewState.vlist) viewState.vlist.destroy();
  viewState.vlist = new VirtualList(mount, { render: (t, i) => trackRow(t, i) });
  viewState.vlist.set(list);
}


// ---------- listening ----------
// Built only from what the app already records: a play count and when it was
// last played. Nothing here is invented, and an empty history says so.
export function renderStats() {
  const view = $('#view');
  const st = listeningStats();
  // a span a person reads: minutes under an hour, hours and minutes above it
  const mins = Math.round(st.hours * 60);
  const hours = mins < 60 ? `${mins}` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
  if (!st.played) {
    view.innerHTML = `<div class="empty"><h3>${t('statsEmpty')}</h3><p>${t('statsEmptyHint')}</p></div>`;
    return;
  }
  const tile = (n, label) => `<div class="stat-tile"><b>${n}</b><span>${label}</span></div>`;
  const maxPlays = st.topTracks[0]?.playCount || 1;
  view.innerHTML = `
    <div class="stat-grid">
      ${tile(st.totalPlays.toLocaleString(), t('statPlays'))}
      ${tile(st.played.toLocaleString(), t('statTracksPlayed'))}
      ${tile(hours, mins < 60 ? t('statMinutes') : t('statHours'))}
    </div>
    <section class="section">
      <div class="section-head"><h2 class="section-title">${t('mostPlayed')}</h2></div>
      <div class="stat-list">
        ${st.topTracks.map((tr, i) => `<button class="stat-row" data-track-id="${esc(tr.id)}" data-ctx="stats">
          <span class="stat-num">${i + 1}</span>
          <span class="track-meta"><span class="track-name" dir="auto">${esc(tr.title)}</span>
            <span class="track-sub" dir="auto">${esc(tr.artist || '')}</span></span>
          <span class="stat-count">${tr.playCount}</span>
          <span class="stat-bar" style="--w:${Math.round((tr.playCount / maxPlays) * 100)}%"></span>
        </button>`).join('')}
      </div>
    </section>
    <section class="section">
      <div class="section-head"><h2 class="section-title">${t('topArtists')}</h2></div>
      <div class="stat-list">
        ${st.topArtists.map((a, i) => `<button class="stat-row" data-artist-key="${esc(a.name.toLowerCase())}">
          <span class="stat-num">${i + 1}</span>
          <span class="track-meta"><span class="track-name" dir="auto">${esc(a.name)}</span>
            <span class="track-sub">${fmtCount(a.tracks, 'track')}</span></span>
          <span class="stat-count">${a.plays}</span>
        </button>`).join('')}
      </div>
    </section>
    <div style="height:20px"></div>`;
}

// ---------- settings ----------
function autoPlaySummary(s) {
  const ap = s.autoPlay || {};
  const on = [];
  if (ap.wired) on.push(t('autoPlayWired'));
  if (ap.bluetooth) on.push(t('autoPlayBluetooth'));
  return on.length ? on.join(' · ') : t('autoPlayOff');
}

export function coverLineFor() { return coverLine(); }

function coverLine() {
  const list = libState.tracks || [];
  const total = list.length;
  if (!total) return t('coverJobHint');
  const withArt = list.filter((x) => !!x.artId).length;
  const pct = Math.round((withArt / total) * 100);
  const fmt = t('coverJobProgress');
  const line = typeof fmt === 'function' ? fmt(withArt, total, pct) : `${withArt}/${total} (${pct}%)`;
  return `${line} · ${t('coverJobHint')}`;
}

function loudLine() {
  const measured = (libState.tracks || []).filter((x) => typeof x.loudDb === 'number').length;
  const total = (libState.tracks || []).length;
  if (!total) return '';
  const pct = Math.round((measured / total) * 100);
  return `${measured}/${total} (${pct}%)`;
}

export async function openFillTagsSheet(onlyIds = null) {
  const { proposeTagFills, applyTagFills } = await import('./library.js');
  let proposals = proposeTagFills();
  if (onlyIds && onlyIds.length) {
    const want = new Set(onlyIds);
    proposals = proposals.filter((p) => want.has(p.id));
  }
  if (!proposals.length) { toast(t('fillTagsNone')); return; }
  const sample = proposals.slice(0, 6).map((p) => {
    const tr = lib.byId.get(p.id);
    return `<div class="dup-row"><div class="dup-text"><b dir="auto">${esc(tr?.title || '')}</b>
      <span dir="auto">${esc(Object.entries(p.patch).map(([k, v]) => `${k}: ${v}`).join(' · '))}</span></div></div>`;
  }).join('');
  openSheet({
    title: t('fillTags'),
    body: `<p class="dup-safe">${esc(t('fillTagsCount')(proposals.length))}</p>
      <p class="dup-safe">${esc(t('fillTagsSafety'))}</p>
      <div class="dup-list">${sample}</div>
      <button class="btn btn-primary" id="fillGo" style="width:100%;height:46px;margin-top:14px">${esc(t('fillTagsGo')(proposals.length))}</button>`,
    onMount: (host) => {
      host.querySelector('#fillGo')?.addEventListener('click', async () => {
        const n = await applyTagFills(proposals);
        closeSheet();
        toast(t('fillTagsDone')(n), 5000);
        await render();
      });
    },
  });
}

export async function renderSettings() {
  const view = $('#view');
  let tagUndoLine = '';
  try {
    const { tagUndoState } = await import('./library.js');
    const u = await tagUndoState();
    if (u) tagUndoLine = t('undoTagsLine')(u.items.length);
  } catch { /* no undo is fine */ }
  // Paint at once. A tab that waits on three reads before it shows anything
  // looks broken whenever one of them is slow, and on a large library it is.
  view.innerHTML = `<div class="set-group"><h3>${t('appearance')}</h3>
    <div class="set-card"><div class="set-row"><svg class="ico"><use href="#i-settings"/></svg>
      <span class="set-row-text"><b>${t('settings')}</b><span>…</span></span></div></div></div>`;
  let s = {};
  let st = { tracks: 0, albums: 0, duration: 0 };
  let pls = [];
  try { s = (await getSettings()) || {}; } catch (e) { console.warn('settings', e); }
  try { st = stats(); } catch (e) { console.warn('stats', e); }
  try { pls = await listPlaylists(); } catch (e) { console.warn('playlists', e); }
  const themes = [['ink', t('themeInk'), '#0b0b10', '#f4f1ea', '#ce9e60'], ['amoled', t('themeAmoled'), '#000000', '#ffffff', '#deb06e'], ['porcelain', t('themePorcelain'), '#f2eee5', '#16140f', '#b06a2c'], ['dune', t('themeDune'), '#15100b', '#f6ead6', '#d6964e'], ['tide', t('themeTide'), '#06121a', '#e8f2f4', '#68beb2'], ['system', t('themeAuto'), '#2a2a31', '#dcd8cf', '#ce9e60']];
  view.innerHTML = `
    <div class="set-index">
      ${[['g-look', t('appearance')], ['g-library', t('libraryGroup')], ['g-play', t('playbackGroup')], ['g-device', t('deviceGroup')], ['g-about', t('about')]]
        .map(([id, label]) => `<button class="set-chip" data-goto="${id}">${esc(label)}</button>`).join('')}
    </div>
    <div class="set-group" id="g-look"><h3>${t('appearance')}</h3>
      <div class="set-card">
        <div class="theme-grid">
          ${themes.map(([k, label, bg, fg, ac]) => `<button class="theme-tile ${s.theme === k ? 'is-on' : ''}" data-theme-set="${k}">
            <span class="theme-swatch" style="background:${bg}"><i style="background:${fg};width:70%"></i><i style="background:${fg};width:45%"></i><i style="background:${ac};width:30%"></i></span>
            <span class="theme-name">${label}</span></button>`).join('')}
        </div>
        <div class="accent-row">
          <span class="accent-label">${t('language')}</span>
          ${[['ar', 'العربية'], ['en', 'English']].map(([k, label]) => `<button class="accent-chip ${(s.lang || 'ar') === k ? 'is-on' : ''}" data-act="set-lang" data-lang="${k}" style="width:auto;padding:0 14px;border-radius:999px;font-size:12.5px;color:var(--text-dim)">${label}</button>`).join('')}
        </div>
        <div class="accent-row">
          <span class="accent-label">${t('accent')}</span>
          ${[['auto', 'Theme'], ['blue', 'Blue'], ['brass', 'Brass'], ['rose', 'Rose'], ['moss', 'Moss'], ['ice', 'Ice'], ['clay', 'Clay'], ['art', 'Artwork']]
            .map(([k, label]) => `<button class="accent-chip ${(k === 'art' && s.accentFromArt) || (!s.accentFromArt && (s.accent === k || (k === 'auto' && (!s.accent || s.accent === 'auto')))) ? 'is-on' : ''}"
              data-accent-set="${k}" title="${label}"><i class="ac-${k}"></i></button>`).join('')}
        </div>
        <button class="set-row" data-act="seek-chooser">
          <svg class="ico"><use href="#i-speed"/></svg>
          <span class="set-row-text"><b>${t('seekControl')}</b><span>${t('seekHint')}</span></span>
          <span class="val">${({ring:t('seekRing'),arc:t('seekArc'),wave:t('seekWave'),segments:t('seekSegments'),playring:t('seekPlayring'),side:t('seekSide'),bar:t('seekBar')})[s.seek || 'ring']}</span>
        </button>
        <div class="set-row" style="display:block">
          <b style="font-size:14px;font-weight:500">${t('layoutLabel')}</b>
          <div class="layout-pick">
            <button class="layout-tile ${(s.layout || 'cover') === 'cover' ? 'is-on' : ''}" data-layout-set="cover">
              <span class="layout-mock"><i class="lm-art"></i><i class="lm-line"></i><i class="lm-line short"></i><i class="lm-bar"></i></span>
              <span>${t('layoutCover')}</span></button>
            <button class="layout-tile ${s.layout === 'console' ? 'is-on' : ''}" data-layout-set="console">
              <span class="layout-mock compact"><i class="lm-art sm"></i><i class="lm-line"></i><i class="lm-line short"></i><i class="lm-bar"></i><i class="lm-line"></i></span>
              <span>${t('layoutConsole')}</span></button>
          </div>
        </div>
        <button class="set-row" data-act="toggle-accent">
          <svg class="ico"><use href="#i-palette"/></svg>
          <span class="set-row-text"><b>${t('accentArt')}</b><span>${t('accentArtHint')}</span></span>
          <span class="switch ${s.accentFromArt ? 'is-on' : ''}"></span>
        </button>
        <button class="set-row" data-act="wifi-transfer">
          <svg class="ico"><use href="#i-folder-plus"/></svg>
          <span class="set-row-text"><b>${t('wifiTitle')}</b><span>${t('wifiHint')}</span></span>
        </button>
        <button class="set-row" data-act="autoplay">
          <svg class="ico"><use href="#i-volume"/></svg>
          <span class="set-row-text"><b>${t('autoPlay')}</b><span>${t('autoPlayHint')}</span></span>
          <span class="set-row-end">${autoPlaySummary(s)}</span>
        </button>
        <button class="set-row" data-act="duplicates">
          <svg class="ico"><use href="#i-note"/></svg>
          <span class="set-row-text"><b>${t('duplicates')}</b><span>${t('duplicatesHint')}</span></span>
          <span class="set-row-end">${duplicateGroups().length || ''}</span>
        </button>
        <button class="set-row" data-act="backup">
          <svg class="ico"><use href="#i-folder-plus"/></svg>
          <span class="set-row-text"><b>${t('backup')}</b><span>${t('backupHint')}</span></span>
        </button>
        <button class="set-row" data-act="restore">
          <svg class="ico"><use href="#i-folder-plus"/></svg>
          <span class="set-row-text"><b>${t('restore')}</b><span>${t('restoreHint')}</span></span>
        </button>
        <button class="set-row" data-act="toggle-normalise">
          <svg class="ico"><use href="#i-eq"/></svg>
          <span class="set-row-text"><b>${t('normalise')}</b><span>${t('normaliseHint')}</span></span>
          <span class="switch ${s.normalise === false ? '' : 'is-on'}"></span>
        </button>
        <button class="set-row" data-act="analyse-audio">
          <svg class="ico"><use href="#i-note"/></svg>
          <span class="set-row-text"><b>${t('analyseAudio')}</b><span id="loudProgress">${esc(loudLine(s))}</span></span>
          <span class="switch ${s.analyseRunning ? 'is-on' : ''}"></span>
        </button>
        <button class="set-row" data-act="lookup-info"><svg class="ico"><use href="#i-search"/></svg>
          <span class="set-row-text"><b>${t('lookupInfo')}</b><span>${t('lookupHint')}</span></span></button>
        <button class="set-row" data-act="fill-tags">
          <svg class="ico"><use href="#i-note"/></svg>
          <span class="set-row-text"><b>${t('fillTags')}</b><span>${t('fillTagsHint')}</span></span>
        </button>
        <button class="set-row" data-act="undo-tags" ${tagUndoLine ? '' : 'hidden'}>
          <svg class="ico"><use href="#i-refresh"/></svg>
          <span class="set-row-text"><b>${t('undoTags')}</b><span>${tagUndoLine || ''}</span></span>
        </button>
        <button class="set-row" data-act="refresh-library">
          <svg class="ico"><use href="#i-library"/></svg>
          <span class="set-row-text"><b>${t('refreshLib')}</b><span>${t('refreshLibHint')}</span></span>
        </button>
        <button class="set-row" data-act="fetch-covers">
          <svg class="ico"><use href="#i-note"/></svg>
          <span class="set-row-text"><b>${t('coverJobStart')}</b><span id="coverProgress">${esc(coverLine())}</span></span>
        </button>
        <button class="set-row" data-act="clear-covers">
          <svg class="ico"><use href="#i-trash"/></svg>
          <span class="set-row-text"><b>${t('clearCovers')}</b><span>${t('clearCoversHint')}</span></span>
        </button>
        <button class="set-row" data-act="toggle-calls">
          <svg class="ico"><use href="#i-phone"/></svg>
          <span class="set-row-text"><b>${t('hideCalls')}</b><span>${t('hideCallsHint')}</span></span>
          <span class="switch ${s.hideCalls === false ? '' : 'is-on'}"></span>
        </button>
        <button class="set-row" data-act="toggle-motion">
          <svg class="ico"><use href="#i-spark"/></svg>
          <span class="set-row-text"><b>${t('motion')}</b><span>${t('motionHint')}</span></span>
          <span class="switch ${s.npMotion === false ? '' : 'is-on'}"></span>
        </button>
      </div>
    </div>

    <div class="set-group" id="g-library"><h3>${t('libraryGroup')}</h3>
      <div class="set-card">
        <div class="set-row"><svg class="ico"><use href="#i-note"/></svg>
          <span class="set-row-text"><b>${fmtCount(st.tracks, 'track')}</b><span>${fmtCount(st.albums, 'album')} · ${fmtTime(st.seconds)} · ${st.art.toLocaleString()} with artwork</span></span></div>
        ${lib.sources.map((src) => `<button class="set-row" data-act="forget-source" data-id="${esc(src.id)}">
          <svg class="ico"><use href="#i-folder-plus"/></svg>
          <span class="set-row-text"><b>${esc(src.name)}</b><span>${src.kind === 'native' ? 'Android media library' : src.kind === 'dir' ? 'Connected folder' : 'Picked files'}</span></span>
          <span class="val">Remove</span></button>`).join('')}
        <button class="set-row" data-act="cleanup"><svg class="ico"><use href="#i-spark"/></svg>
          <span class="set-row-text"><b>Name untagged folders</b><span>${(() => { const n = lib.tracks.filter((x) => !x.album).length; return n === 1 ? '1 track has no album name yet' : `${n.toLocaleString()} tracks have no album name yet`; })()}</span></span>
          <span class="val">Open</span></button>
        <button class="set-row" data-act="import-folder"><svg class="ico"><use href="#i-folder-plus"/></svg>
          <span class="set-row-text"><b>Add a folder</b><span>Point Venx at another folder</span></span></button>
        <button class="set-row" data-act="import-files"><svg class="ico"><use href="#i-upload"/></svg>
          <span class="set-row-text"><b>Pick files</b><span>Choose individual files from anywhere</span></span></button>
        ${canNative() ? `<button class="set-row" data-act="import-native"><svg class="ico"><use href="#i-phone"/></svg>
          <span class="set-row-text"><b>Scan this device</b><span>Read Android's media library</span></span></button>` : ''}
      </div>
    </div>

    <div class="set-group" id="g-play"><h3>${t('playbackGroup')}</h3>
      <div class="set-card">
        <button class="set-row" data-act="eq-sheet"><svg class="ico"><use href="#i-eq"/></svg>
          <span class="set-row-text"><b>Equaliser</b><span>Five bands, saved per device</span></span>
          <span class="val">${s.eq?.enabled ? 'On' : 'Off'}</span></button>
        <button class="set-row" data-act="speed-sheet"><svg class="ico"><use href="#i-speed"/></svg>
          <span class="set-row-text"><b>Playback speed</b><span>Applies to everything you play</span></span>
          <span class="val">${player.rate}×</span></button>
        <button class="set-row" data-act="crossfade-sheet"><svg class="ico"><use href="#i-eq"/></svg>
          <span class="set-row-text"><b>${t('crossfade')}</b><span>${t('crossfadeHint')}</span></span>
          <span class="val">${player.crossfade ? `${player.crossfade}s` : t('off')}</span></button>
        <button class="set-row" data-act="sleep-sheet"><svg class="ico"><use href="#i-moon"/></svg>
          <span class="set-row-text"><b>Sleep timer</b><span>Stop after a set time or at the end of a track</span></span>
          <span class="val">${player.sleep ? 'On' : 'Off'}</span></button>
      </div>
    </div>

    <div class="set-group" id="g-device"><h3>${t('deviceGroup')}</h3>
      <div class="set-card">
        <button class="set-row" data-act="crash-log"><svg class="ico"><use href="#i-x"/></svg>
          <span class="set-row-text"><b>${t('lastCrash')}</b><span>${t('lastCrashHint')}</span></span></button>
        <button class="set-row" data-act="diagnostics"><svg class="ico"><use href="#i-phone"/></svg>
          <span class="set-row-text"><b>${t('deviceCheck')}</b><span>${t('deviceHint')}</span></span></button>
        <button class="set-row" data-act="clear-library"><svg class="ico"><use href="#i-trash"/></svg>
          <span class="set-row-text"><b style="color:#e0674f">Clear library</b><span>Forget the index. Your files are untouched.</span></span></button>
      </div>
    </div>
    <div class="set-group" id="g-about"><h3>${t('about')}</h3>
      <div class="set-card">
        <div class="set-row"><svg class="ico"><use href="#i-spark"/></svg>
          <span class="set-row-text"><b>Venx 0.2.98</b><span>Local-first music player. Built for Ahmed.</span></span></div>
        <div class="set-row"><svg class="ico"><use href="#i-lock"/></svg>
          <span class="set-row-text"><b>Nothing leaves this device</b><span>No account, no analytics, no ads. The only network call in the app is the lyrics lookup.</span></span></div>
        ${pls.length ? `<div class="set-row"><svg class="ico"><use href="#i-queue"/></svg>
          <span class="set-row-text"><b>${fmtCount(pls.length, 'playlist')}</b><span>${esc(pls.map((p) => p.name).slice(0, 4).join(', '))}</span></span></div>` : ''}
      </div>
    </div>

    <div style="height:20px"></div>`;
  // the section strip has to know where the title bar ends, or it parks itself
  // under it and the header's blur shows the chips through
  requestAnimationFrame(() => {
    const bar = document.querySelector('.topbar');
    if (bar) document.documentElement.style.setProperty('--topbar-h', `${Math.round(bar.getBoundingClientRect().height)}px`);
  });
}

// ---------- player bar + now playing ----------
export function renderPlayerBar() {
  const bar = $('#playerbar');
  const t = player.current;
  if (!t) { bar.hidden = true; return; }
  bar.hidden = false;
  $('#pbTitle').textContent = t.title;
  updateSleepChip();
  $('#pbArtist').textContent = [t.artist, t.album].filter(Boolean).join(' · ');
  const art = $('#pbArt');
  if (t.artId) {
    ensureArt(t.artId).then((url) => {
      if (url && player.current?.id === t.id) art.innerHTML = `<img src="${url}" alt="">`;
    });
  } else {
    art.className = 'pb-art art-ph';
    art.style.setProperty('--ph-h', phFor(`${t.album || ''}${t.artist || ''}`));
    art.innerHTML = `<span dir="auto">${esc(initialsFor(t))}</span>`;
  }
  syncButtons();
}

export function syncButtons() {
  const playing = player.playing;
  const setIcon = (btn, id) => { const u = btn?.querySelector('use'); if (u) u.setAttribute('href', `#${id}`); };
  setIcon($('#pbPlay'), playing ? 'i-pause' : 'i-play');
  setIcon($('#npPlay'), playing ? 'i-pause' : 'i-play');
  $('#pbPlay')?.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('#npPlay')?.setAttribute('aria-label', playing ? 'Pause' : 'Play');

  $('#pbShuffle')?.classList.toggle('is-on', player.shuffle);
  $('#npShuffle')?.classList.toggle('is-on', player.shuffle);
  $('#pbRepeat')?.classList.toggle('is-on', player.repeat !== 'off');
  $('#npRepeat')?.classList.toggle('is-on', player.repeat !== 'off');
  setIcon($('#pbRepeat'), player.repeat === 'one' ? 'i-repeat-one' : 'i-repeat');
  setIcon($('#npRepeat'), player.repeat === 'one' ? 'i-repeat-one' : 'i-repeat');

  const fav = !!player.current?.fav;
  $('#pbLike')?.classList.toggle('is-on', fav);
  $('#npLike')?.classList.toggle('is-on', fav);
  const use = $('#pbLike use'); if (use) use.setAttribute('href', fav ? '#i-heart-fill' : '#i-heart');
  const use2 = $('#npLike use'); if (use2) use2.setAttribute('href', fav ? '#i-heart-fill' : '#i-heart');

  const sl = player.sleep;
  const speedLabel = $('#npSpeedLabel');
  if (speedLabel) speedLabel.innerHTML = `${player.rate}&times;`;
  const sleepLabel = $('#npSleepLabel');
  if (sleepLabel) sleepLabel.textContent = sl ? (sl.mode === 'track' ? 'End' : sleepCountdown()) : '';
  $('#npSleepBtn')?.classList.toggle('is-on', !!sl);
}

function sleepCountdown() {
  if (!player.sleep || player.sleep.mode !== 'time') return 'Sleep';
  const left = Math.max(0, Math.round((player.sleep.endsAt - Date.now()) / 1000));
  return fmtTime(left);
}

// The header names where playback came from. A filesystem path is never a name.
function sourceLabel(track) {
  const ctx = String(player.context || '');
  const leaf = (v) => String(v || '').split('/').filter(Boolean).pop() || '';
  if (ctx && !ctx.includes('/') && !/^library$/i.test(ctx)) return ctx;
  if (track?.album) return track.album;
  const fromFolder = folderName(track || {});
  if (fromFolder) return fromFolder;
  return leaf(ctx);
}

export function openNpMoreSheet() {
  const track = player.current;
  const st = { rate: player.rate, sleep: player.sleep };
  openSheet({
    title: t('sheetNowPlaying'),
    body: `
      <button class="opt" data-np="queue"><svg class="ico"><use href="#i-queue"/></svg>Queue</button>
      <button class="opt" data-np="lyrics"><svg class="ico"><use href="#i-note"/></svg>Lyrics</button>
      <button class="opt" data-np="speed"><svg class="ico"><use href="#i-speed"/></svg>Playback speed<span class="val">${st.rate}×</span></button>
      <button class="opt" data-np="sleep"><svg class="ico"><use href="#i-moon"/></svg>Sleep timer<span class="val">${st.sleep ? (st.sleep.mode === 'track' ? 'End of track' : 'On') : 'Off'}</span></button>
      <div class="opt vol-row"><svg class="ico"><use href="#i-volume"/></svg>
        <span class="vol-label">Volume</span>
        <input type="range" class="vol-slider" id="npVolSheet" min="0" max="100" value="${Math.round((player.volume ?? 1) * 100)}" aria-label="Volume">
      </div>
      <button class="opt" data-np="eq"><svg class="ico"><use href="#i-eq"/></svg>Equaliser</button>
      ${track?.albumKey ? `<button class="opt" data-np="album"><svg class="ico"><use href="#i-disc"/></svg>Go to album</button>` : ''}
      ${track?.artistKey ? `<button class="opt" data-np="artist"><svg class="ico"><use href="#i-person"/></svg>Go to artist</button>` : ''}
      ${track ? `<button class="opt" data-np="edit"><svg class="ico"><use href="#i-spark"/></svg>Edit info &amp; cover</button>` : ''}`,
    onMount: (body) => {
      body.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-np]');
        if (!btn) return;
        const what = btn.dataset.np;
        closeSheet();
        if (what === 'queue') openQueue();
        if (what === 'lyrics') {
          closeSheet();
          import('./lyrics-page.js').then((m) => setTimeout(() => m.openLyricsPage(), 260));
        }
        if (what === 'speed') openSpeedSheet();
        if (what === 'sleep') openSleepSheet();
        if (what === 'eq') openEqualizerSheet();
        if (what === 'album' && track) location.hash = `#/album/${encodeURIComponent(track.albumKey)}`;
        if (what === 'artist' && track) location.hash = `#/artist/${encodeURIComponent(track.artistKey)}`;
        if (what === 'edit' && track) openEditInfo(track);
      });
      const vol = body.querySelector('#npVolSheet');
      vol?.addEventListener('input', (e) => setVolume(Number(e.target.value) / 100));
    },
  });
}

export async function updateNowPlaying(track) {
  const np = $('#np');
  if (!track) return;
  $('#npTitle').textContent = track.title;
  $('#npArtist').textContent = track.artist;
  const source = sourceLabel(track);
  const fromEl = $('#npFrom');
  const ql = document.querySelector('#npQueue span'); if (ql) ql.textContent = t('queueLabel');
  const ll = document.querySelector('#npLyricsBtn span'); if (ll) ll.textContent = t('lyricsLabel');
  const srcEl = $('#npSource');
  if (srcEl) srcEl.textContent = source;
  if (fromEl) fromEl.hidden = !source;
  const npAlbum = $('#npAlbum');
  if (npAlbum) npAlbum.textContent = [track.album, track.year].filter(Boolean).join(' · ');
  const artEl = $('#npArt');
  const titlesEl = document.querySelector('.np-titles');
  const bgEl = $('#npBg');
  const url = track.artId ? await ensureArt(track.artId) : null;
  // decode the next cover before fading, so the swap never lands mid-load
  if (url) await new Promise((res) => { const im = new Image(); im.onload = im.onerror = () => res(); im.src = url; });
  artEl.classList.add('is-swapping');
  titlesEl?.classList.add('is-swapping');
  setTimeout(() => {
    if (bgEl) bgEl.style.backgroundImage = url ? `url("${url}")` : 'none';
    if (url) {
      artEl.className = 'np-art';
      artEl.innerHTML = `<img src="${url}" alt="">`;
    } else {
      artEl.className = 'np-art art-ph';
      artEl.style.setProperty('--ph-h', phFor(`${track.album || ''}${track.artist || ''}`));
      artEl.innerHTML = `<span dir="auto">${esc(initialsFor(track))}</span>`;
    }
    requestAnimationFrame(() => {
      artEl.classList.remove('is-swapping');
      titlesEl?.classList.remove('is-swapping');
    });
  }, 230);
  renderPlayerBar();
  syncButtons();
}

export function updateTimes(t, d) {
  const pct = d ? (t / d) * 100 : 0;
  const pbSeek = $('#pbSeek');
  if (pbSeek && !pbSeek.dataset.dragging) { pbSeek.value = String(Math.round(pct * 10)); pbSeek.style.setProperty('--p', `${pct}%`); }
  seekUI.set(t, d);
  const prog = $('#pbProgress i');
  if (prog) prog.style.width = `${pct}%`;
  if (player.sleep) $('#npSleepLabel').textContent = player.sleep.mode === 'track' ? 'End' : sleepCountdown();
}

// ---------- sheets ----------
function V_list() { return viewState.list.length ? viewState.list : lib.tracks; }

export function openTrackMenu(track) {
  const inFav = track.fav;
  openSheet({
    title: track.title,
    body: `
      <button class="opt" data-sheet-act="fav"><svg class="ico"><use href="#${inFav ? 'i-heart-fill' : 'i-heart'}"/></svg>${inFav ? 'Remove from favourites' : 'Add to favourites'}</button>
      <button class="opt" data-sheet-act="edit"><svg class="ico"><use href="#i-spark"/></svg>Edit info &amp; cover</button>
      <button class="opt" data-sheet-act="lyrics"><svg class="ico"><use href="#i-note"/></svg>Lyrics &amp; timing</button>
      <button class="opt" data-sheet-act="story"><svg class="ico"><use href="#i-share"/></svg>${t('shareStory')}</button>
      <button class="opt" data-sheet-act="queue-next"><svg class="ico"><use href="#i-queue"/></svg>Play next</button>
      <button class="opt" data-sheet-act="add-playlist"><svg class="ico"><use href="#i-plus"/></svg>Add to playlist</button>
      <button class="opt" data-sheet-act="go-album"><svg class="ico"><use href="#i-disc"/></svg>Go to album</button>
      <button class="opt" data-sheet-act="go-artist"><svg class="ico"><use href="#i-person"/></svg>Go to artist</button>
      <button class="opt" data-sheet-act="remove" style="color:#e0674f"><svg class="ico" style="color:inherit"><use href="#i-trash"/></svg>Remove from library</button>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-sheet-act]');
        if (!btn) return;
        const act = btn.dataset.sheetAct;
        closeSheet();
        if (act === 'fav') { const { toggleFavourite } = await import('./library.js'); await toggleFavourite(track.id); renderPlayerBar(); syncButtons(); }
        if (act === 'edit') openEditInfo(track);
        if (act === 'lyrics') {
          const { openLyricsSheet } = await import('./lyrics-ui.js');
          if (player.current?.id !== track.id) { const list = V_list(); const i = list.findIndex((t) => t.id === track.id); await (await import('./player.js')).setQueue(list, i < 0 ? 0 : i, 'Library'); }
          openLyricsSheet();
        }
        if (act === 'story') {
          const { shareStory } = await import('./story.js');
          toast(t('shareStory') + '…', 2500);
          const res = await shareStory(track);
          toast(res?.ok === false ? t('shareStoryFail') : t('shareStoryDone'), 3000);
        }
        if (act === 'queue-next') { const { insertNext } = await import('./player.js'); await insertNext([track]); toast(t('tPlayingNext')); }
        if (act === 'add-playlist') openAddToPlaylist([track.id]);
        if (act === 'go-album') location.hash = `#/album/${encodeURIComponent(track.albumKey)}`;
        if (act === 'go-artist') {
          const first = (splitArtists(track.artist)[0] || track.artist || '').toLowerCase();
          location.hash = `#/artist/${encodeURIComponent(first)}`;
        }
        if (act === 'remove') { const { removeTrack } = await import('./library.js'); await removeTrack(track.id); toast(t('tRemovedFromLibrary')); }
      });
    },
  });
}

export async function openAddToPlaylist(trackIds) {
  const pls = await listPlaylists();
  openSheet({
    title: t('sheetAddPlaylist'),
    body: `${pls.map((p) => `<button class="opt" data-pl="${esc(p.id)}"><svg class="ico"><use href="#i-queue"/></svg>${esc(p.name)}<span class="val" style="margin-left:auto;color:var(--muted);font-size:12px">${p.trackIds.length}</span></button>`).join('')}
      <button class="opt" data-pl="__new"><svg class="ico"><use href="#i-plus"/></svg>New playlist</button>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-pl]');
        if (!btn) return;
        const { addToPlaylist, createPlaylist } = await import('./library.js');
        if (btn.dataset.pl === '__new') {
          const name = await askName(t('newPlaylist'), '', t('playlistName'));
          if (!name) return;
          const p = await createPlaylist(name.trim());
          await addToPlaylist(p.id, trackIds);
          toast(`Added to ${p.name}`);
        } else {
          await addToPlaylist(btn.dataset.pl, trackIds);
          toast(t('tAddedToPlaylist'));
        }
        closeSheet();
      });
    },
  });
}


// A name, typed in the app. window.prompt does nothing inside the Android web
// view, so creating or renaming a playlist on the phone silently failed.
export function confirmSheet(title, message) {
  return new Promise((resolve) => {
    let done = false;
    openSheet({
      title,
      body: `<div class="name-sheet"><p class="confirm-msg">${esc(message)}</p>
        <div class="name-actions">
          <button class="btn btn-ghost" data-confirm-no>Cancel</button>
          <button class="btn btn-danger" data-confirm-yes>${t('delete')}</button>
        </div></div>`,
      onMount: (body) => {
        const finish = (v) => { if (done) return; done = true; resolve(v); closeSheet(); };
        body.addEventListener('click', (e) => {
          if (e.target.closest('[data-confirm-yes]')) finish(true);
          else if (e.target.closest('[data-confirm-no]')) finish(false);
        });
      },
    });
  });
}

export function askName(title, value = '', label = 'Name') {
  return new Promise((resolve) => {
    let done = false;
    openSheet({
      title,
      body: `<div class="name-sheet">
        <input class="name-input" id="nameInput" type="text" value="${esc(value)}" placeholder="${esc(label)}" autocomplete="off" />
        <div class="name-actions">
          <button class="btn btn-ghost" data-name-cancel>Cancel</button>
          <button class="btn btn-primary" data-name-ok>${t('save')}</button>
        </div></div>`,
      onMount: (body) => {
        const input = body.querySelector('#nameInput');
        input?.focus();
        input?.select?.();
        const finish = (v) => { if (done) return; done = true; resolve(v); closeSheet(); };
        body.addEventListener('click', (e) => {
          if (e.target.closest('[data-name-cancel]')) finish(null);
          else if (e.target.closest('[data-name-ok]')) finish((input?.value || '').trim() || null);
        });
        input?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') finish((input.value || '').trim() || null);
        });
      },
    });
  });
}


// Rules, not a list of ids: the playlist fills itself from the library every
// time it is opened, so it cannot go stale.
export function openSmartSheet() {
  const years = lib.tracks.map((x) => Number(x.year)).filter((y) => Number.isFinite(y) && y > 1800);
  const minYear = years.length ? Math.min(...years) : '';
  const maxYear = years.length ? Math.max(...years) : '';
  openSheet({
    title: t('newSmart'),
    body: `<div class="name-sheet">
      <label class="smart-field"><span>${t('ruleGenre')}</span>
        <input class="name-input" id="smGenre" type="text" placeholder="${t('ruleGenreAny')}" autocomplete="off"></label>
      <div class="smart-pair">
        <label class="smart-field"><span>${t('ruleYearFrom')}</span>
          <input class="name-input" id="smYearMin" type="number" inputmode="numeric" placeholder="${minYear}"></label>
        <label class="smart-field"><span>${t('ruleYearTo')}</span>
          <input class="name-input" id="smYearMax" type="number" inputmode="numeric" placeholder="${maxYear}"></label>
      </div>
      <label class="smart-field"><span>${t('rulePlays')}</span>
        <input class="name-input" id="smPlays" type="number" inputmode="numeric" placeholder="0"></label>
      <label class="smart-field"><span>${t('ruleAdded')}</span>
        <input class="name-input" id="smDays" type="number" inputmode="numeric" placeholder="30"></label>
      <label class="smart-check"><input type="checkbox" id="smFav"><span>${t('ruleFav')}</span></label>
      <div class="name-actions">
        <button class="btn btn-ghost" data-smart-cancel>${t('cancel')}</button>
        <button class="btn btn-primary" data-smart-save>${t('save')}</button>
      </div></div>`,
    onMount: (body) => {
      const num = (id) => { const v = body.querySelector(id)?.value?.trim(); return v === '' || v == null ? null : Number(v); };
      body.addEventListener('click', async (e) => {
        if (e.target.closest('[data-smart-cancel]')) { closeSheet(); return; }
        if (!e.target.closest('[data-smart-save]')) return;
        const rules = {
          genre: body.querySelector('#smGenre')?.value?.trim() || '',
          yearMin: num('#smYearMin'), yearMax: num('#smYearMax'),
          minPlays: num('#smPlays'), addedWithinDays: num('#smDays'),
          favOnly: !!body.querySelector('#smFav')?.checked,
        };
        const name = await askName(t('newSmart'), tf('smartName', { genre: rules.genre || t('ruleEverything') }), t('playlistName'));
        if (!name) return;
        const { db } = await import('./db.js');
        const pl = { id: `pl_${Date.now().toString(36)}`, name, smart: rules, updated: Date.now(), trackIds: [] };
        await db.put('playlists', pl);
        closeSheet();
        toast(t('tSmartCreated'));
        renderLibrary();
      });
    },
  });
}


// Missing or weak info, looked up and written into blanks only. Same preview
// then apply shape as filling tags from file names, and the same undo.
export async function openLookupSheet() {
  const { needsInfo, lookup, patchFor } = await import('./meta.js');
  const weak = lib.tracks.filter(needsInfo);
  if (!weak.length) { toast(t('lookupNone')); return; }
  openSheet({
    title: t('lookupInfo'),
    body: `<p class="dup-safe">${esc(tf('lookupCount', { n: weak.length }))}</p>
      <p class="dup-safe">${t('lookupSafety')}</p>
      <div class="name-actions"><button class="btn btn-ghost" data-lookup-cancel>${t('cancel')}</button>
      <button class="btn btn-primary" data-lookup-go>${tf('lookupGo', { n: Math.min(20, weak.length) })}</button></div>
      <p class="dup-safe" id="lookupProgress" style="padding:8px 0 0"></p>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        if (e.target.closest('[data-lookup-cancel]')) { closeSheet(); return; }
        if (!e.target.closest('[data-lookup-go]')) return;
        const go = body.querySelector('[data-lookup-go]');
        go.disabled = true;
        const progress = body.querySelector('#lookupProgress');
        const batch = weak.slice(0, 20);
        const proposals = [];
        for (let i = 0; i < batch.length; i++) {
          const tr = batch[i];
          progress.textContent = tf('lookupProgress', { i: i + 1, n: batch.length });
          try {
            const found = await lookup(tr);
            const patch = patchFor(tr, found);
            if (patch) proposals.push({ id: tr.id, patch });
          } catch { /* a failed lookup is not a failed run */ }
        }
        if (!proposals.length) {
          progress.textContent = t('lookupNothing');
          go.disabled = false;
          return;
        }
        const { applyTagFills } = await import('./library.js');
        const n = await applyTagFills(proposals);
        closeSheet();
        toastAction(tf('lookupDone', { n }), t('undo'), async () => {
          const { undoTags } = await import('./library.js');
          const back = await undoTags();
          await renderLibrary();
          toast(tf('tRestoredCount', { n: back }));
        });
        await renderLibrary();
      });
    },
  });
}

export function openQueue() {
  const rowHtml = (t, i) => `<div class="queue-row ${i === player.index ? 'is-cur' : ''}" data-qi="${i}">
    <span class="qn">${i + 1}</span>
    ${t.artId ? `<img data-art="${esc(t.artId)}" alt="">` : `<span class="qa"></span>`}
    <span class="track-meta"><span class="track-name" dir="auto">${esc(t.title)}</span><span class="track-sub">${esc(t.artist)}</span></span>
    <span class="track-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
    <span class="q-grab" data-grab="${i}" aria-label="Reorder">≡</span>
  </div>`;
  openSheet({
    title: `${t('queue')} · ${player.queue.length}`,
    body: player.queue.length ? player.queue.map(rowHtml).join('') : `<div class="empty"><p>${t('emptyNothingQueued')}</p></div>`,
    onMount: (body) => {
      hydrateArt(body);
      let dragFrom = -1;
      let dragging = false;
      let startY = 0;
      let startX = 0;
      const rows = () => [...body.querySelectorAll('[data-qi]')];

      const onDown = (e) => {
        const grab = e.target.closest('[data-grab]');
        const row = e.target.closest('[data-qi]');
        if (!row) return;
        dragFrom = Number(row.dataset.qi);
        startY = e.clientY; startX = e.clientX;
        dragging = !!grab;
        if (dragging) { row.classList.add('is-dragging'); row.setPointerCapture?.(e.pointerId); }
      };
      const onMove = (e) => {
        const row = e.target.closest?.('[data-qi]');
        if (!dragging || dragFrom < 0 || !row) return;
        const dy = e.clientY - startY;
        row.style.transform = `translateY(${dy}px)`;
        row.style.zIndex = '3';
      };
      const onUp = async (e) => {
        const row = body.querySelector('.is-dragging');
        const from = dragFrom;
        const dx = e.clientX - startX;
        dragFrom = -1;
        if (!row) {
          // a sideways swipe on a row removes it
          const r = e.target.closest?.('[data-qi]');
          if (r && Math.abs(dx) > 80) {
            const i = Number(r.dataset.qi);
            const { removeFromQueue } = await import('./player.js');
            await removeFromQueue(i);
            closeSheet(); openQueue();
          }
          return;
        }
        dragging = false;
        row.style.transform = '';
        row.style.zIndex = '';
        row.classList.remove('is-dragging');
        const rowsArr = rows();
        const h = row.offsetHeight || 1;
        const target = Math.max(0, Math.min(rowsArr.length - 1, from + Math.round((e.clientY - startY) / h)));
        if (target !== from) {
          const { reorderQueue } = await import('./player.js');
          await reorderQueue(from, target);
          closeSheet();
          openQueue();
        }
      };
      body.addEventListener('pointerdown', onDown);
      body.addEventListener('pointermove', onMove);
      body.addEventListener('pointerup', onUp);
      body.addEventListener('click', (e) => {
        if (dragging) return;
        const grab = e.target.closest('[data-grab]');
        if (grab) return;
        const row = e.target.closest('[data-qi]');
        if (!row) return;
        const i = Number(row.dataset.qi);
        import('./player.js').then(({ playIndex }) => { playIndex(i); closeSheet(); });
      });
    },
  });
}

export function openSpeedSheet() {
  const rates = [0.75, 1, 1.25, 1.5, 1.75, 2];
  openSheet({
    title: t('sheetSpeed'),
    body: rates.map((r) => `<button class="opt ${player.rate === r ? 'is-on' : ''}" data-rate="${r}">
      <svg class="ico"><use href="#i-speed"/></svg>${r === 1 ? 'Normal (1×)' : `${r}×`}
      <svg class="ico check" style="margin-left:auto"><use href="#i-check"/></svg></button>`).join(''),
    onMount: (body) => {
      body.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-rate]');
        if (!btn) return;
        import('./player.js').then(({ setRate }) => setRate(Number(btn.dataset.rate)));
        closeSheet(); syncButtons();
      });
    },
  });
}

export function openCrossfadeSheet() {
  const opts = [0, 2, 4, 6, 8];
  openSheet({
    title: t('crossfade'),
    body: `${opts.map((sec) => `<button class="opt ${(Number(player.crossfade) || 0) === sec ? 'is-on' : ''}" data-cf="${sec}">
      <svg class="ico"><use href="#i-eq"/></svg>${sec === 0 ? t('off') : `${sec} ${t('seconds')}`}
      <svg class="ico check" style="margin-left:auto"><use href="#i-check"/></svg></button>`).join('')}
      <p class="dup-safe" style="padding:10px 14px 4px">${t('crossfadeNote')}</p>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-cf]');
        if (!btn) return;
        const sec = Number(btn.dataset.cf);
        const { setCrossfade } = await import('./player.js');
        const { setSettings } = await import('./db.js');
        setCrossfade(sec);
        await setSettings({ crossfade: sec });
        closeSheet();
        toast(sec ? tf('tCrossfadeOn', { sec }) : t('tCrossfadeOff'));
        renderSettings();
      });
    },
  });
}

export function openSleepSheet() {
  const opts = [[15, '15 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 hour']];
  openSheet({
    title: t('sheetSleep'),
    body: `${opts.map(([m, label]) => `<button class="opt" data-sleep="${m}"><svg class="ico"><use href="#i-moon"/></svg>${label}</button>`).join('')}
      <button class="opt" data-sleep="track"><svg class="ico"><use href="#i-note"/></svg>End of track</button>
      ${player.sleep ? `<button class="opt" data-sleep="off" style="color:#e0674f"><svg class="ico" style="color:inherit"><use href="#i-x"/></svg>Turn off timer</button>` : ''}`,
    onMount: (body) => {
      body.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-sleep]');
        if (!btn) return;
        const v = btn.dataset.sleep;
        import('./player.js').then(({ setSleep, stopSleep }) => {
          if (v === 'off') stopSleep(); else setSleep(v === 'track' ? 'track' : Number(v));
        });
        closeSheet(); syncButtons();
      });
    },
  });
}

export function openSortSheet() {
  const sorts = [['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['added', 'Date added'], ['duration', 'Duration']];
  getSettings().then((s) => {
    openSheet({
      title: t('sheetSort'),
      body: sorts.map(([k, label]) => `<button class="opt ${s.sort === k ? 'is-on' : ''}" data-sort="${k}">
        <svg class="ico"><use href="#i-sort"/></svg>${label}
        <svg class="ico check" style="margin-left:auto"><use href="#i-check"/></svg></button>`).join('') +
        `<button class="opt" data-sortdir="1"><svg class="ico"><use href="#i-sort"/></svg>${s.sortDir === 'asc' ? 'Descending' : 'Ascending'}</button>`,
      onMount: (body) => {
        body.addEventListener('click', async (e) => {
          const sortBtn = e.target.closest('[data-sort]');
          const dirBtn = e.target.closest('[data-sortdir]');
          if (sortBtn) { await setSettings({ sort: sortBtn.dataset.sort }); }
          else if (dirBtn) { const cur = await getSettings(); await setSettings({ sortDir: cur.sortDir === 'asc' ? 'desc' : 'asc' }); }
          else return;
          closeSheet();
          renderLibrary();
        });
      },
    });
  });
}


// Order inside a playlist, changed with arrows rather than a drag: the list is
// long, the phone is small, and an arrow lands first time. The order is saved
// as one list, the same shape the playlist already stores.
export function openReorderSheet(p) {
  const ids = p.trackIds.slice();
  const draw = () => ids.map((tid, i) => {
    const tr = lib.byId.get(tid);
    if (!tr) return '';
    return `<div class="reorder-row">
      <span class="track-meta"><span class="track-name" dir="auto">${esc(tr.title)}</span>
        <span class="track-sub">${esc(tr.artist || '')}</span></span>
      <button class="iconbtn" data-move="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">
        <svg class="ico ico-up"><use href="#i-chevron-down"/></svg></button>
      <button class="iconbtn" data-move="down" data-i="${i}" ${i === ids.length - 1 ? 'disabled' : ''} aria-label="Move down">
        <svg class="ico"><use href="#i-chevron-down"/></svg></button>
    </div>`;
  }).join('');
  openSheet({
    title: `${t('playlistReorder')} · ${p.name}`,
    body: `<div class="reorder-list">${draw()}</div>
      <div class="name-sheet"><div class="name-actions">
        <button class="btn btn-ghost" data-reorder-cancel>${t('cancel')}</button>
        <button class="btn btn-primary" data-reorder-save>${t('save')}</button></div></div>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const mv = e.target.closest('[data-move]');
        if (mv) {
          const i = Number(mv.dataset.i);
          const j = mv.dataset.move === 'up' ? i - 1 : i + 1;
          if (j < 0 || j >= ids.length) return;
          const [x] = ids.splice(i, 1);
          ids.splice(j, 0, x);
          body.querySelector('.reorder-list').innerHTML = draw();
          return;
        }
        if (e.target.closest('[data-reorder-cancel]')) { closeSheet(); return; }
        if (e.target.closest('[data-reorder-save]')) {
          const { updatePlaylist } = await import('./library.js');
          p.trackIds = ids;
          await updatePlaylist(p);
          closeSheet();
          renderPlaylist(p.id);
          toast(t('tPlaylistReordered'));
        }
      });
    },
  });
}

export function openPlaylistMenu(p) {
  openSheet({
    title: p.name,
    body: `<button class="opt" data-pm="rename"><svg class="ico"><use href="#i-settings"/></svg>Rename</button>
      <button class="opt" data-pm="reorder"><svg class="ico"><use href="#i-queue"/></svg>Reorder tracks</button>
      <button class="opt" data-pm="delete" style="color:#e0674f"><svg class="ico" style="color:inherit"><use href="#i-trash"/></svg>Delete playlist</button>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-pm]');
        if (!btn) return;
        const { updatePlaylist, deletePlaylist } = await import('./library.js');
        if (btn.dataset.pm === 'reorder') { closeSheet(); openReorderSheet(p); return; }
        if (btn.dataset.pm === 'rename') {
          const name = await askName(t('playlistRename'), p.name, t('playlistName'));
          if (name) { p.name = name.trim(); await updatePlaylist(p); renderPlaylist(p.id); }
        } else {
          const yes = await confirmSheet(t('playlistDelete'), tf('playlistDeleteAsk', { name: p.name }));
          if (!yes) return;
          const gone = { ...p, trackIds: p.trackIds.slice() };
          await deletePlaylist(p.id);
          location.hash = '#/library';
          toastAction(tf('tPlaylistDeleted', { name: gone.name }), t('undo'), async () => {
            const { db } = await import('./db.js');
            await db.put('playlists', gone);
            toast(tf('tPlaylistRestored', { name: gone.name }));
            await renderLibrary();
          });
        }
        closeSheet();
      });
    },
  });
}

export function openAlbumMenu(a) {
  openSheet({
    title: a.album,
    body: `<button class="opt" data-am="queue"><svg class="ico"><use href="#i-queue"/></svg>Play next</button>
      <button class="opt" data-am="shuffle"><svg class="ico"><use href="#i-shuffle"/></svg>Shuffle album</button>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-am]');
        if (!btn) return;
        closeSheet();
        if (btn.dataset.am === 'queue') { const { insertNext } = await import('./player.js'); await insertNext(a.tracks); toast(t('tAlbumQueued')); }
        else {
          const shuffled = a.tracks.slice().sort(() => Math.random() - 0.5);
          import('./player.js').then(({ setQueue, toggleShuffle }) => { if (!player.shuffle) toggleShuffle(); setQueue(shuffled, 0, a.album); });
        }
      });
    },
  });
}


// ---------- edit info sheet ----------
export function openEditInfo(track) {
  const inAlbum = !!track.album || !!folderName(track);
  const field = (id, label, value, ph = '') => `
    <label class="ef">
      <span>${label}</span>
      <input class="ef-in" id="${id}" value="${esc(value || '')}" placeholder="${esc(ph)}" dir="auto" autocapitalize="words" spellcheck="false">
    </label>`;
  openSheet({
    title: t('sheetEdit'),
    body: `
      <div class="edit-form">
        ${field('efTitle', 'Title', track.title, 'Track title')}
        ${field('efArtist', 'Artist', track.artist === 'Unknown artist' ? '' : track.artist, 'Artist')}
        ${field('efAlbum', 'Album', track.album, albumTitleOf(track))}
        ${field('efYear', 'Year', track.year, '')}
        <div class="ef-cover">
          <span class="ef-cover-art" id="efCover">${artBox(track, 'track-art')}</span>
          <div class="ef-cover-btns">
            <button class="opt sm" data-ef="pick"><svg class="ico"><use href="#i-upload"/></svg>Pick a cover from this phone</button>
            <button class="opt sm" data-ef="search"><svg class="ico"><use href="#i-search"/></svg>Find a cover online</button>
          </div>
        </div>
        <div id="efResults"></div>
        ${inAlbum ? `<label class="ef-check"><input type="checkbox" id="efAll" checked><span>Apply to the whole album (${esc(albumTitleOf(track))})</span></label>` : ''}
        <div class="ef-actions">
          <button class="btn-ghost" data-ef="cancel">Cancel</button>
          <button class="btn-primary" data-ef="save">Save</button>
        </div>
        <input type="file" id="efFile" accept="image/*" hidden>
      </div>`,
    onMount: (body) => {
      let pendingCover = null;
      const all = () => !!body.querySelector('#efAll')?.checked;
      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-ef]');
        if (!btn) return;
        const act = btn.dataset.ef;
        if (act === 'cancel') return closeSheet();
        if (act === 'pick') return body.querySelector('#efFile')?.click();
        if (act === 'search') {
          const q = [body.querySelector('#efArtist')?.value, body.querySelector('#efAlbum')?.value || albumTitleOf(track)].filter(Boolean).join(' ');
          const box = body.querySelector('#efResults');
          box.innerHTML = '<p class="ef-note">Searching…</p>';
          const results = await searchCovers(q);
          if (!results.length) { box.innerHTML = '<p class="ef-note">No covers found for that name. Try the artist and album together.</p>'; return; }
          box.innerHTML = `<div class="ef-grid">${results.slice(0, 9).map((r, i) => `
            <button class="ef-hit" data-cover="${i}" title="${esc(r.artist)} — ${esc(r.album)}">
              <img src="${esc(r.url)}" alt="" loading="lazy">
            </button>`).join('')}</div>`;
          box._results = results;
          return;
        }
        if (act === 'save') {
          const patch = {
            title: body.querySelector('#efTitle')?.value.trim() || track.title,
            artist: body.querySelector('#efArtist')?.value.trim() || 'Unknown artist',
            album: body.querySelector('#efAlbum')?.value.trim() || '',
            year: body.querySelector('#efYear')?.value.trim() || '',
          };
          const n = await updateTrackInfo([track.id], patch, { wholeAlbum: all() });
          if (pendingCover) await setCoverFor([track.id], pendingCover, { wholeAlbum: all() });
          closeSheet();
          toast(n === 1 ? 'Saved 1 track' : `Saved ${n} tracks`);
          if (player.current) { renderPlayerBar(); syncButtons(); }
        }
      });
      body.querySelector('#efAlbum')?.addEventListener('input', (e) => {
        const label = body.querySelector('.ef-check span');
        if (label) label.textContent = `Apply to the whole album (${e.target.value.trim() || albumTitleOf(track)})`;
      });
      body.querySelector('#efFile')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        pendingCover = file;
        const url = URL.createObjectURL(file);
        body.querySelector('#efCover').innerHTML = `<span class="track-art art-box"><img src="${url}" alt=""></span>`;
      });
      body.querySelector('#efResults')?.addEventListener('click', async (e) => {
        const hit = e.target.closest('[data-cover]');
        if (!hit) return;
        const results = body.querySelector('#efResults')._results || [];
        const item = results[Number(hit.dataset.cover)];
        if (!item) return;
        body.querySelector('#efCover').innerHTML = `<span class="track-art art-box"><img src="${esc(item.url)}" alt=""></span>`;
        pendingCover = await coverBlobFromUrl(item.url);
        if (!pendingCover) toast(t('tCoverFailed'));
      });
    },
  });
}


// ---------- naming untagged folders, one group at a time ----------
export function openCleanupSheet() {
  const groups = folders()
    .map((g) => {
      const untagged = g.tracks.filter((t) => !t.album).length;
      return { key: g.key, name: folderName(g.tracks[0]) || g.folder || 'Unknown folder', tracks: g.tracks, untagged };
    })
    .filter((g) => g.untagged > 0)
    .sort((a, b) => b.untagged - a.untagged);

  if (!groups.length) {
    openSheet({
      title: 'Nothing to name',
      body: '<p class="ef-note" style="padding:0 16px 18px">Every track already has an album name. Use Edit info on any track to change one.</p>',
    });
    return;
  }

  openSheet({
    title: 'Name untagged folders',
    body: `<p class="ef-note" style="padding:2px 16px 8px">These folders have no album name. Name one and every track inside it gets that name at once.</p>
      <div class="clean-list">
        ${groups.map((g) => `<button class="clean-row" data-clean="${esc(g.key)}">
          <span class="clean-meta">
            <b dir="auto">${esc(g.name)}</b>
            <span>${fmtCount(g.tracks.length, 'track')} · ${g.untagged} without a name</span>
          </span>
          <svg class="ico chev"><use href="#i-chevron-right"/></svg>
        </button>`).join('')}
      </div>`,
    onMount: (body) => {
      body.addEventListener('click', (e) => {
        const row = e.target.closest('[data-clean]');
        if (!row) return;
        const g = groups.find((x) => x.key === row.dataset.clean);
        if (g) openFolderNamer(g);
      });
    },
  });
}

function openFolderNamer(group) {
  const ids = group.tracks.map((t) => t.id);
  const guessArtist = group.tracks.map((t) => t.artist).find((a) => a && a !== 'Unknown artist') || '';
  openSheet({
    title: group.name,
    body: `
      <div class="edit-form">
        <label class="ef"><span>Album name</span>
          <input class="ef-in" id="fnAlbum" value="${esc(group.name)}" dir="auto" autocapitalize="words" spellcheck="false"></label>
        <label class="ef"><span>Artist</span>
          <input class="ef-in" id="fnArtist" value="${esc(guessArtist)}" placeholder="Artist" dir="auto" autocapitalize="words" spellcheck="false"></label>
        <p class="ef-note">${fmtCount(group.tracks.length, 'track')} will get this album name. Nothing is written into the files.</p>
        <div class="ef-actions">
          <button class="btn-ghost" data-fn="back">Back</button>
          <button class="btn-primary" data-fn="save">Save</button>
        </div>
      </div>`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-fn]');
        if (!btn) return;
        if (btn.dataset.fn === 'back') { openCleanupSheet(); return; }
        const album = body.querySelector('#fnAlbum')?.value.trim() || group.name;
        const artist = body.querySelector('#fnArtist')?.value.trim() || 'Unknown artist';
        const n = await updateTrackInfo(ids, { album, artist, albumArtist: artist }, { wholeAlbum: false });
        toast(n === 1 ? 'Named 1 track' : `Named ${n} tracks`);
        if (player.current) { renderPlayerBar(); syncButtons(); }
        openCleanupSheet();
      });
    },
  });
}


// ---------- equaliser ----------
const EQ_FREQS = [60, 230, 910, 3600, 14000];
// Phone speakers and ordinary headphones: presets have to be audible at normal
// listening volume, so the moves are bigger than a studio curve would be.
const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0],
  bass: [11, 7, 1, -2, -3],
  vocal: [-3, 1, 7, 5, 1],
  rock: [7, 3, -2, 4, 7],
  night: [-5, -2, 1, 4, 5],
};

export async function openEqualizerSheet() {
  const st = await getSettings();
  const eq = st.eq || { enabled: false, bands: [0, 0, 0, 0, 0], preset: 'flat' };
  const info = await native.equalizerInfo();
  const bands = (eq.bands && eq.bands.length ? eq.bands : [0, 0, 0, 0, 0]).slice(0, 5);
  const support = canNative() && info?.ok === false
    ? `<p class="ef-note">This phone did not give Venx an audio session to shape, so the sliders will move but the sound will not change.</p>`
    : '';
  openSheet({
    title: t('sheetEqualiser'),
    body: `
      <div class="eq-wrap">
        <label class="eq-toggle">
          <input type="checkbox" id="eqOn" ${eq.enabled ? 'checked' : ''}>
          <span>Turn the equaliser on</span>
        </label>
        <div class="eq-bands">
          ${bands.map((v, i) => `
            <div class="eq-band">
              <span class="eq-freq">${EQ_FREQS[i] >= 1000 ? (EQ_FREQS[i] / 1000) + 'k' : EQ_FREQS[i]}</span>
              <input type="range" class="eq-slider" data-eq="${i}" min="-12" max="12" step="1" value="${v}">
              <span class="eq-db" id="eqDb${i}">${v > 0 ? '+' : ''}${v}</span>
            </div>`).join('')}
        </div>
        <div class="eq-presets">
          ${Object.keys(EQ_PRESETS).map((k) => `<button class="eq-preset ${eq.preset === k ? 'is-on' : ''}" data-eq-preset="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}
        </div>
        ${support}
      </div>`,
    onMount: (body) => {
      const state = { enabled: eq.enabled, bands: bands.slice(), preset: eq.preset || 'flat' };
      const apply = async () => {
        await setSettings({ eq: state });
        if (canNative()) {
          const res = await native.setEqualizer(state.enabled, state.bands);
          import('./diag.js').then((d) => d.equalizer(res)).catch(() => {});
        }
      };
      const paint = () => {
        state.bands.forEach((v, i) => {
          const label = body.querySelector(`#eqDb${i}`);
          if (label) label.textContent = `${v > 0 ? '+' : ''}${v}`;
        });
        body.querySelectorAll('[data-eq-preset]').forEach((b) => b.classList.toggle('is-on', b.dataset.eqPreset === state.preset));
      };
      body.querySelector('#eqOn')?.addEventListener('change', (e) => { state.enabled = e.target.checked; apply(); });
      body.querySelectorAll('[data-eq]').forEach((slider) => {
        slider.addEventListener('input', (e) => {
          const i = Number(e.target.dataset.eq);
          state.bands[i] = Number(e.target.value);
          state.preset = 'custom';
          paint();
        });
        slider.addEventListener('change', apply);
      });
      body.querySelectorAll('[data-eq-preset]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const key = btn.dataset.eqPreset;
          state.preset = key;
          state.bands = EQ_PRESETS[key].slice();
          state.enabled = true;
          const on = body.querySelector('#eqOn');
          if (on) on.checked = true;
          body.querySelectorAll('[data-eq]').forEach((slider) => {
            const i = Number(slider.dataset.eq);
            slider.value = String(state.bands[i]);
          });
          paint();
          await apply();
        });
      });
      paint();
    },
  });
}


// ---------- multi select ----------
export function renderSelectBar() {
  let bar = document.getElementById('selectBar');
  if (!viewState.selectMode) { document.body.classList.remove('select-on'); bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'selectBar';
    bar.className = 'select-bar';
    document.body.appendChild(bar);
  }
  document.body.classList.toggle('select-on', viewState.selectMode);
  const n = viewState.selected.size;
  bar.innerHTML = `
    <span class="sel-count">${t('selectedCount')(n)}</span>
    <div class="sel-acts">
      <button class="sel-act" data-select-act="queue" ${n ? '' : 'disabled'}><svg class="ico"><use href="#i-queue"/></svg><span>${t('addToQueue')}</span></button>
      <button class="sel-act" data-select-act="playlist" ${n ? '' : 'disabled'}><svg class="ico"><use href="#i-plus"/></svg><span>${t('sheetAddPlaylist')}</span></button>
      <button class="sel-act" data-select-act="tags" ${n ? '' : 'disabled'}><svg class="ico"><use href="#i-spark"/></svg><span>${t('fillTags')}</span></button>
      <button class="sel-act" data-select-act="edit" ${n ? '' : 'disabled'}><svg class="ico"><use href="#i-settings"/></svg><span>${t('editSelected')}</span></button>
      <button class="sel-act is-danger" data-select-act="delete" ${n ? '' : 'disabled'}><svg class="ico"><use href="#i-trash"/></svg><span>${t('delete')}</span></button>
    </div>
    <div class="sel-foot">
      <button class="btn btn-ghost" data-select-act="all">${t('selectAll')}</button>
      <button class="btn btn-ghost" data-select-act="cancel">${t('cancelSelect')}</button>
    </div>`;
}

export async function openBulkEditSheet() {
  const ids = [...viewState.selected];
  if (!ids.length) return;
  const { openSheet, closeSheet } = await import('./ui.js');
  openSheet({
    title: t('editSelected'),
    body: `<div class="bulk-edit">
      <label>${t('bulkArtist')}<input id="bulkArtist" type="text" dir="auto" placeholder=""></label>
      <label>${t('bulkAlbum')}<input id="bulkAlbum" type="text" dir="auto" placeholder=""></label>
      <button class="btn btn-primary" id="bulkApply">${t('bulkApply')} (${ids.length})</button>
      <div class="bulk-cover">
        <label>${t('bulkCover')}</label>
        <div class="cat-search">
          <input id="bulkCoverQuery" type="text" dir="auto" placeholder="${t('bulkCoverSearch')}">
          <button class="btn btn-ghost" id="bulkCoverGo">${t('catalogSearch')}</button>
        </div>
        <div id="bulkCoverResults" class="cover-grid"></div>
      </div>
    </div>`,
    onMount: (host) => {
      host.querySelector('#bulkCoverGo')?.addEventListener('click', async () => {
        const q = host.querySelector('#bulkCoverQuery').value.trim();
        const box = host.querySelector('#bulkCoverResults');
        if (!q) return;
        box.innerHTML = `<p class="muted">…</p>`;
        const hits = await searchCovers(q);
        box.innerHTML = hits.slice(0, 12).map((h) => `<button class="cover-pick" data-cover-url="${esc(h.url)}"><img src="${esc(h.url)}" alt=""></button>`).join('');
      });
      host.querySelector('#bulkCoverResults')?.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-cover-url]');
        if (!btn) return;
        btn.classList.add('is-busy');
        const blob = await coverBlobFromUrl(btn.dataset.coverUrl);
        if (!blob) { btn.classList.remove('is-busy'); return; }
        const n = await setCoverFor(ids, blob);
        closeSheet();
        viewState.selected.clear();
        toast(t('bulkCoverDone')(n));
        bus.emit('library', null);
      });
      host.querySelector('#bulkApply')?.addEventListener('click', async () => {
        const artist = host.querySelector('#bulkArtist').value.trim();
        const album = host.querySelector('#bulkAlbum').value.trim();
        const patch = {};
        if (artist) patch.artist = artist;
        if (album) patch.album = album;
        if (!Object.keys(patch).length) return;
        const { updateTrackInfo } = await import('./library.js');
        const n = await updateTrackInfo(ids, patch);
        closeSheet();
        viewState.selected.clear();
        toast(t('bulkDone')(n));
        bus.emit('library', null);
      });
    },
  });
}


export async function openDuplicatesSheet() {
  const groups = duplicateGroups();
  if (!groups.length) { toast(t('dupNone')); return; }
  openSheet({
    title: t('duplicates'),
    body: `<p class="dup-safe">${esc(t('dupSafe'))}</p><div class="dup-list">${groups.slice(0, 30).map((g, i) => `
      <div class="dup-row" data-dup="${i}">
        <div class="dup-text">
          <b dir="auto">${esc(g[0].title)}</b>
          <span dir="auto">${esc(g[0].artist || '')} · ${esc(t('dupCount')(g.length))}</span>
        </div>
        <button class="btn btn-ghost" data-dup-keep="${i}">${esc(t('dupKeep'))}</button>
      </div>`).join('')}</div>`,
    onMount: (host) => {
      host.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-dup-keep]');
        if (!btn) return;
        const group = groups[Number(btn.dataset.dupKeep)];
        btn.disabled = true;
        const { removed } = await keepOneOf(group);
        toast(t('dupDone')(removed));
        closeSheet();
        await import('./main.js').then((m) => m.render?.({ keepScroll: true })).catch(() => {});
        bus.emit('library', null);
      });
    },
  });
}


export async function openAutoPlaySheet() {
  const st = await getSettings();
  const ap = st.autoPlay || { wired: false, bluetooth: false };
  const row = (k, label, sub = '') => `<button class="set-row" data-ap="${k}">
      <span class="set-row-text"><b>${esc(label)}</b>${sub ? `<span data-ap-note="${k}">${esc(sub)}</span>` : ''}</span>
      <span class="switch ${ap[k] ? 'is-on' : ''}"></span>
    </button>`;
  openSheet({
    title: t('autoPlay'),
    body: `<p class="dup-safe">${esc(t('autoPlayHint'))}</p>
      ${row('wired', t('autoPlayWired'))}
      ${row('bluetooth', t('autoPlayBluetooth'), t('autoPlayBtWhy'))}`,
    onMount: (host) => {
      host.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-ap]');
        if (!b) return;
        const k = b.dataset.ap;
        const cur = (await getSettings()).autoPlay || { wired: false, bluetooth: false };
        const next = { ...cur, [k]: !cur[k] };
        if (k === 'bluetooth' && next[k]) {
          // the prompt arrives with the switch, so the reason is obvious
          const res = await native.ensureBluetooth().catch(() => ({ granted: false }));
          const note = b.querySelector('[data-ap-note="bluetooth"]');
          if (!res?.granted && note) note.textContent = t('autoPlayBtLimited');
          if (res?.granted && note) note.textContent = t('autoPlayBtWhy');
        }
        await setSettings({ autoPlay: next });
        native.setAutoPlay(next).catch(() => {});
        b.querySelector('.switch')?.classList.toggle('is-on', next[k]);
      });
    },
  });
}


// A QR is the fastest way to get an address from a phone to a laptop; the code
// below it is for when the camera is not handy.
function drawQr(host, url) {
  if (!host || !url || typeof window.qrcode !== 'function') return;
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    host.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch { host.innerHTML = ''; }
}

export async function openWifiSheet() {
  const { native } = await import('./native.js');
  if (!canNative()) { toast(t('wifiUnavailable')); return; }
  let received = 0;
  let running = false;
  // Three states, one layout: not started, running, stopped. The address, the
  // code and the QR only exist while the server is up, so they are not shown as
  // an empty box before there is anything to put in them.
  const body = () => `<div class="wifi-body">
      <p class="wifi-lead" id="wifiState">${esc(t('wifiStopped'))}</p>
      <div class="wifi-qr" id="wifiQr" hidden></div>
      <div class="wifi-addr" id="wifiAddr" hidden>
        <div class="wifi-url" id="wifiUrl"></div>
        <div class="wifi-code" id="wifiCode" hidden></div>
      </div>
      <button class="btn btn-primary wifi-btn" id="wifiToggle">${esc(t('wifiStart'))}</button>
      <p class="wifi-note" id="wifiNoteText">${esc(t('wifiHint'))}</p>
      <p class="wifi-note" id="wifiCount"></p>
    </div>`;
  openSheet({
    title: t('wifiTitle'),
    body: body(),
    onMount: (host) => {
      const urlEl = host.querySelector('#wifiUrl');
      const codeEl = host.querySelector('#wifiCode');
      const qrEl = host.querySelector('#wifiQr');
      const stateEl = host.querySelector('#wifiState');
      const btn = host.querySelector('#wifiToggle');
      const countEl = host.querySelector('#wifiCount');
      native.onWifiUpload(async (ev) => {
        received += 1;
        countEl.textContent = t('wifiReceived')(received);
        try {
          const src = window.Capacitor?.convertFileSrc ? window.Capacitor.convertFileSrc(ev.path) : ev.path;
          const res = await fetch(src);
          const blob = await res.blob();
          const file = new File([blob], ev.name || 'upload.mp3', { type: blob.type || 'audio/mpeg' });
          const { importFiles } = await import('./library.js');
          await importFiles([file], { label: 'Wi-Fi' });
          toast(t('wifiReceived')(received), 2500);
        } catch { /* a failed import leaves the file on disk, nothing half-written */ }
      });
      btn.addEventListener('click', async () => {
        if (running) {
          await native.stopWifiTransfer();
          running = false;
          btn.textContent = t('wifiStart');
          stateEl.textContent = t('wifiStopped');
          urlEl.textContent = '';
          const addrBox = host.querySelector('#wifiAddr');
          if (addrBox) addrBox.hidden = true;
          if (codeEl) codeEl.hidden = true;
          if (qrEl) { qrEl.innerHTML = ''; qrEl.hidden = true; }
          return;
        }
        const res = await native.startWifiTransfer(8123);
        if (!res?.ok) { stateEl.textContent = res?.error || t('wifiStopped'); return; }
        running = true;
        btn.textContent = t('wifiStop');
        stateEl.textContent = t('wifiRunning');
        const addrBox = host.querySelector('#wifiAddr');
        if (addrBox) addrBox.hidden = false;
        urlEl.textContent = res.url || '';
        if (res.code && codeEl) { codeEl.hidden = false; codeEl.textContent = `${t('wifiCode')}: ${res.code}`; }
        if (qrEl) qrEl.hidden = false;
        drawQr(qrEl, res.url || '');
      });
    },
    // leaving the screen stops the server: it must never serve quietly
    onClose: () => { if (running) native.stopWifiTransfer(); },
  });
}


// A sleep timer that cannot be seen is a timer people forget they set, so the
// player bar carries a quiet countdown while one is running.
export function updateSleepChip() {
  const el = document.getElementById('pbSleep');
  if (!el) return;
  const sl = player.sleep;
  if (!sl) { el.hidden = true; return; }
  el.hidden = false;
  if (sl.mode === 'track') { el.textContent = t('sleepEndOfTrack'); return; }
  const left = Math.max(0, sl.endsAt - Date.now());
  const m = Math.floor(left / 60000);
  const sec = Math.floor((left % 60000) / 1000);
  el.textContent = `${m}:${String(sec).padStart(2, '0')}`;
}
