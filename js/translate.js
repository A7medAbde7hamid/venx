// Translation for the lyrics screen. No key, no payment: the Google endpoint is
// asked first, MyMemory is the fallback. Results are cached per track, so a song
// is translated once and read offline afterwards.
const GOOGLE = 'https://translate.googleapis.com/translate_a/single';
const MEMORY = 'https://api.mymemory.translated.net/get';

function clean(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

// MyMemory refuses "auto", so the source is guessed from the letters. Two cases
// cover his library: Arabic script and everything else, which is read as English.
function sourceOf(text) {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  return 'en';
}

async function viaGoogle(line, to) {
  const url = `${GOOGLE}?client=gtx&sl=auto&tl=${to}&dt=t&q=${encodeURIComponent(clean(line))}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`google ${res.status}`);
  const data = await res.json();
  const segs = Array.isArray(data?.[0]) ? data[0] : [];
  const text = segs.map((s) => (Array.isArray(s) ? s[0] : '')).join('').trim();
  if (!text) throw new Error('empty');
  return text;
}

async function viaMemory(line, to) {
  const url = `${MEMORY}?q=${encodeURIComponent(clean(line))}&langpair=${sourceOf(line)}|${to}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`memory ${res.status}`);
  const data = await res.json();
  const txt = data?.responseData?.translatedText;
  if (!txt || /INVALID SOURCE LANGUAGE/i.test(txt)) throw new Error('refused');
  return String(txt);
}

// Translate a list of lines, keeping one result per line so the two lists stay
// lined up. A line that fails keeps no translation rather than shifting the rest.
export async function translateLines(lines, to = 'ar', { concurrency = 4, onProgress = null } = {}) {
  const out = new Array(lines.length).fill(null);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < lines.length) {
      const i = next++;
      const line = lines[i];
      if (!clean(line)) { done += 1; onProgress?.(done, lines.length); continue; }
      try {
        out[i] = await viaGoogle(line, to);
      } catch {
        try { out[i] = await viaMemory(line, to); } catch { out[i] = null; }
      }
      done += 1;
      onProgress?.(done, lines.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, lines.length || 1) }, worker));
  return out;
}
