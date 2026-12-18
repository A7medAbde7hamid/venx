// Venx — boot, routing and event wiring.
import { openDB, getSettings, setSettings, db } from './db.js';
import { lib, loadLibrary, importDirectory, importFiles, importNativeLibrary, backfillArt, resolveUrl, toggleFavourite, recordPlay, requestAccess, permissionState, stats, listPlaylists, createPlaylist, clearLibrary, forgetSource } from './library.js';
import { player, initPlayer, setQueue, playIndex, toggle, next, prev, seekFraction, seekTo, setVolume, toggleMute, setRate, setSleep, stopSleep, toggleShuffle, cycleRepeat, restoreQueue } from './player.js';
import { $, $$, bus, toast, toastAction, openSheet, closeSheet, isSheetOpen, colorsFromUrl, applyAccent, applyTint, artUrl, ensureArt, hydrateArt, fmtTime, escapeHtml as esc, haptic } from './ui.js';
import * as V from './views.js';
import { refreshLyrics, onTime as lyricsTick, openLyricsSheet } from './lyrics-ui.js';
import { openLyricsPage, closeLyricsPage, lyricsPageOpen, lyricsTick as pageTick } from './lyrics-page.js';
import { seekUI } from './seek.js';
import { native } from './native.js';
import { t, tf, initLang, setLang, applyStatic, lang } from './i18n.js';

const state = { route: { name: 'library' }, lastAccent: null, accentToken: 0 };

// ---------- theme ----------
async function applyTheme() {
  const s = await getSettings();
  let theme = s.theme || 'ink';
  if (theme === 'system') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'porcelain' : 'ink';
  if (theme === 'dark') theme = 'ink';
  if (theme === 'light') theme = 'porcelain';
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle('light', theme === 'porcelain');
  root.style.removeProperty('--a1');
  root.style.removeProperty('--a2');
  if (s.accentFromArt) {
    root.dataset.accent = 'art';
    accentForTrack(player.current);
  } else {
    root.dataset.accent = !s.accent || s.accent === 'auto' ? '' : s.accent;
    applyAccent(null, { dark: theme !== 'porcelain' });
  }
  root.dataset.motion = s.npMotion === false ? 'off' : 'on';
  const np = document.getElementById('np');
  if (np) {
    np.dataset.layout = s.layout || 'cover';
    np.dataset.art = (s.seek || 'ring') === 'ring' ? 'circle' : 'square';
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'porcelain' ? '#f2eee5' : theme === 'amoled' ? '#000000' : theme === 'tide' ? '#06121a' : theme === 'dune' ? '#15100b' : '#08080b');
}

matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', async () => {
  const s = await getSettings();
  if (s.theme === 'system') applyTheme();
});

// ---------- accent from artwork ----------
async function accentForTrack(track) {
  const s = await getSettings();
  const token = ++state.accentToken;
  const dark = document.documentElement.dataset.theme !== 'light';
  if (!track?.artId) {
    applyTint(null, { dark });
    if (s.accentFromArt) applyAccent(null, { dark });
    return;
  }
  const url = await ensureArt(track.artId);
  if (!url) { applyTint(null, { dark }); return; }
  const colors = await colorsFromUrl(url);
  if (token !== state.accentToken) return; // a newer track won
  // Low-chroma guard: a grey cover must not turn the whole UI to sludge.
  let usable = colors;
  if (colors) {
    const [r, g, b] = colors.primary;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const chroma = (max - min) / 255;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (chroma < 0.12 || lum < 0.1) usable = null;
  }
  applyTint(usable, { dark });
  if (s.accentFromArt) applyAccent(usable, { dark });
}

// ---------- routing ----------
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name = 'library', ...rest] = raw.split('/');
  return { name: name || 'library', param: rest.map(decodeURIComponent).join('/') };
}

// Where back goes from a screen that is not the home. A screen that is not
// listed falls back to the library, so a new screen is never a dead end.
// Which tab owns a route, and where that tab's home is.
function tabIn(route, tab) {
  const libraryFamily = ['library', 'folder', 'artist', 'album', 'genre', 'playlist', 'stats'];
  if (tab === 'library') return libraryFamily.includes(route.name);
  return route.name === tab;
}

function tabRoot(tab) { return `#/${tab}`; }

// Where each tab was last left. Tabs keep their own place; only a second tap on
// the active tab resets it.
const tabMemory = {};
function rememberTab(route) {
  const tabs = ['library', 'search', 'favourites', 'settings'];
  const owner = tabs.find((tb) => tabIn(route, tb));
  if (owner) tabMemory[owner] = `#/${route.name}${route.param ? `/${encodeURIComponent(route.param)}` : ''}`;
}
function lastInTab(tab) {
  const h = tabMemory[tab];
  if (!h) return null;
  const r = parseHashOf(h);
  return tabIn(r, tab) ? h : null;
}
function parseHashOf(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '');
  const [name = 'library', ...rest] = raw.split('/');
  return { name: name || 'library', param: rest.map(decodeURIComponent).join('/') };
}

function atTabRoot(route, tab) {
  if (tab !== 'library') return route.name === tab;
  return route.name === 'library' && !route.param;
}

function routeParent(route) {
  const tabs = ['folders', 'artists', 'albums', 'genres', 'songs'];
  if (route.name === 'library') {
    // a library tab is one step below the library itself
    return route.param && tabs.includes(route.param) ? '#/library' : null;
  }
  if (route.name === 'recent' || route.name === 'favourites' || route.name === 'stats') return '#/library';
  switch (route.name) {
    case 'folder': return '#/library/folders';
    case 'artist': return '#/library/artists';
    case 'album': return '#/library/albums';
    case 'genre': return '#/library/genres';
    case 'playlist': return '#/library/playlists';
    case 'catalog': return '#/search';
    default: return '#/library';
  }
}

const TOPBAR = {
  library: { kicker: 'Your library', title: 'Library', actions: ['select', 'import'] },
  recent: { kicker: 'History', title: 'Recently played', actions: ['import'] },
  favourites: { kicker: 'Your picks', title: 'Favourites', actions: ['import'] },
  search: { kicker: 'Find', title: 'Search', actions: [] },
  settings: { kicker: 'Venx', title: 'Settings', actions: [] },
  catalog: { kicker: 'Venx', title: '', actions: [] },
  album: { kicker: 'Album', title: '', actions: [] },
  genre: { kicker: 'Genre', title: '', actions: [] },
  artist: { kicker: 'Artist', title: '', actions: [] },
  folder: { kicker: 'Folder', title: '', actions: [] },
  playlist: { kicker: 'Playlist', title: '', actions: [] },
};

const ACTION_ICONS = { sort: 'i-sort', import: 'i-folder-plus', select: 'i-check' };

