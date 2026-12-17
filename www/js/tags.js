// Venx — audio tag reader. Handles ID3v2 (mp3), Vorbis comments (flac/ogg),
// MP4/M4A atoms and RIFF INFO (wav). Falls back to the filename.
// No dependencies, works on ArrayBuffers, never touches the network.

const AUDIO_EXT = ['mp3', 'm4a', 'm4b', 'aac', 'flac', 'ogg', 'oga', 'opus', 'wav', 'wma', 'mp4', 'aiff', 'aif', 'alac'];

export function isAudioName(name) {
  const ext = name.split('.').pop().toLowerCase();
  return AUDIO_EXT.includes(ext);
}

export function extOf(name) {
  return name.split('.').pop().toLowerCase();
}

// ---------- small helpers ----------
function decodeText(bytes, encoding) {
  let label = 'windows-1252';
  if (encoding === 1) label = 'utf-16';
  else if (encoding === 2) label = 'utf-16be';
  else if (encoding === 3) label = 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes).replace(/\u0000+$/g, '').trim();
  } catch {
    return new TextDecoder().decode(bytes).replace(/\u0000+$/g, '').trim();
  }
}

function readU32(b, o) { return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]; }
function readU32LE(b, o) { return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24); }
function syncsafe(b, o) { return (b[o] & 0x7f) * 0x200000 + ((b[o + 1] & 0x7f) << 14) + ((b[o + 2] & 0x7f) << 7) + (b[o + 3] & 0x7f); }
function str(b, o, n) { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]); return s; }

