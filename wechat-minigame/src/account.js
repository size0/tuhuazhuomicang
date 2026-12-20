const loginPreference = 'picture-wechat-login';
const profileKey = 'picture-wechat-display-profile';

function displayProfile(userInfo) {
  const name = typeof userInfo?.nickName === 'string' ? userInfo.nickName.trim() : '';
  const avatarUrl = typeof userInfo?.avatarUrl === 'string'
    ? userInfo.avatarUrl.replace(/^http:\/\/(?=(?:[a-z0-9-]+\.)*qlogo\.cn\/)/i, 'https://')
    : '';
  if (!name || name === '微信用户' || typeof avatarUrl !== 'string' || !/^https:\/\//i.test(avatarUrl)) return null;
  return { nickName: Array.from(name).slice(0, 32).join(''), avatarUrl };
}

function createWechatAccount(wx, config, onChange) {
  const { env, name } = config;
  const selfHosted = canRequestGame(wx, config) && typeof wx.login === 'function';
  const available = selfHosted || Boolean(env && name && wx.cloud?.callFunction);
  const profileAvailable = typeof wx.createUserInfoButton === 'function';
  let status = available ? 'signed-out' : 'unavailable';
  let profile = null;
  let avatar;
  let avatarRequest;
  let nativeButton;
  let nativePlacement;

  function signIn() {
    if (!available || status === 'pending' || status === 'signed-in') return;
    status = 'pending';
    onChange();

    let settled = false;
    const timer = setTimeout(() => finish(false), 8000);
    function finish(verified) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      status = verified ? 'signed-in' : 'failed';
      if (verified) {
        try { wx.setStorageSync(loginPreference, 'on'); } catch (_) {}
        try { profile = displayProfile(wx.getStorageSync(profileKey)); } catch (_) {}
      }
      onChange();
    }

    try {
      if (selfHosted) signInWithServer(wx, config).then(() => finish(true), () => finish(false));
      else wx.cloud.callFunction({ name, config: { env }, data: { action: 'login' },
        success: ({ result }) => finish(result?.status === 200), fail: () => finish(false) });
    } catch (_) { finish(false); }
  }

  function restore() {
    if (!available) return;
    let remembered;
    try { remembered = wx.getStorageSync(loginPreference) === 'on'; } catch (_) {}
    if (remembered) signIn();
  }

  function hideProfileButton() {
    const current = nativeButton;
    nativeButton = undefined;
    nativePlacement = undefined;
    try { current?.destroy(); } catch (_) {}
  }

  function loadAvatar() {
    if (!profile || avatarRequest || typeof wx.createImage !== 'function') return;
    const current = profile;
    try {
      const image = avatarRequest = wx.createImage();
      image.onload = () => {
        if (current !== profile) return;
        avatar = image;
        onChange();
      };
      image.src = current.avatarUrl;
    } catch (_) {}
  }

  function notice(title) {
    wx.showToast?.({ title, icon: 'none' });
  }

  function showProfileButton(rect) {
    if (!rect || status !== 'signed-in' || !profileAvailable) {
      hideProfileButton();
      return;
    }
    loadAvatar();
    const { left, top, width, height } = rect;
    const placement = [left, top, width, height].join(',');
    if (placement === nativePlacement) return;
    hideProfileButton();
    nativePlacement = placement;
    try {
      const button = wx.createUserInfoButton({ type: 'text', text: '', lang: 'zh_CN', withCredentials: false,
        style: { left, top, width, height, backgroundColor: 'rgba(0,0,0,0)' } });
      nativeButton = button;
      button.onTap(result => {
        if (nativeButton !== button) return;
        const details = displayProfile(result?.userInfo);
        if (!details) {
          notice(result?.userInfo ? '微信未返回可用资料' : '未授权头像和昵称');
          return;
        }
        try { wx.setStorageSync(profileKey, details); } catch (_) {
          notice('资料保存失败，请重试');
          return;
        }
        profile = details;
        avatar = avatarRequest = undefined;
        onChange();
      });
      button.show?.();
    } catch (_) { notice('暂时无法打开资料授权'); }
  }

  function clearProfile() {
    if (!profile) return;
    try { wx.removeStorageSync(profileKey); } catch (_) {
      notice('资料清除失败，请重试');
      return;
    }
    profile = null;
    avatar = avatarRequest = undefined;
    onChange();
  }

  return {
    get status() { return status; },
    get profile() { return status === 'signed-in' ? profile : null; },
    get avatar() { return avatar; },
    profileAvailable, signIn, restore, showProfileButton, hideProfileButton, clearProfile,
  };
}

module.exports = { createWechatAccount };
const { canRequestGame, signIn: signInWithServer } = require('./game-transport');