async function render(opts = {}) {
  const keepY = opts.keepScroll ? window.scrollY : 0;
  const route = parseHash();
  rememberTab(route);
  // a preview belongs to the catalog screen and nowhere else
  if (route.name !== 'catalog') import('./catalog.js').then((c) => c.stopPreview()).catch(() => {});
  state.route = route;
  const cfg = TOPBAR[route.name] || TOPBAR.library;
  $('#viewKicker').textContent = cfg.kicker;
  $('#backBtn').hidden = ['library', 'recent', 'favourites', 'search', 'settings'].includes(route.name);

  // topbar actions
  $('#topbarActions').innerHTML = cfg.actions.map((a) =>
    `<button class="iconbtn" data-act="${a === 'sort' ? 'sort-sheet' : a === 'select' ? 'toggle-select' : 'import-menu'}" aria-label="${a}"><svg class="ico"><use href="#${ACTION_ICONS[a]}"/></svg></button>`).join('');

  // sidebar / tabs active state
  $$('.navitem,.tab').forEach((b) => b.classList.toggle('is-on', b.dataset.nav === route.name));

  // The title is set before the screen draws, so a screen that fails cannot
  // leave the previous screen's title above its own content.
  $('#viewTitle').textContent = TOPBAR[route.name]?.title || 'Venx';
  switch (route.name) {
    case 'library': await V.renderLibrary(); $('#viewTitle').textContent = t('library'); break;
    case 'recent': V.renderRecent(); $('#viewTitle').textContent = t('recent'); break;
    case 'stats': V.renderStats(); $('#viewTitle').textContent = t('listening'); break;
    case 'favourites': V.renderFavourites(); $('#viewTitle').textContent = t('favourites'); break;
    case 'search': V.renderSearch(); $('#viewTitle').textContent = t('search'); break;
    case 'settings': await V.renderSettings(); $('#viewTitle').textContent = t('settings'); break;
    case 'catalog': V.renderCatalog(); $('#viewTitle').textContent = t('catalogTitle'); break;
    case 'album': V.renderAlbum(route.param); $('#viewTitle').textContent = V.albumTitleFor(route.param) || 'Album'; break;
    case 'artist': V.renderArtist(route.param); $('#viewTitle').textContent = V.artistNameFor(route.param) || 'Artist'; break;
    case 'folder': V.renderFolder(route.param); $('#viewTitle').textContent = 'Folder'; break;
    case 'genre': V.renderGenre(route.param); $('#viewTitle').textContent = 'Genre'; break;
    case 'playlist': await V.renderPlaylist(route.param); $('#viewTitle').textContent = 'Playlist'; break;
    default: location.hash = '#/library';
  }
  // A re-render caused by playing a track must not move the list under the
  // person's thumb: put the scroll back where it was and redraw the window.
  if (keepY > 0) {
    window.scrollTo({ top: keepY });
    V.viewState.vlist?.draw(true);
  } else {
    window.scrollTo({ top: 0 });
  }
  hydrateArt($('#view'));
  try { V.wireRailPeek($('#view')); } catch { /* a peeking card is cosmetic */ }
  await renderSidebarPlaylists();
}

async function renderSidebarPlaylists() {
  const host = $('#sidePlaylists');
  if (!host) return;
  const pls = await listPlaylists();
  host.innerHTML = pls.slice(0, 14).map((p) => `<button class="navitem" data-playlist="${esc(p.id)}">
    <svg class="ico"><use href="#i-queue"/></svg><span>${esc(p.name)}</span></button>`).join('');
}

// ---------- now playing ----------
// Tapping the lock screen card or the widget asks for the player itself, from a
// cold start or from a running app.
window.__venxOpenPlayer = async () => {
  try {
    if (!player.current) {
      const { restoreQueue } = await import('./player.js');
      const { lib } = await import('./library.js');
      await restoreQueue(lib.byId);
    }
  } catch { /* nothing to restore */ }
  if (player.current) openNP();
};

function openNP() {
  if (!player.current) return;
  const np = $('#np');
  if (np.getAttribute('aria-hidden') === 'false') return;
  np.setAttribute('aria-hidden', 'false');
  document.body.classList.add('no-scroll');
  // the screen can be opened long after the track event fired (from the card,
  // for instance), so it paints what is playing now rather than waiting.
  if (player.current) import('./views.js').then((m) => m.updateNowPlaying(player.current)).catch(() => {});
  const from = $('#pbArt').getBoundingClientRect();
  const to = $('#npArt').getBoundingClientRect();
  if (from.width && to.width) {
    const dx = (from.left + from.width / 2) - (to.left + to.width / 2);
    const dy = (from.top + from.height / 2) - (to.top + to.height / 2);
    const scale = from.width / to.width;
    $('#npArt').animate(
      [{ transform: `translate(${dx}px,${dy}px) scale(${scale})`, borderRadius: '9px', opacity: 0.9 },
       { transform: 'none', borderRadius: '18px', opacity: 1 }],
      { duration: 520, easing: 'cubic-bezier(.16,1,.3,1)' },
    );
  }
}
function closeNP() {
  const np = $('#np');
  if (np.getAttribute('aria-hidden') === 'true') return;
  np.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('no-scroll');
}

// ---------- import ----------
async function pickFolder() {
  if (native.available()) {
    toast(t('tScanning'));
    await importNativeLibrary();
    await render();
    return;
  }
  if (window.showDirectoryPicker) {
    try {
      const handle = await window.showDirectoryPicker({ mode: 'read', id: 'venx-music' });
      toast(t('tReadingFolder'), 4000);
      const n = await importDirectory(handle);
      await render();
      if (!n) toast(t('tNoAudioFolder'));
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.warn(err);
    }
  }
  $('#filePicker').click();
}

async function pickFiles() {
  if (window.showOpenFilePicker) {
    try {
      const handles = await window.showOpenFilePicker({ multiple: true, types: [{ description: 'Audio', accept: { 'audio/*': ['.mp3', '.m4a', '.flac', '.ogg', '.opus', '.wav', '.aac'] } }] });
      const files = await Promise.all(handles.map((h) => h.getFile()));
      await importFiles(files, { label: 'Picked files' });
      await render();
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  $('#filePicker').click();
}

function importMenu() {
  openSheet({
    title: 'Add music',
    body: `
      <button class="opt" data-im="folder"><svg class="ico"><use href="#i-folder-plus"/></svg>Choose a folder<span style="margin-left:auto;color:var(--muted);font-size:11.5px">Stays connected</span></button>
      <button class="opt" data-im="files"><svg class="ico"><use href="#i-upload"/></svg>Pick individual files</button>
      <button class="opt" data-im="playlist"><svg class="ico"><use href="#i-queue"/></svg>Import a playlist file</button>
      ${native.available() ? `<button class="opt" data-im="native"><svg class="ico"><use href="#i-phone"/></svg>Scan this device</button>` : ''}`,
    onMount: (body) => {
      body.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-im]');
        if (!b) return;
        closeSheet();
        const kind = b.dataset.im;
        if (kind === 'folder') pickFolder();
        if (kind === 'files') pickFiles();
        if (kind === 'native') { await importNativeLibrary(); await render(); backfillArt(); }
        if (kind === 'playlist') importPlaylistFile();
      });
    },
  });
}

function importPlaylistFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.m3u,.m3u8,.pls,.xspf,text/plain';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    const { importPlaylistText } = await import('./playlists-import.js');
    const report = await importPlaylistText(text, file.name);
    showImportReport(report);
  };
  input.click();
}