function nullTermEnd(b, o, wide) {
  if (wide) { for (let i = o; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i; return b.length; }
  for (let i = o; i < b.length; i++) if (b[i] === 0) return i;
  return b.length;
}

// ---------- ID3v2 ----------
const ID3_MAP = {
  TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist',
  TALB: 'album', TAL: 'album', TPE2: 'albumArtist', TP2: 'albumArtist',
  TRCK: 'track', TRK: 'track', TPOS: 'disc', TPA: 'disc',
  TYER: 'year', TDRC: 'year', TYE: 'year', TCON: 'genre', TCO: 'genre',
  TCOM: 'composer', TCM: 'composer',
};

function parseID3(buf) {
  const b = new Uint8Array(buf);
  if (b.length < 10 || str(b, 0, 3) !== 'ID3') return null;
  const major = b[3];
  const flags = b[5];
  const size = syncsafe(b, 6);
  const end = Math.min(b.length, 10 + size);
  const tags = { pictures: [] };
  let o = 10;
  if (flags & 0x40) {
    // extended header
    if (major >= 4) o += syncsafe(b, o);
    else o += 4 + readU32(b, o);
  }
  const idLen = major === 2 ? 3 : 4;
  const headLen = major === 2 ? 6 : 10;
  while (o + headLen <= end) {
    const id = str(b, o, idLen);
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    let fsize;
    if (major === 2) fsize = (b[o + 3] << 16) | (b[o + 4] << 8) | b[o + 5];
    else if (major >= 4) fsize = syncsafe(b, o + 4);
    else fsize = readU32(b, o + 4);
    if (fsize <= 0) { o += headLen; continue; }
    const body = b.subarray(o + headLen, Math.min(end, o + headLen + fsize));
    if (ID3_MAP[id]) {
      const enc = body[0];
      const val = decodeText(body.subarray(1), enc);
      if (val) tags[ID3_MAP[id]] = val;
    } else if (id === 'USLT' || id === 'ULT') {
      try {
        const enc = body[0];
        let p2 = 4; // encoding + 3 byte language
        const dEnd = nullTermEnd(body, p2, enc === 1 || enc === 2);
        p2 = dEnd + (enc === 1 || enc === 2 ? 2 : 1);
        const txt = decodeText(body.subarray(p2), enc);
        if (txt) tags.lyrics = (tags.lyrics ? tags.lyrics + '\n' : '') + txt;
      } catch { /* ignore */ }
    } else if (id === 'APIC' || id === 'PIC') {
      try {
        const enc = body[0];
        let p = 1;
        let mime = 'image/jpeg';
        if (id === 'APIC') {
          const mEnd = nullTermEnd(body, p, false);
          mime = decodeText(body.subarray(p, mEnd), 0) || mime;
          p = mEnd + 1;
        } else {
          const fmt = decodeText(body.subarray(1, 4), 0).toLowerCase();
          mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
          p = 4;
        }
        const picType = body[p]; p += 1;
        const dEnd = nullTermEnd(body, p, enc === 1 || enc === 2);
        p = dEnd + (enc === 1 || enc === 2 ? 2 : 1);
        const data = body.subarray(p);
        if (data.length > 200) tags.pictures.push({ type: picType, mime, data: new Uint8Array(data) });
      } catch { /* ignore broken art */ }
    }
    o += headLen + fsize;
  }
  return tags;
}

// ---------- Vorbis comments (flac, ogg) ----------
const VC_MAP = {
  TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', ALBUMARTIST: 'albumArtist',
  TRACKNUMBER: 'track', DISCNUMBER: 'disc', DATE: 'year', YEAR: 'year', GENRE: 'genre',
  COMPOSER: 'composer',
};

function parseVorbisComment(b, o) {
  const tags = {};
  try {
    const vendorLen = readU32LE(b, o); o += 4 + vendorLen;
    const count = readU32LE(b, o); o += 4;
    for (let i = 0; i < count && i < 200; i++) {
      const len = readU32LE(b, o); o += 4;
      const kv = new TextDecoder('utf-8').decode(b.subarray(o, o + len)); o += len;
      const eq = kv.indexOf('=');
      if (eq < 0) continue;
      const k = kv.slice(0, eq).toUpperCase();
      const v = kv.slice(eq + 1).trim();
      if (VC_MAP[k] && v && !tags[VC_MAP[k]]) tags[VC_MAP[k]] = v;
    }
  } catch { /* truncated */ }
  return tags;
}

function parseFLAC(buf) {
  const b = new Uint8Array(buf);
  if (str(b, 0, 4) !== 'fLaC') return null;
  const tags = { pictures: [] };
  let o = 4;
  while (o + 4 <= b.length) {
    const last = b[o] & 0x80;
    const type = b[o] & 0x7f;
    const len = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    const start = o + 4;
    if (type === 4) Object.assign(tags, parseVorbisComment(b, start), { pictures: tags.pictures });
    else if (type === 6) {
      try {
        let p = start;
        p += 4; // picture type
        const mimeLen = readU32(b, p); p += 4;
        const mime = str(b, p, mimeLen); p += mimeLen;
        const descLen = readU32(b, p); p += 4 + descLen;
        p += 16; // w,h,depth,colors
        const dataLen = readU32(b, p); p += 4;
        if (dataLen > 200 && p + dataLen <= b.length) {
          tags.pictures.push({ type: 3, mime: mime || 'image/jpeg', data: b.subarray(p, p + dataLen) });
        }
      } catch { /* ignore */ }
    }
    o = start + len;
    if (last) break;
  }
  return tags;
}

function parseOGG(buf) {
  const b = new Uint8Array(buf);
  const head = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.length, 200000)));
  let at = head.indexOf('OpusTags');
  let skip = 8;
  if (at < 0) { at = head.indexOf('\x03vorbis'); skip = 7; }
  if (at < 0) return null;
  const tags = parseVorbisComment(b, at + skip);
  return Object.keys(tags).length ? tags : null;
}

// ---------- MP4 / M4A ----------
function atomChildren(b, start, end) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = readU32(b, o);
    const type = str(b, o + 4, 4);
    let header = 8;
    if (size === 1) { size = Number((BigInt(readU32(b, o + 8)) << 32n) + BigInt(readU32(b, o + 12))); header = 16; }
    if (size === 0) size = end - o;
    if (size < header || o + size > end) break;
    out.push({ type, start: o + header, end: o + size });
    o += size;
  }
  return out;
}

const MP4_MAP = { '©nam': 'title', '©ART': 'artist', '©alb': 'album', aART: 'albumArtist', '©gen': 'genre', '©day': 'year', '©wrt': 'composer', trkn: 'track', disk: 'disc' };

