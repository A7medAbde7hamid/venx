// Venx — one rule for language: the app speaks Arabic to Ahmed, and every word
// that is not a track, artist, folder or format name comes from here. English
// stays available as a switch for anyone who prefers it.
import { getSettings, setSettings } from './db.js';

const STR = {
  ar: {
    library: 'المكتبة',
    recent: 'اتسمعت قريب',
    favourites: 'المفضلة',
    search: 'بحث',
    settings: 'الإعدادات',
    tracks: 'الأغاني',
    songs: 'الأغاني',
    albums: 'الألبومات',
    artists: 'الفنّانين',
    genres: 'الأنواع',
    folders: 'المجلدات',
    appearance: 'الشكل',
    playback: 'التشغيل',
    libraryGroup: 'المكتبة',
    about: 'عن التطبيق',
    language: 'اللغة',
    languageHint: 'لغة التطبيق كلها',
    theme: 'الثيم',
    seekControl: 'شريط التقديم',
    seekHint: 'سبع أشكال، كلها تتسحب',
    layout: 'شكل شاشة التشغيل',
    motion: 'حركة أثناء التشغيل',
    motionHint: 'الغلاف بيتحرك ببطء شديد وهو شغال، وبيقف أول ما توقف.',
    accent: 'اللون',
    accentArt: 'اللون من الغلاف',
    accentArtHint: 'اللون بيتبع غلاف اللي شغال. والخلفية دايمًا بتتبعه.',
    deviceCheck: 'فحص الجهاز',
    deviceHint: 'اللي أندرويد شايفه: الصلاحية، صفوف الميديا، خدمة التشغيل',
    lastCrash: 'آخر كراش',
    lastCrashHint: 'التقرير من آخر مرة التطبيق قفل لوحده',
    clearLibrary: 'امسح المكتبة',
    clearLibraryHint: 'بينسى الفهرس. ملفاتك متتمسحش.',
    nothingPlaying: 'مفيش حاجة شغالة',
    playingFrom: 'بيتشغل من',
    recentlyPlayed: 'اتسمعت قريب',
    madeForYou: 'معمولة لك',
    seeAll: 'شوف الكل',
    all: 'الكل',
    noAlbum: 'من غير ألبوم',
    noCover: 'من غير غلاف',
    stats: (n, a, d) => `${n} أغنية · ${a} ألبوم · ${d}`,
    mixRepeat: 'بتتكرر', mixRepeatSub: 'أكتر حاجة بتسمعها',
    mixRecent: 'اتضافت قريب', mixRecentSub: 'أحدث الملفات هنا',
    mixShuffle: 'شفل النهاردة', mixShuffleSub: 'اختيار جديد كل يوم',
    mixForgotten: 'من زمان ما سمعتهاش', mixForgottenSub: 'أكتر من تلات أسابيع',
    addedTracks: (n) => `اتضاف ${n} أغنية`,
    themeInk: 'حبري', themeAmoled: 'أسود', themePorcelain: 'ورقي', themeDune: 'صحراوي', themeTide: 'مد', themeAuto: 'تلقائي',
    layoutLabel: 'شكل شاشة التشغيل', layoutCover: 'غلاف', layoutConsole: 'كونسول',
    seekRing: 'حلقة', seekArc: 'قوس', seekWave: 'موجة', seekSegments: 'بلوكات', seekPlayring: 'حلقة التشغيل', seekSide: 'شريط جانبي', seekBar: 'شريط',
  },
  en: {
    library: 'Library',
    recent: 'Recently played',
    favourites: 'Favourites',
    search: 'Search',
    settings: 'Settings',
    tracks: 'Tracks',
    songs: 'Tracks',
    albums: 'Albums',
    artists: 'Artists',
    genres: 'Genres',
    folders: 'Folders',
    appearance: 'Appearance',
    playback: 'Playback',
    libraryGroup: 'Library',
    about: 'About',
    language: 'Language',
    languageHint: 'The language of the whole app',
    theme: 'Theme',
    seekControl: 'Seek control',
    seekHint: 'Seven shapes, all draggable',
    layout: 'Now playing layout',
    motion: 'Motion while playing',
    motionHint: 'The cover drifts very slowly while a track plays. It stops the moment you pause.',
    accent: 'Accent',
    accentArt: 'Colour from artwork',
    accentArtHint: "The accent follows the cover of what's playing. The background always does.",
    deviceCheck: 'Device check',
    deviceHint: 'What the Android side sees: permission, media rows, player service',
    lastCrash: 'Last crash',
    lastCrashHint: 'The stack trace from the last time the app closed on its own',
    clearLibrary: 'Clear library',
    clearLibraryHint: 'Forget the index. Your files are untouched.',
    nothingPlaying: 'Nothing playing',
    playingFrom: 'Playing from',
    recentlyPlayed: 'Recently played',
    madeForYou: 'Made for you',
    seeAll: 'See all',
    all: 'All',
    noAlbum: 'No album name',
    noCover: 'No cover',
    stats: (n, a, d) => `${n} tracks · ${a} albums · ${d}`,
    mixRepeat: 'On repeat', mixRepeatSub: 'Your most played',
    mixRecent: 'Recently added', mixRecentSub: 'The newest files here',
    mixShuffle: "Today's shuffle", mixShuffleSub: 'A new draw every day',
    mixForgotten: 'Not played in a while', mixForgottenSub: 'Over three weeks unheard',
    addedTracks: (n) => `Added ${n} tracks`,
    themeInk: 'Ink', themeAmoled: 'AMOLED', themePorcelain: 'Porcelain', themeDune: 'Dune', themeTide: 'Tide', themeAuto: 'Auto',
    layoutLabel: 'Now playing layout', layoutCover: 'Cover', layoutConsole: 'Console',
    seekRing: 'Ring', seekArc: 'Arc', seekWave: 'Wave', seekSegments: 'Blocks', seekPlayring: 'Play ring', seekSide: 'Side bar', seekBar: 'Bar',
  },
};

let current = 'ar';

export function lang() { return current; }
export function t(key) { return STR[current]?.[key] ?? STR.en[key] ?? key; }

export async function initLang() {
  const s = await getSettings();
  current = s.lang === 'en' ? 'en' : 'ar';
  document.documentElement.lang = current;
  document.documentElement.dir = current === 'ar' ? 'rtl' : 'ltr';
  return current;
}

export async function setLang(next) {
  current = next === 'en' ? 'en' : 'ar';
  await setSettings({ lang: current });
  document.documentElement.lang = current;
  document.documentElement.dir = current === 'ar' ? 'rtl' : 'ltr';
}

// anything in the static markup can carry data-i18n="key"
export function applyStatic(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  }
}