function showImportReport(r) {
  openSheet({
    title: `Playlist: ${r.matched} of ${r.total} matched`,
    body: `<div style="padding:4px 14px 10px;color:var(--muted);font-size:13px;line-height:1.6">
        ${r.exact} exact · ${r.fuzzy} fuzzy · ${r.unmatched} not in your library</div>
      ${r.items.slice(0, 80).map((it) => `<div class="opt" style="cursor:default">
        <svg class="ico" style="color:${it.track ? 'var(--accent)' : 'var(--muted)'}"><use href="#${it.track ? 'i-check' : 'i-x'}"/></svg>
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.label)}</span>
        <span style="font-size:11px;color:var(--muted)">${it.track ? it.how : 'missing'}</span></div>`).join('')}
      ${r.playlistId ? `<div style="padding:14px"><button class="btn btn-primary" style="width:100%" data-sheet-close>Saved as “${esc(r.name)}”</button></div>` : ''}`,
  });
  if (r.playlistId) renderSidebarPlaylists();
}

// ---------- events ----------
function wire() {
  // Press and hold a track to start selecting. A phone has no modifier key, so
  // this is the only natural way to begin a selection from the list.
  let lpTimer = null;
  let lastLongPressAt = 0;
  let lpRowId = '';
  document.addEventListener('pointerdown', (e) => {
    const row = e.target.closest('[data-track-id]');
    if (!row || V.viewState.selectMode) return;
    lpTimer = setTimeout(() => {
      lpTimer = null;
      lastLongPressAt = Date.now();
      lpRowId = row.dataset.trackId;
      V.viewState.selectMode = true;
      V.viewState.selected.clear();
      V.viewState.selected.add(row.dataset.trackId);
      V.renderSelectBar();
      try { navigator.vibrate?.(12); } catch { /* no vibration motor */ }
      render({ keepScroll: true });
    }, 450);
  }, { passive: true });
  const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
  document.addEventListener('pointerup', cancelLp, { passive: true });
  document.addEventListener('pointercancel', cancelLp, { passive: true });
  document.addEventListener('scroll', cancelLp, { passive: true, capture: true });

  document.addEventListener('click', async (e) => {
    const navBtn = e.target.closest('[data-nav]');
    if (navBtn) {
      const tab = navBtn.dataset.nav;
      const route = parseHash();
      // Tapping the tab you are already in returns to that tab's home; tapping
      // another tab switches without resetting where you were in it.
      if (tabIn(route, tab)) {
        // second tap on the tab you are in: back to that tab's home
        if (!atTabRoot(route, tab)) { location.hash = tabRoot(tab); return; }
        return;
      }
      // switching tabs puts you back where you left that tab
      location.hash = lastInTab(tab) || tabRoot(tab);
      return;
    }
    const plBtn = e.target.closest('[data-playlist]');
    if (plBtn) { location.hash = `#/playlist/${encodeURIComponent(plBtn.dataset.playlist)}`; return; }
    if (e.target.closest('#backBtn')) { history.length > 1 ? history.back() : (location.hash = '#/library'); return; }
    if (e.target.closest('[data-sheet-close]')) { closeSheet(); return; }
    if (e.target.closest('#sheetHost .sheet-scrim')) { closeSheet(); return; }

    const seg = e.target.closest('[data-seg]');
    if (seg) { await setSettings({ view: seg.dataset.seg }); V.renderLibrary(); return; }

    // In select mode a whole album, artist or folder is one tap: the point of
    // selecting across containers is that the container itself is selectable.
    const pickGroup = async (el, kind) => {
      const ids = el.dataset.groupIds ? el.dataset.groupIds.split(',') : [];
      if (!ids.length) return false;
      const sel = V.viewState.selected;
      const allIn = ids.every((id) => sel.has(id));
      for (const id of ids) { if (allIn) sel.delete(id); else sel.add(id); }
      V.renderSelectBar();
      await render({ keepScroll: true });
      return true;
    };

    const album = e.target.closest('[data-album-key]');
    if (album) {
      if (V.viewState.selectMode && await pickGroup(album, 'album')) return;
      location.hash = `#/album/${encodeURIComponent(album.dataset.albumKey)}`; return;
    }
    const artist = e.target.closest('[data-artist-key]');
    if (artist) {
      if (V.viewState.selectMode && await pickGroup(artist, 'artist')) return;
      location.hash = `#/artist/${encodeURIComponent(artist.dataset.artistKey)}`; return;
    }
    const folder = e.target.closest('[data-folder-key]');
    if (folder) {
      if (V.viewState.selectMode && await pickGroup(folder, 'folder')) return;
      location.hash = `#/folder/${encodeURIComponent(folder.dataset.folderKey)}`; return;
    }
    const genre = e.target.closest('[data-genre-key]');
    if (genre) { location.hash = `#/genre/${encodeURIComponent(genre.dataset.genreKey)}`; return; }
    // Settings is long enough to need a way in: the chips jump to a section.
    const goto = e.target.closest('[data-goto]');
    if (goto) {
      const el = document.getElementById(goto.dataset.goto);
      if (el) {
        const y = el.getBoundingClientRect().top + window.scrollY - 56;
        window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      }
      return;
    }

    const themeTile = e.target.closest('[data-theme-set]');
    if (themeTile) { await setSettings({ theme: themeTile.dataset.themeSet }); await applyTheme(); V.renderSettings(); return; }

    const filterEl = e.target.closest('[data-filter]');
    if (filterEl) {
      await setSettings({ filter: filterEl.dataset.filter });
      await render();
      return;
    }

    const mixEl = e.target.closest('[data-mix]');
    if (mixEl) {
      const { mixes } = await import('./library.js');
      const mix = mixes().find((m) => m.id === mixEl.dataset.mix);
      if (mix?.tracks.length) {
        await setQueue(mix.tracks, 0, mix.title);
        recordPlay(mix.tracks[0]);
        haptic();
      }
      return;
    }

    const plEl = e.target.closest('[data-playlist-id]');
    if (plEl) { location.hash = `#/playlist/${plEl.dataset.playlistId}`; return; }

    const trackEl = e.target.closest('[data-track-id]');
    // the click that ends the long press belongs to the press, not a tap
    if (trackEl && lpRowId === trackEl.dataset.trackId && Date.now() - lastLongPressAt < 400) { lpRowId = ''; return; }
    if (trackEl && V.viewState.selectMode) {
      const id = trackEl.dataset.trackId;
      const sel = V.viewState.selected;
      if (sel.has(id)) sel.delete(id); else sel.add(id);
      V.renderSelectBar();
      const row = trackEl;
      row.querySelector('.pick')?.classList.toggle('is-on', sel.has(id));
      return;
    }
    if (trackEl) {
      // a control inside the row is that control's click, not a tap on the song
      const innerAct = e.target.closest('[data-act]');
      if (innerAct) { await handleAction(innerAct.dataset.act, innerAct); return; }
      const id = trackEl.dataset.trackId;
      const track = lib.byId.get(id);
      if (!track) return;
      const list = V.viewState.list.length ? V.viewState.list : lib.tracks;
      const ctx = V.viewState.context;
      const idx = list.findIndex((t) => t.id === id);
      await setQueue(list, idx < 0 ? 0 : idx, ctx);
      recordPlay(track);
      haptic();
      return;
    }

    const act = e.target.closest('[data-act]');
    if (act) { await handleAction(act.dataset.act, act); return; }

    const selAct = e.target.closest('[data-select-act]');
    if (selAct) {
      const what = selAct.dataset.selectAct;
      if (what === 'cancel') { V.viewState.selectMode = false; V.viewState.selected.clear(); V.renderSelectBar(); await render({ keepScroll: true }); }
      else if (what === 'all') { V.viewState.selected = new Set(V.viewState.list.map((x) => x.id)); V.renderSelectBar(); await render({ keepScroll: true }); }
      else if (what === 'edit') { V.openBulkEditSheet(); }
      else if (what === 'queue') {
        const ids = new Set(V.viewState.selected);
        const tracks = V.viewState.list.filter((x) => ids.has(x.id));
        const { addToQueue } = await import('./player.js');
        const n = await addToQueue(tracks);
        toast(tf('tAddedToQueue', { n }));
        V.viewState.selectMode = false; V.viewState.selected.clear(); V.renderSelectBar();
        await render({ keepScroll: true });
      } else if (what === 'playlist') {
        V.openAddToPlaylist([...V.viewState.selected]);
      } else if (what === 'tags') {
        V.openFillTagsSheet([...V.viewState.selected]);
      } else if (what === 'delete') {
        const ids = [...V.viewState.selected];
        const yes = await V.confirmSheet(t('tRemoveTracks'), tf('tRemoveTracksAsk', { n: ids.length }));
        if (yes) {
          const { removeTracks, restoreTracks } = await import('./library.js');
          const removed = await removeTracks(ids);
          V.viewState.selectMode = false; V.viewState.selected.clear(); V.renderSelectBar();
          await render();
          toastAction(tf('tRemovedCount', { n: removed.length }), t('undo'), async () => {
            const n = await restoreTracks(removed);
            await render();
            toast(tf('tRestoredCount', { n }));
          });
        }
      }
      return;
    }

    // catalog search and preview
    const catPlay = e.target.closest('[data-cat-play]');
    if (catPlay) {
      const { playPreview, stopPreview, previewing } = await import('./catalog.js');
      const id = catPlay.dataset.catPlay;
      const item = (V.viewState.catalogResults || []).find((r) => r.id === id);
      if (previewing() === id) { stopPreview(); } else if (item) { await playPreview(item); }
      V.runCatalogSearch($('#catInput')?.value || '');
      return;
    }
    if (e.target.closest('#catGo')) { V.runCatalogSearch($('#catInput')?.value || ''); return; }
    const arcDl = e.target.closest('[data-arc-dl]');
    if (arcDl) {
      arcDl.textContent = '…';
      const { archiveFileUrl } = await import('./catalog.js');
      const url = await archiveFileUrl(arcDl.dataset.arcDl);
      if (!url) { toast(t('archiveNone'), 4000); arcDl.textContent = t('archiveDownload'); return; }
      const { addFromUrl } = await import('./library.js');
      const res = await addFromUrl(url);
      arcDl.textContent = t('archiveDownload');
      if (res.ok) { toast(t('tLinkDone')(res.added)); await loadLibrary(); await render(); }
      else toast(t('tLinkFail')(res.error || 'error'), 5000);
      return;
    }
    if (e.target.closest('#linkGo')) {
      const input = $('#linkInput');
      const url = input?.value || '';
      const lib2 = await import('./library.js');
      // A Drive link is a different animal: it redirects and it can be private.
      if (lib2.driveFileId(url)) {
        toast(t('driveFetching'), 4000);
        const res = await lib2.addFromDriveLink(url);
        if (res.ok) { toast(t('tLinkDone')(res.added)); await loadLibrary(); await render(); }
        else if (res.reason === 'not-shared') toast(t('driveNotShared'), 7000);
        else toast(t('tLinkFail')(res.reason || 'error'), 6000);
        return;
      }
      toast(t('linkAdd') + '…', 2500);
      const res = await lib2.addFromUrl(url);
      if (res.ok) { toast(t('tLinkDone')(res.added)); await loadLibrary(); await render(); }
      else toast(res.error === 'not audio' ? t('tLinkBad') : t('tLinkFail')(res.error || 'error'), 5000);
      return;
    }
    const catTry = e.target.closest('[data-cat-try]');
    if (catTry) {
      const input = document.getElementById('searchInput');
      if (input) { input.value = catTry.dataset.catTry; input.dispatchEvent(new Event('input', { bubbles: true })); }
      return;
    }
    if (e.target.closest('[data-act="open-catalog"]')) { location.hash = '#/catalog'; return; }

    // seek targets that are not inside the player
    if (e.target.closest('#pbMain')) openNP();
  });

  // keyboard
  document.addEventListener('keydown', async (e) => {
    if (e.target.matches('input,textarea')) return;
    if (e.code === 'Space') { e.preventDefault(); toggle(); }
    else if (e.code === 'ArrowRight' && e.shiftKey) { next(); }
    else if (e.code === 'ArrowLeft' && e.shiftKey) { prev(); }
    else if (e.code === 'Escape') { if (isSheetOpen()) closeSheet(); else closeNP(); }
    else if (e.code === 'KeyF' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); location.hash = '#/search'; }
    else if (e.code === 'Slash' && !e.metaKey) { e.preventDefault(); location.hash = '#/search'; setTimeout(() => $('#searchInput')?.focus(), 120); }
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('#npLyrics [data-lyr="open"]')) openLyricsSheet();
  });
  $('#npClose').addEventListener('click', closeNP);
  $('#pbMain').addEventListener('click', openNP);
  $('#npMore').addEventListener('click', () => V.openNpMoreSheet());
  $('#lyrClose').addEventListener('click', closeLyricsPage);
  $('#lyrFind').addEventListener('click', () => { closeLyricsPage(); openLyricsSheet(); });
  $('#npArt').addEventListener('click', () => openLyricsPage());
  $('#pbQueue').addEventListener('click', V.openQueue);
  $('#npQueue').addEventListener('click', V.openQueue);
  $('#npLyricsBtn').addEventListener('click', () => openLyricsPage());
  $('#npPlay').addEventListener('click', toggle);
  $('#pbPlay').addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  $('#npNext').addEventListener('click', () => next());
  $('#pbNext').addEventListener('click', (e) => { e.stopPropagation(); next(); });
  $('#npPrev').addEventListener('click', () => prev());
  $('#pbPrev').addEventListener('click', (e) => { e.stopPropagation(); prev(); });
  $('#npShuffle').addEventListener('click', toggleShuffle);
  $('#pbShuffle').addEventListener('click', toggleShuffle);
  $('#npRepeat').addEventListener('click', cycleRepeat);
  $('#pbRepeat').addEventListener('click', cycleRepeat);
  $('#npLike')?.addEventListener('click', async () => { if (player.current) { await toggleFavourite(player.current.id); V.syncButtons(); V.renderPlayerBar(); } });
  $('#pbLike').addEventListener('click', async () => { if (player.current) { await toggleFavourite(player.current.id); V.syncButtons(); V.renderPlayerBar(); } });

  // seek bars
  const wireSeek = (el, factor = 1) => {
    if (!el) return;
    const start = () => { el.dataset.dragging = '1'; };
    const end = () => { seekFraction(Number(el.value) / 1000); delete el.dataset.dragging; };
    el.addEventListener('pointerdown', start);
    el.addEventListener('input', () => {
      el.style.setProperty('--p', `${Number(el.value) / 10}%`);
      const d = player.current?.duration || 0;
      if (d) $('#npCur').textContent = fmtTime((Number(el.value) / 1000) * d);
    });
    el.addEventListener('change', end);
    el.addEventListener('pointerup', end);
    void factor;
  };
  wireSeek($('#npSeek'));
  wireSeek($('#pbSeek'));

  // volume
  const volHandler = (el) => {
    if (!el) return;
    el.addEventListener('input', () => {
      const v = Number(el.value) / 100;
      setVolume(v, { persist: true });
      el.style.setProperty('--p', `${el.value}%`);
    });
  };
  volHandler($('#pbVol'));

  $('#filePicker').addEventListener('change', async (e) => {
    if (!e.target.files?.length) return;
    toast(t('tReadingFiles'), 4000);
    await importFiles(e.target.files, { label: 'Picked files' });
    await render();
    e.target.value = '';
  });

  // drag and drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragDepth++; $('#dropHint').classList.add('is-on');
  });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropHint').classList.remove('is-on'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; $('#dropHint').classList.remove('is-on');
    const items = Array.from(e.dataTransfer.items || []);
    const files = Array.from(e.dataTransfer.files || []);
    if (items.length && items[0].webkitGetAsEntry) {
      const entries = items.map((i) => i.webkitGetAsEntry()).filter(Boolean);
      const dirs = entries.filter((en) => en.isDirectory);
      if (dirs.length) {
        // walk the dropped tree
        const out = [];
        const walk = (entry, prefix) => new Promise((res) => {
          if (entry.isFile) entry.file((f) => { out.push({ file: f, relPath: prefix + f.name }); res(); });
          else {
            const reader = entry.createReader();
            const readBatch = () => reader.readEntries(async (batch) => {
              if (!batch.length) return res();
              for (const b of batch) await walk(b, `${prefix}${entry.name}/`);
              readBatch();
            });
            readBatch();
          }
        });
        for (const d of dirs) await walk(d, '');
        const audio = out.filter((o) => /\.(mp3|m4a|flac|ogg|opus|wav|aac|wma)$/i.test(o.file.name));
        if (audio.length) {
          const { importFiles: imp } = await import('./library.js');
          await imp(audio.map((a) => a.file), { label: dirs[0].name || 'Dropped folder' });
          await render();
        }
        return;
      }
    }
    if (files.length) { await importFiles(files, { label: 'Dropped files' }); await render(); }
  });

  // scroll state for the frosted topbar
  window.addEventListener('scroll', () => {
    document.body.dataset.scrolled = String(window.scrollY > 12);
  }, { passive: true });

  window.addEventListener('hashchange', render);
}