function parseMP4(buf) {
  const b = new Uint8Array(buf);
  if (str(b, 4, 4) !== 'ftyp' && str(b, 0, 4) !== 'ftyp') return null;
  const tags = { pictures: [] };
  const walk = (start, end, depth) => {
    if (depth > 6) return;
    for (const a of atomChildren(b, start, end)) {
      if (a.type === 'moov' || a.type === 'udta' || a.type === 'trak' || a.type === 'mdia') walk(a.start, a.end, depth + 1);
      else if (a.type === 'meta') walk(a.start + 4, a.end, depth + 1);
      else if (a.type === 'ilst') {
        for (const item of atomChildren(b, a.start, a.end)) {
          const key = item.type;
          const dataAtoms = atomChildren(b, item.start, item.end).filter((x) => x.type === 'data');
          if (!dataAtoms.length) continue;
          const d = dataAtoms[0];
          const payload = d.start + 8;
          if (key === 'covr') {
            if (d.end - payload > 200) {
              const mime = b[payload] === 0x89 ? 'image/png' : 'image/jpeg';
              tags.pictures.push({ type: 3, mime, data: b.subarray(payload, d.end) });
            }
          } else if (MP4_MAP[key]) {
            let val;
            if (key === 'trkn' || key === 'disk') val = String((b[payload + 2] << 8) | b[payload + 3]);
            else val = new TextDecoder('utf-8').decode(b.subarray(payload, d.end)).trim();
            if (val && !tags[MP4_MAP[key]]) tags[MP4_MAP[key]] = val;
          }
        }
      }
    }
  };
  walk(0, b.length, 0);
  return Object.keys(tags).length > 1 ? tags : null;
}

// ---------- WAV ----------
function parseWAV(buf) {
  const b = new Uint8Array(buf);
  if (str(b, 0, 4) !== 'RIFF') return null;
  const tags = {};
  let o = 12;
  while (o + 8 <= b.length) {
    const id = str(b, o, 4);
    const size = readU32LE(b, o + 4);
    if (id === 'LIST') {
      let p = o + 12;
      while (p + 8 <= o + 8 + size) {
        const sub = str(b, p, 4);
        const ssize = readU32LE(b, p + 4);
        const val = new TextDecoder('utf-8').decode(b.subarray(p + 8, p + 8 + ssize)).replace(/\0+$/, '').trim();
        if (sub === 'INAM') tags.title = val;
        if (sub === 'IART') tags.artist = val;
        if (sub === 'IPRD') tags.album = val;
        if (sub === 'IGNR') tags.genre = val;
        p += 8 + ssize + (ssize % 2);
      }
    }
    o += 8 + size + (size % 2);
  }
  return Object.keys(tags).length ? tags : null;
}

// ---------- filename fallback ----------
export function fromFilename(name) {
  let base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  base = base.replace(/^\s*\d{1,3}\s*[-.)]\s*/, '');
  let artist = '';
  let title = base;
  const parts = base.split(/\s+-\s+/);
  if (parts.length >= 2) { artist = parts[0].trim(); title = parts.slice(1).join(' - ').trim(); }
  return { title: title || base, artist };
}

// ---------- public ----------
export function parseTags(headBuf, tailBuf, filename) {
  const readers = [parseID3, parseFLAC, parseOGG, parseMP4, parseWAV];
  for (const buf of [headBuf, tailBuf]) {
    if (!buf || buf.byteLength < 16) continue;
    for (const fn of readers) {
      let out = null;
      try { out = fn(buf); } catch { out = null; }
      if (out && (out.title || out.artist || out.album)) return normalize(out, filename);
    }
  }
  const fb = fromFilename(filename);
  return normalize({ title: fb.title, artist: fb.artist, pictures: [] }, filename);
}

function normalize(t, filename) {
  const clean = (v) => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim() : '');
  const trackNum = clean(t.track).split('/')[0];
  const discNum = clean(t.disc).split('/')[0];
  let year = clean(t.year).slice(0, 4);
  if (!/^\d{4}$/.test(year)) year = '';
  const fb = fromFilename(filename);
  return {
    title: clean(t.title) || fb.title,
    artist: clean(t.artist) || fb.artist || 'Unknown artist',
    album: clean(t.album) || '',
    albumArtist: clean(t.albumArtist) || '',
    genre: clean(t.genre) || '',
    composer: clean(t.composer) || '',
    track: parseInt(trackNum, 10) || 0,
    disc: parseInt(discNum, 10) || 0,
    year,
    pictures: t.pictures || [],
  };
}

// Cover art from a decoded picture, shrunk to a square-ish thumbnail so a
// 3000px scan does not cost 4MB of IndexedDB per track.
export async function shrinkArt(picture, max = 640) {
  const blob = new Blob([picture.data], { type: picture.mime || 'image/jpeg' });
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
    return out || blob;
  } catch {
    return blob;
  }
}


// Pull an unsynchronised lyric frame (USLT) out of an ID3v2 tag.
export function parseUslt(buf) {
  const tags = parseID3(buf);
  return tags?.lyrics || null;
}
