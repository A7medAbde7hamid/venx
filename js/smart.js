// Smart playlists: a rule set instead of a list of ids. The list is worked out
// from the library every time it is read, so it is current by construction -
// there is no second copy to keep in step.
import { t } from './i18n.js';

export const SMART_DEFAULTS = { genre: '', yearMin: null, yearMax: null, minPlays: null, addedWithinDays: null, favOnly: false };

function yearOf(t) {
  const y = Number(t.year);
  return Number.isFinite(y) && y > 1800 ? y : null;
}

export function matches(track, rules = {}) {
  const r = { ...SMART_DEFAULTS, ...rules };
  if (r.genre && !String(track.genre || '').toLowerCase().includes(String(r.genre).toLowerCase())) return false;
  if (r.yearMin != null || r.yearMax != null) {
    const y = yearOf(track);
    if (y == null) return false;
    if (r.yearMin != null && y < r.yearMin) return false;
    if (r.yearMax != null && y > r.yearMax) return false;
  }
  if (r.minPlays != null && (track.playCount || 0) < r.minPlays) return false;
  if (r.addedWithinDays != null) {
    const days = (Date.now() - (track.added || 0)) / 86400000;
    if (!(days <= r.addedWithinDays)) return false;
  }
  if (r.favOnly && !track.fav) return false;
  return true;
}

export function evaluate(tracks, rules) {
  return tracks.filter((t) => matches(t, rules));
}

// what the rules mean, in words, so the card can say why it holds what it holds
export function describe(rules) {
  const r = { ...SMART_DEFAULTS, ...rules };
  const bits = [];
  if (r.genre) bits.push(`${t('ruleGenre')}: ${r.genre}`);
  if (r.yearMin != null && r.yearMax != null) bits.push(`${r.yearMin}-${r.yearMax}`);
  else if (r.yearMin != null) bits.push(`${t('ruleYearFrom')} ${r.yearMin}`);
  else if (r.yearMax != null) bits.push(`${t('ruleYearTo')} ${r.yearMax}`);
  if (r.minPlays != null) bits.push(`${t('rulePlays')} ≥ ${r.minPlays}`);
  if (r.addedWithinDays != null) bits.push(`${t('ruleAdded')} ≤ ${r.addedWithinDays} ${t('days')}`);
  if (r.favOnly) bits.push(t('ruleFav'));
  return bits.length ? bits.join(' · ') : t('ruleEverything');
}