async function handleAction(act, el) {
  switch (act) {
    case 'import-folder': pickFolder(); break;
    case 'import-files': pickFiles(); break;
    case 'cleanup': V.openCleanupSheet(); break;
    case 'eq-sheet': V.openEqualizerSheet(); break;
    case 'import-menu': importMenu(); break;
    case 'sort-sheet': V.openSortSheet(); break;
    case 'play-list': {
      const list = V.viewState.list;
      if (list.length) { await setQueue(list, 0, V.viewState.context); recordPlay(list[0]); }
      break;
    }
    case 'shuffle-list': {
      const list = V.viewState.list.slice().sort(() => Math.random() - 0.5);
      if (list.length) { if (!player.shuffle) toggleShuffle(); await setQueue(list, 0, V.viewState.context); recordPlay(list[0]); }
      break;
    }
    case 'track-menu': {
      const id = el.dataset.id;
      const t = lib.byId.get(id);
      if (t) V.openTrackMenu(t);
      break;
    }
    case 'toggle-accent': {
      const s = await getSettings();
      await setSettings({ accentFromArt: !s.accentFromArt });
      await applyTheme();
      if (!s.accentFromArt) accentForTrack(player.current);
      V.renderSettings();
      break;
    }
    case 'toggle-select': {
      V.viewState.selectMode = !V.viewState.selectMode;
      V.viewState.selected.clear();
      await render({ keepScroll: true });
      V.renderSelectBar();
      break;
    }
    case 'set-lang': {
      await setLang(el.dataset.lang);


      applyStatic();
      await render();
      break;
    }
    case 'merge-artist': {
      const el = document.querySelector('[data-act="merge-artist"]');
      await V.openMergeArtistSheet(el?.dataset.name || '');
      break;
    }
    case 'wifi-transfer': { await V.openWifiSheet(); break; }
    case 'autoplay': { await V.openAutoPlaySheet(); break; }
    case 'duplicates': { await V.openDuplicatesSheet(); break; }
    case 'backup': {
      const { exportLibrary } = await import('./library.js');
      const data = await exportLibrary();
      const text = JSON.stringify(data, null, 2);
      const name = `venx-backup-${new Date().toISOString().slice(0, 10)}.json`;
      // On the phone the file goes through the share sheet: the WebView download
      // path fails silently, and a backup he believes in but does not have is
      // worse than no backup at all.
      const shared = native.available()
        ? await native.shareFile({ name, data: text, mime: 'application/json', title: t('backup') })
        : { ok: false };
      if (!shared.ok) {
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      toast(t('backupDone'), 3500);
      break;
    }
    case 'restore': {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        let data = null;
        try { data = JSON.parse(await file.text()); } catch { toast(t('restoreBad'), 4000); return; }
        const { restoreLibrary } = await import('./library.js');
        const willTouch = (data?.tracks || []).length;
        const { openSheet, closeSheet } = await import('./ui.js');
        const ok = await new Promise((resolve) => {
          openSheet({
            title: t('restore'),
            body: `<div class="bulk-edit"><p style="font-size:13.5px;line-height:1.6">${esc(t('restoreConfirm')(willTouch, 0))}</p>
              <button class="btn btn-primary" id="restoreYes">${esc(t('restore'))}</button></div>`,
            onMount: (host) => {
              host.querySelector('#restoreYes')?.addEventListener('click', () => { closeSheet(); resolve(true); });
            },
            onClose: () => resolve(false),
          });
        });
        if (!ok) return;
        const res = await restoreLibrary(data);
        if (!res.ok) { toast(t('restoreBad'), 4000); return; }
        toast(t('restoreDone')(res.applied), 4500);
        await render();
      });
      input.click();
      break;
    }
    case 'toggle-normalise': {
      const s = await getSettings();
      await setSettings({ normalise: s.normalise === false });
      await render();
      break;
    }
    case 'analyse-audio': {
      if (!native.available()) { toast(t('analyseUnavailable')); break; }
      const job = await import('./loudjob.js');
      if (job.isRunning()) { job.pauseJob(); toast(t('analysePaused')); await render(); break; }
      const pending = lib.tracks.filter((x) => typeof x.loudDb !== 'number').length;
      if (!pending) { toast(t('analyseNone')); break; }
      toast(t('analyseStart')(pending), 4000);
      job.startJob().then(async (r) => {
        const st = r.state || {};
        toast(t('analyseFinished')(st.done || 0, st.failed || 0), 6000);
        await render();
      }).catch(() => {});
      break;
    }
    case 'fill-tags': { await V.openFillTagsSheet(); break; }
    case 'undo-tags': {
      const { undoTags } = await import('./library.js');
      const n = await undoTags();
      toast(t('undoTagsDone')(n), 4000);
      await render();
      break;
    }
    case 'refresh-library': {
      toast(t('refreshLib'), 2000);
      const { refreshLibrary } = await import('./library.js');
      const res = await refreshLibrary();
      await render();
      toast(res.added ? t('refreshAdded')(res.added) : t('refreshAdded')(0), 4000);
      if (res.missing?.length) toast(t('refreshMissing')(res.missing.length), 5000);
      import('./diag.js').then((d) => d.log('refresh', res)).catch(() => {});
      break;
    }
    case 'fetch-covers': {
      const job = await import('./coverjob.js');
      if (job.coverJobRunning()) { job.pauseCoverJob(); toast(t('coverJobPaused')); await render(); break; }
      const missing = lib.tracks.filter((x) => !x.artId).length;
      if (!missing) { toast(t('coverJobNone')); break; }
      job.startCoverJob().then(async (r) => {
        const st = r.state || {};
        toast(t('coverJobDone')(st.found || 0, st.failed || 0), 6000);
        await render();
      }).catch(() => {});
      break;
    }
    case 'clear-covers': {
      const { clearLookupCovers } = await import('./library.js');
      const n = await clearLookupCovers();
      await render();
      toast(t('tCoversCleared')(n));
      break;
    }
    case 'toggle-calls': {
      const s = await getSettings();
      await setSettings({ hideCalls: s.hideCalls === false });
      await render();
      break;
    }
    case 'toggle-motion': {
      const s = await getSettings();
      await setSettings({ npMotion: s.npMotion === false });
      await applyTheme();
      V.renderSettings();
      break;
    }
    case 'seek-chooser': seekUI.openChooser(); break;
    case 'speed-sheet': V.openSpeedSheet(); break;
    case 'crossfade-sheet': { await V.openCrossfadeSheet(); break; }
    case 'sleep-sheet': V.openSleepSheet(); break;
    case 'forget-source': {
      const id = el.dataset.id;
      openSheet({
        title: 'Remove this source?',
        body: `<div style="padding:2px 16px 14px;color:var(--muted);font-size:13px;line-height:1.6">Venx forgets the index for this source. Your files are not touched.</div>
          <button class="opt" data-confirm="1" style="color:#e0674f"><svg class="ico" style="color:inherit"><use href="#i-trash"/></svg>Remove</button>`,
        onMount: (body) => body.addEventListener('click', async (e) => {
          if (!e.target.closest('[data-confirm]')) return;
          await forgetSource(id); closeSheet(); await render(); toast(t('tSourceRemoved'));
        }),
      });
      break;
    }
    case 'clear-library': {
      openSheet({
        title: 'Clear the library?',
        body: `<div style="padding:2px 16px 14px;color:var(--muted);font-size:13px;line-height:1.6">This forgets every indexed track, playlist and cached lyric. Your audio files stay exactly where they are.</div>
          <button class="opt" data-confirm="1" style="color:#e0674f"><svg class="ico" style="color:inherit"><use href="#i-trash"/></svg>Clear everything</button>`,
        onMount: (body) => body.addEventListener('click', async (e) => {
          if (!e.target.closest('[data-confirm]')) return;
          await clearLibrary(); closeSheet(); await render(); toast(t('tLibraryCleared'));
        }),
      });
      break;
    }
    case 'queue-list': {
      const list = V.viewState.list || [];
      if (!list.length) break;
      const { addToQueue } = await import('./player.js');
      const n = await addToQueue(list);
      toastAction(tf('tAddedToQueue', { n }), t('sheetAddPlaylist'), () => V.openAddToPlaylist(list.map((x) => x.id)));
      break;
    }
    case 'queue-add': {
      const id = el.dataset.id;
      const { lib } = await import('./library.js');
      const track = lib.byId.get(id);
      if (!track) break;
      const { addToQueue } = await import('./player.js');
      await addToQueue([track]);
      toastAction(t('tAddedOneToQueue'), t('sheetAddPlaylist'), () => V.openAddToPlaylist([id]));
      break;
    }
    case 'new-smart': { await V.openSmartSheet(); break; }
    case 'lookup-info': { await V.openLookupSheet(); break; }
    case 'new-playlist': {
      const name = await V.askName(t('newPlaylist'), '', t('playlistName'));
      if (name) {
        const p = await createPlaylist(name);
        renderSidebarPlaylists();
        toast(t('tPlaylistCreated'));
        location.hash = `#/playlist/${p.id}`;
      }
      break;
    }
    case 'album-menu': {
      const key = state.route.param;
      const { albums } = await import('./library.js');
      const a = albums().find((x) => x.key === key);
      if (a) V.openAlbumMenu(a);
      break;
    }
    case 'playlist-menu': {
      const pls = await listPlaylists();
      const p = pls.find((x) => x.id === el.dataset.id);
      if (p) V.openPlaylistMenu(p);
      break;
    }
    case 'import-native': {
      const n = await importNativeLibrary();
      await render();
      if (!n) toast(t('tNothingImported'), 3200);
      break;
    }
    case 'crash-log': {
      const log = await native.crashLog();
      openSheet({
        title: 'Last crash',
        body: log
          ? `<pre class="diag">${esc(log)}</pre>
             <div style="padding:0 14px 14px"><button class="btn btn-ghost" data-clear-crash style="width:100%;height:44px">Clear</button></div>`
          : `<div class="empty"><p>No crash recorded since the last install.</p></div>`,
        onMount: (host) => host.addEventListener('click', async (e) => {
          if (!e.target.closest('[data-clear-crash]')) return;
          await native.clearCrashLog();
          closeSheet();
          toast(t('tCrashCleared'));
        }),
      });
      break;
    }
    case 'diagnostics': {
      const d = await native.diagnostics();
      const { diagLines } = await import('./diag-lines.js');
      const diag = await import('./diag.js');
      const sum = diag.summary();
      const withCover = lib.tracks.filter((t) => t.artId).length;
      const health = {
        tracks: lib.tracks.length,
        albums: new Set(lib.tracks.map((t) => t.albumKey)).size,
        withCover,
        withoutCover: lib.tracks.length - withCover,
        sources: lib.sources.map((x) => `${x.kind}:${x.name}`),
      };
      // Every line below comes from the same translation table as the rest of
      // the app. These were written inline once and stayed Arabic in an English
      // app, so they now live in diag-lines.js and go through t().
      const lines = await diagLines(d, sum);
      openSheet({
        title: t('deviceCheck'),
        body: `<div class="diag-lines">
            ${lines.map((l) => `<p>${esc(l)}</p>`).join('')}
          </div>
          <pre class="diag">${esc(JSON.stringify({ ...d, library: health, checks: sum, lastPlaybackError: player.lastError || null }, null, 2))}</pre>
          <div style="padding:0 16px 14px;color:var(--muted);font-size:12px;line-height:1.5">
          ${esc(t('diagHelp'))}</div>`,
      });
      break;
    }
    default: break;
  }
}

