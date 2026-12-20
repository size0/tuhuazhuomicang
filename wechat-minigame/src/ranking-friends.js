const { validCollectionProfile } = require('./ranking');
const rankKey = 'mapcount';
const consentKey = 'picture-friends-ranking-consent-v3';

function createFriendsRanking(wx, paint) {
  let debug = false;
  try { debug = wx.getDeviceInfo?.().platform === 'devtools'; } catch (_) {}
  let context;
  let status = 'idle';
  let authorised = false;
  let declined = false;
  let active = false;
  let generation = 0;
  let polling;
  let latest;
  let published;
  let publishing = false;
  let consentCheck = 0;
  let deadline;

  function post(message) {
    context?.postMessage(message);
  }

  function publish() {
    if (!authorised || !latest || publishing || typeof wx.setUserCloudStorage !== 'function') return;
    const { tag, count, hidden } = latest;
    if (!hidden && count === 0) return;
    const score = hidden ? 0 : count;
    const value = JSON.stringify({ tag, count: score });
    if (published === value) return;
    publishing = true;
    let settled = false;
    const timer = setTimeout(() => finished(false), 8000);
    function finished(success) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      publishing = false;
      if (success && authorised && latest?.tag === tag) {
        published = value;
        if (active) post({ type: 'profile', profile: latest });
      }
      if (latest?.tag !== tag || latest.count !== count || latest.hidden !== hidden) publish();
    }
    try {
      const rankValue = JSON.stringify({ wxgame: { score, update_time: Math.floor(Date.now() / 1000) }, tag });
      wx.setUserCloudStorage({
        KVDataList: [{ key: rankKey, value: rankValue }],
        success: () => finished(true),
        fail: error => {
          if (settled) return;
          const code = Number(error?.errno ?? error?.errCode);
          const reason = String(error?.errMsg ?? '');
          const cause = /implement the privacy pop-up/i.test(reason) ? 'popup'
            : /announce your privacy usage/i.test(reason) ? 'declaration'
            : /scope is not declared/i.test(reason) ? 'scope' : 'unknown';
          console.warn('[好友榜] 成绩同步失败', code, cause);
          if (([104, 112, 1025, 1026].includes(code) || cause !== 'unknown') && latest?.tag === tag) {
            authorised = false;
            declined = true;
            try { wx.removeStorageSync(consentKey); } catch (_) {}
            if (active && status === 'ready') {
              close();
              status = code === 104 ? 'denied' : 'configuration';
              paint();
            }
          }
          finished(false);
        },
      });
    } catch (_) { finished(false); }
  }

  function supported() {
    return typeof wx.requirePrivacyAuthorize === 'function';
  }

  function rememberConsent() {
    if (!latest) return;
    try { wx.setStorageSync(consentKey, latest.tag); } catch (_) {}
  }

  function checkConsent(done) {
    const check = ++consentCheck;
    clearTimeout(deadline);
    const previouslyAllowed = authorised;
    // Block queued score uploads until the current check finishes.
    authorised = false;
    const finish = valid => {
      if (check !== consentCheck) return;
      clearTimeout(deadline);
      consentCheck++;
      done(valid);
    };
    if (declined || !supported() || typeof wx.getPrivacySetting !== 'function') return finish(false);
    try {
      if (!previouslyAllowed && (!latest || wx.getStorageSync?.(consentKey) !== latest.tag)) return finish(false);
      deadline = setTimeout(() => finish(false), 8000);
      wx.getPrivacySetting({
        success: result => finish(result?.needAuthorization === false),
        fail: () => finish(false),
      });
    } catch (_) { finish(false); }
  }

  function update(profile) {
    if (!validCollectionProfile(profile)) return;
    if (latest?.tag && latest.tag !== profile.tag) {
      close();
      published = undefined;
      authorised = false;
      declined = false;
    }
    latest = profile;
    if (active) {
      if (status === 'ready' && authorised) {
        rememberConsent();
        post({ type: 'profile', profile });
        publish();
      }
    } else checkConsent(valid => {
      authorised = valid;
      if (valid) publish();
    });
  }

  function close() {
    generation++;
    consentCheck++;
    clearTimeout(deadline);
    if (active && status === 'ready') post({ type: 'close' });
    active = false;
    status = 'idle';
    viewKey = undefined;
    clearInterval(polling);
  }

  function open(resume = false) {
    if (status === 'loading') return;
    close();
    active = true;
    if (!supported() || typeof wx.getOpenDataContext !== 'function') {
      authorised = false;
      status = 'unavailable';
      paint();
      return;
    }
    status = 'loading';
    paint();
    if (resume) {
      // Returning from the background must never open an authorisation dialog.
      checkConsent(valid => valid ? ready() : rejectConsent());
      return;
    }
    authorised = false;
    const visit = generation;
    const finish = allowed => {
      if (visit !== generation || status !== 'loading') return;
      clearTimeout(deadline);
      if (allowed) ready();
      else rejectConsent();
    };
    try {
      deadline = setTimeout(() => finish(false), 60000);
      wx.requirePrivacyAuthorize({ success: () => finish(true), fail: () => finish(false) });
    } catch (_) { finish(false); }
  }

  function ready() {
    try { context ??= wx.getOpenDataContext(); } catch (_) { context = undefined; }
    if (!context?.canvas || typeof context.postMessage !== 'function') {
      status = 'unavailable';
    } else {
      declined = false;
      authorised = true;
      rememberConsent();
      status = 'ready';
      polling = setInterval(paint, 240);
      publish();
    }
    paint();
  }

  function rejectConsent() {
    clearTimeout(deadline);
    generation++;
    authorised = false;
    declined = true;
    try { wx.removeStorageSync(consentKey); } catch (_) {}
    status = 'denied';
    paint();
  }


  function draw(ctx, list, mine, rowHeight, scale) {
    if (!active || status !== 'ready') return false;
    const height = mine.y + mine.height - list.y;
    const view = { debug, width: list.width, height, listHeight: list.height, mineY: mine.y - list.y,
      mineHeight: mine.height, rowHeight, scale };
    const signature = JSON.stringify(view);
    if (signature !== viewKey) {
      viewKey = signature;
      context.canvas.width = Math.ceil(view.width * scale);
      context.canvas.height = Math.ceil(height * scale);
      post({ type: 'open', view, profile: latest });
    }
    ctx.drawImage(context.canvas, list.x, list.y, list.width, height);
    return true;
  }

  return {
    get status() { return status; },
    open, close, update, draw,
    scroll(delta) {
      if (active && status === 'ready' && Number.isFinite(delta)) post({ type: 'scroll', delta });
    },
  };
}

module.exports = { createFriendsRanking };
