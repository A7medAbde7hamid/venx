// Every line on the Device check screen, in one place and in the app's own
// language. They used to be written inline in the sheet, half of them in
// Arabic, which read as a broken screen in an English app.
import { t, tf } from './i18n.js';
import { lib } from './library.js';
import { getSettings } from './db.js';

export async function diagLines(d, sum) {
  const L = [];
  const push = (s) => { if (s) L.push(s); };

  // what the phone says about the player itself
  if (d.session && d.session !== 'no service') {
    let s = tf('diagPlayback', { state: d.session });
    if (d.notificationPosted === true) s += `, ${t('diagNotifShown')}`;
    else if (d.notificationPosted === false) s += `, ${t('diagNoNotification')}`;
    if (d.musicActive === true) s += `, ${t('diagSoundLive')}`;
    else if (d.musicActive === false) s += `, ${t('diagNoSound')}`;
    push(s);
  } else {
    push(tf('diagServiceNotRunning', { error: d.serviceError ? ` (${d.serviceError})` : '' }));
  }

  // the app's own record of itself
  const self = sum.self;
  if (self.last) {
    const when = self.last.reason === 'launch' ? t('diagAtLaunch') : t('diagOnReturn');
    push(tf('diagSelf', {
      count: self.count,
      when,
      tail: tf('diagSelfTail', {
        session: self.last.session,
        notification: self.last.notification === true ? t('diagPosted')
          : self.last.notification === false ? t('diagMissing') : t('diagUnknown'),
        sound: self.last.musicActive === true ? t('diagLive')
          : self.last.musicActive === false ? t('diagSilent') : t('diagUnknown'),
      }),
    }));
  } else {
    push(t('diagSelfNone'));
  }

  const lastErr = sum.lastError;
  push(lastErr
    ? tf('diagLastFailure', {
      where: lastErr.where,
      message: String(lastErr.message).slice(0, 140),
      track: lastErr.track ? ` (${lastErr.track})` : '',
    })
    : t('diagNoFailure'));

  if (d.notificationsAllowed === false) push(t('diagNotifBlocked'));
  else if (d.notificationsAllowed === true) push(t('diagNotifAllowed'));

  // the library upgrade
  const up = sum.upgrade;
  push(!up || up.verdict === 'first'
    ? t('diagUpgradeFirst')
    : up.verdict === 'kept'
      ? tf('diagUpgradeKept', { tracks: up.after.tracks, covers: up.after.covers, timed: up.after.timedLyrics })
      : tf('diagUpgradeLost', { dropped: up.dropped.join(', ') }));

  // pause and resume
  const play = sum.play;
  if (play.pauses || play.resumes) {
    let s = tf('diagPause', { pauses: play.pauses, resumes: play.resumes, bg: play.backgrounds });
    if (play.worstDrift != null) s += tf('diagWorstDrift', { drift: play.worstDrift.toFixed(1) });
    push(s);
  } else push(t('diagPauseNone'));

  // equaliser
  const eqs = sum.eq;
  if (eqs.applied || eqs.refused) {
    let s = tf('diagEq', { applied: eqs.applied, refused: eqs.refused });
    if (eqs.last && !eqs.last.ok && eqs.last.error) s += ` (${eqs.last.error})`;
    push(s);
  } else push(t('diagEqNone'));

  // how long the library took to load on this phone, with its size
  if (sum.load && sum.load.ms >= 0) {
    push(tf('diagLibraryLoad', { ms: sum.load.ms, tracks: sum.load.tracks }));
  }

  // gapless handover
  const gap = typeof d.transitionGapMs === 'number' ? d.transitionGapMs : -1;
  if (gap >= 0) push(tf('diagGap', { ms: gap }) + (gap < 120 ? t('diagGapGapless') : ''));
  else push(t('diagGapNone'));

  // calls and other apps taking the audio
  const fp = typeof d.focusPauses === 'number' ? d.focusPauses : 0;
  const fr = typeof d.focusResumes === 'number' ? d.focusResumes : 0;
  push(fp === 0 ? t('diagInterruptNone') : tf('diagInterruptSome', { pauses: fp, resumes: fr }));

  // settings that change what plays
  const st = await getSettings();
  push(tf('diagSettings', {
    lang: st.lang === 'ar' ? t('arabic') : 'English',
    hidden: lib.hiddenCalls || 0,
    norm: st.normalise === false ? t('diagOff') : t('diagOpen'),
  }));

  const hiddenList = (lib.hiddenFolders || []).slice(0, 4).map((h) => `${h.folder} (${h.n})`).join(', ');
  push(hiddenList ? tf('diagHiddenList', { list: hiddenList }) : t('diagNoHidden'));

  push(tf('diagCard', {
    next: d.hasNext ? t('diagNextYes') : t('diagNextNo'),
    prev: d.hasPrev ? t('diagPrevYes') : t('diagPrevNo'),
  }));

  const lat = typeof d.loadLatencyMs === 'number' ? d.loadLatencyMs : -1;
  push(lat >= 0 ? tf('diagLatency', { ms: lat }) : t('diagLatencyNone'));

  return L;
}