// ---------- the app checks itself ----------
// Runs on launch and on every return to the foreground, and writes what the
// phone reports about playback. Nobody has to open a screen for this to be true.
async function runSelfCheck(reason) {
  if (!native.available()) return;
  try {
    const d = await native.diagnostics();
    const { position } = await import('./player.js');
    const diag = await import('./diag.js');
    diag.selfCheck(reason, {
      session: d.session || (d.available ? 'unknown' : 'unavailable'),
      notification: d.notificationPosted,
      musicActive: d.musicActive,
      serviceError: d.serviceError || null,
      playing: !!player.playing,
      pos: Math.round((position() || 0) * 10) / 10,
    });
  } catch { /* a failed self-check must never break the app */ }
}

// ---------- player wiring ----------
function wirePlayer() {
  bus.on('track', async (t) => {
    V.updateNowPlaying(t);
    import('./player.js').then((m) => m.applyEqualizer());
    seekUI.mount();
    refreshLyrics(t);
    accentForTrack(t);
    document.title = t ? `${t.title} · Venx` : 'Venx';
    if (t) recordPlay(t);
    // refresh the visible list so the playing row shows its equaliser
    if (V.viewState.vlist) V.viewState.vlist.draw(true);
  });
  bus.on('state', () => { V.syncButtons(); V.renderPlayerBar(); if (V.viewState.vlist) V.viewState.vlist.draw(true); });
  bus.on('time', ({ t, d }) => { V.updateTimes(t, d); lyricsTick(t); pageTick(t); });
  bus.on('volume', (v) => {
    ['#pbVol'].forEach((sel) => {
      const el = $(sel);
      if (el && document.activeElement !== el) { el.value = String(Math.round(v * 100)); el.style.setProperty('--p', `${v * 100}%`); }
    });
    const icon = $('#pbVolBtn use');
    if (icon) icon.setAttribute('href', v === 0 ? '#i-volume-off' : '#i-volume');
  });
  bus.on('rate', () => V.syncButtons());
  // a preview never competes with the library, and never survives the screen
  bus.on('player', () => { import('./catalog.js').then((c) => c.stopPreview()).catch(() => {}); });
  bus.on('coverjob', () => { try { const el = document.getElementById('coverProgress'); if (el) el.textContent = V.coverLineFor(); } catch { /* settings not open */ } });
  bus.on('sleep', () => { V.syncButtons(); try { V.updateSleepChip(); } catch { /* no bar yet */ } });
  // Playing a track updates the recency lists, which changes the height of
  // everything above the track list. Keep the row the person tapped exactly
  // where it was on screen, whatever moved above it.
  bus.on('library', (libArg, meta) => {
    if (meta?.reason === 'play') return;
    if (!['library', 'favourites', 'recent'].includes(state.route.name)) return;
    const rows = [...document.querySelectorAll('.track')];
    const anchor = rows.find((r) => r.getBoundingClientRect().top > 80);
    const anchorId = anchor?.dataset.trackId;
    const wantTop = anchor ? anchor.getBoundingClientRect().top : 0;
    const pin = () => {
      if (!anchorId) return;
      const again = [...document.querySelectorAll('.track')].find((r) => r.dataset.trackId === anchorId);
      if (!again) return;
      const delta = again.getBoundingClientRect().top - wantTop;
      if (Math.abs(delta) > 1) window.scrollBy(0, delta);
    };
    render({ keepScroll: true }).then(() => {
      pin();
      V.viewState.vlist?.draw(true);
      requestAnimationFrame(() => { pin(); V.viewState.vlist?.draw(true); });
    });
  });
  bus.on('import', (p) => {
    if (p.phase === 'read') toast(`Reading ${p.done} of ${p.total}`, 1200);
    if (p.phase === 'scan' && p.found > 200) toast(`Found ${p.found} files…`, 1500);
  });
  bus.on('permission', (s) => { if (s === 'granted') toast(t('tReconnected')); });
  bus.on('track', (tr) => {
    import('./library.js').then((m) => m.setMixContext?.(tr?.id || null)).catch(() => {});
  });
}

// ---------- demo ----------
async function loadDemo() {
  try {
    const res = await fetch('./demo/demo.json', { cache: 'no-cache' });
    const data = await res.json();
    const files = [];
    for (const item of data.tracks) {
      const r = await fetch(`./demo/${item.file}`);
      const blob = await r.blob();
      files.push(new File([blob], item.file.split('/').pop(), { type: 'audio/mpeg' }));
    }
    await importFiles(files, { label: 'Demo library' });
    // Seed two lyric records so the lyrics surfaces are visible in the demo.
    const { put } = await import('./lyrics.js');
    const seeded = lib.tracks.slice().sort((a, b) => a.title.localeCompare(b.title));
    if (seeded[0]) {
      const lrc = `[00:00.00]Night bus, empty seats
[00:04.00]The city breathing slow
[00:09.50]Every window is a screen
[00:14.00]And everybody knows
[00:19.00]We ride until the morning
[00:24.00]Until the streets go quiet
[00:29.00]Hold the last light with me
[00:34.00]Hold it for a while`;
      await put({ id: seeded[0].id, state: 'synced', source: 'demo', lines: lrc.split('\n').map((l) => {
        const m = l.match(/^\[(\d+):(\d+)\.(\d+)\](.*)$/);
        return { t: Number(m[1]) * 60 + Number(m[2]) + Number('0.' + m[3]), text: m[4].trim() };
      }), offset: 0, fetchedAt: Date.now() });
    }
    if (seeded[3]) {
      const arabic = ['مدينة بتنادي', 'وأنا ماشي في الضلمة', 'أضواء بتلمع', 'على وشوش ناس غريبة', 'والصوت بيعلى', 'والليل بيسيب حكاية'];
      await put({ id: seeded[3].id, state: 'plain', source: 'demo', plain: arabic.join(String.fromCharCode(10)), offset: 0, fetchedAt: Date.now() });
    }  } catch (err) {
    console.warn('demo load failed', err);
    toast(t('tDemoMissing'));
  }
}

// ---------- boot ----------
async function boot() {
  try {
    const { resumeIfUnfinished } = await import('./loudjob.js');
    resumeIfUnfinished().catch(() => {});
    const { resumeCoverJob } = await import('./coverjob.js');
    resumeCoverJob().catch(() => {});
  } catch { /* a background job must never block startup */ }
  document.documentElement.classList.toggle('native', native.available());
  // A connected device is a hint, not a command: play only if he chose this kind.
  try {
    await native.watchAudioDevices();
    // the service is what resumes when headphones connect while the app is
    // closed, so it needs the same choice the screen shows
    getSettings().then((st) => native.setAutoPlay(st.autoPlay || {})).catch(() => {});
    native.onAudioDevice(async (ev) => {
      if (!ev?.added) return;
      const st = await getSettings();
      const want = st.autoPlay?.[ev.kind];
      if (!want) return;
      const { player, play } = await import('./player.js');
      if (player.playing) return;
      if (!player.current && !(player.queue || []).length) return;   // nothing to resume
      play();
    });
  } catch { /* a missing device event is not a reason to fail startup */ }
  await openDB();
  await initLang();
  // an error that kills a screen must leave a trace the app can show, because a
  // silent failure is indistinguishable from "the button does nothing"
  window.addEventListener('error', (e) => {
    import('./diag.js').then((d) => d.log('error', { message: String(e.message || '').slice(0, 200), where: String(e.filename || '').slice(-40) })).catch(() => {});
  });
  window.addEventListener('unhandledrejection', (e) => {
    const m = e.reason && (e.reason.message || e.reason);
    import('./diag.js').then((d) => d.log('error', { message: String(m || '').slice(0, 200), where: 'promise' })).catch(() => {});
  });
  // One back handler, claimed in order: an open sheet, the lyrics screen, the
  // player, then the route's parent. Returning false lets the platform close the
  // app, which only happens at the true root.
  window.__venxBack = () => {
    try {
      if (typeof isSheetOpen === 'function' && isSheetOpen()) { closeSheet(); return true; }
      if (typeof lyricsPageOpen === 'function' && lyricsPageOpen()) { closeLyricsPage(); return true; }
      const np = document.getElementById('np');
      if (np && np.getAttribute('aria-hidden') !== 'true') { closeNP(); return true; }
      const route = parseHash();
      const parent = routeParent(route);
      if (parent) { location.hash = parent; return true; }
      if (window.history.length > 1 && !/^#\/library/.test(location.hash || '')) { window.history.back(); return true; }
      return false;
    } catch { return false; }
  };

  applyStatic();
  await applyTheme();
  {
    const t0 = performance.now();
    await loadLibrary();
    // the number a "does it feel slow" question needs, measured on the phone
    import('./diag.js').then((d) => d.log('library-load', {
      ms: Math.round(performance.now() - t0), tracks: lib.tracks.length,
    })).catch(() => {});
  }
  // came up from the lock screen card or the widget: show the player, whatever
  // tab was open last time.
  native.takeOpenRequest?.().then((open) => {
    if (open === 'player') setTimeout(() => window.__venxOpenPlayer?.(), 250);
  }).catch(() => {});
  initPlayer({ resolve: (t) => resolveUrl(t) });
  try { const { resumeSleepAfterBackground } = await import('./player.js'); await resumeSleepAfterBackground(); } catch { /* no stored timer */ }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      import('./player.js').then((m) => m.resumeSleepAfterBackground?.()).catch(() => {});
    }
  });
  wire();
  wirePlayer();
  V.renderPlayerBar();
  const qp = new URLSearchParams(location.search);
  if (qp.get('seek')) { await setSettings({ seek: qp.get('seek') }); }
  if (qp.get('theme')) { await setSettings({ theme: qp.get('theme') }); await applyTheme(); }
  if (qp.get('layout')) { await setSettings({ layout: qp.get('layout') }); await applyTheme(); }
  await applyTheme();
  await seekUI.mount();

  const params = new URLSearchParams(location.search);
  if (params.get('demo') === '1' && !lib.tracks.length) await loadDemo();
  if (params.get('screen') === 'nowplaying') {
    // used for screenshots and deep links
    setTimeout(() => openNP(), 300);
  }

  await render();
  await restoreQueue(lib.byId);
  V.renderPlayerBar();
  // Fill in covers that were missing at import time, without blocking the UI.
  if (native.available()) setTimeout(() => { backfillArt(); }, 1200);

  // Re-ask for folder access on the first gesture: a stored handle needs one
  // user activation to come back to life after a reload.
  document.addEventListener('visibilitychange', () => {
    import('./diag.js').then((d) => {
      d.playback(document.hidden ? 'hidden' : 'visible', { pos: player._pos || 0, playing: player.playing, native: native.available() });
    }).catch(() => {});
  });

  const perm = await permissionState();
  if (perm === 'prompt') {
    const once = async () => {
      const ok = await requestAccess();
      if (ok) await render();
    };
    document.addEventListener('pointerdown', once, { once: true });
  }

  // A file handed over from WhatsApp, Telegram or a file manager: import it
  // rather than playing it once, so it is in the library next time.
  const takeIncoming = async () => {
    try {
      const inc = await native.takeIncomingFile();
      if (!inc?.uri) return;
      toast(t('incomingImporting'), 3000);
      const path = await native.stageFile(inc.uri);
      if (!path) { toast(t('incomingFailed'), 4000); return; }
      const src = window.Capacitor?.convertFileSrc ? window.Capacitor.convertFileSrc(path) : path;
      const blob = await (await fetch(src)).blob();
      const name = inc.name && /\.[a-z0-9]{2,4}$/i.test(inc.name) ? inc.name : 'shared-audio.mp3';
      const file = new File([blob], name, { type: blob.type || 'audio/mpeg' });
      const n = await importFiles([file], { label: 'Shared' });
      if (n) { toast(t('tLinkDone')(n)); await loadLibrary(); await render(); }
      else toast(t('incomingFailed'), 4000);
    } catch { /* nothing shared, or it could not be read */ }
  };
  takeIncoming();



  // after the library and any first-run import have settled, record what this
  // install holds so the next launch can prove an upgrade kept it
  setTimeout(() => { import('./diag.js').then((d) => d.checkUpgrade()).catch(() => {}); }, 2500);
  setTimeout(() => runSelfCheck('launch'), 3500);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) runSelfCheck('resume');
  });

  // a bundled app update must never be served from an old shell cache
  const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  if (!isNative && 'serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('sw', e));
  }

  // every script error goes into the same crash file the Device check reads
  const recordCrash = (kind, detail) => {
    const text = `${kind}: ${detail}`;
    import('./diag.js').then((d) => d.log('crash', { text })).catch(() => {});
    native.appendCrash(text);
  };
  window.addEventListener('error', (e) => {
    const where = e.filename ? ` at ${e.filename}:${e.lineno}:${e.colno}` : '';
    const stack = e.error?.stack ? `\n${String(e.error.stack).slice(0, 1200)}` : '';
    recordCrash('error', `${e.message}${where}${stack}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    recordCrash('promise', r?.stack ? String(r.stack).slice(0, 1500) : String(r));
  });

  window.__venx = { lib, player, V, setQueue, render };
}

boot();
