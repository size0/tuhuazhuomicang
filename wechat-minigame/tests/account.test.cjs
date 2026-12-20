const test = require('node:test');
const assert = require('node:assert/strict');
const { createWechatAccount } = require('../src/account');

test('WeChat login waits for cloud verification, supports retry and verifies again on restart', () => {
  const requests = [];
  const storage = new Map([['picture-profile-v1', 'existing game progress']]);
  const wx = { cloud: { callFunction: request => requests.push(request) },
    getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value) };
  const config = { env: 'test', name: 'game' };
  const states = [];
  const account = createWechatAccount(wx, config, () => states.push(account.status));
  account.restore();
  assert.equal(requests.length, 0);
  account.signIn();
  account.signIn();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].data, { action: 'login' });
  requests[0].success({ result: { status: 403 } });
  assert.equal(storage.size, 1);
  account.signIn();
  requests[0].success({ result: { status: 200 } });
  assert.equal(account.status, 'pending');
  requests[1].success({ result: { status: 200 } });
  assert.deepEqual(states, ['pending', 'failed', 'pending', 'signed-in']);
  assert.equal(storage.get('picture-profile-v1'), 'existing game progress');
  const restarted = createWechatAccount(wx, config, () => {});
  restarted.restore();
  assert.equal(restarted.status, 'pending');
  requests[2].fail();
  assert.equal(restarted.status, 'failed');
});

test('浏览器缺少微信云能力时无需登录也可用', () => {
  const account = createWechatAccount({}, { env: 'test', name: 'game' }, () => assert.fail());
  account.signIn();
  account.restore();
  assert.equal(account.status, 'unavailable');
});

test('头像和昵称只在已登录玩家主动授权后保存，关闭设置后忽略迟到的回调', () => {
  const requests = [];
  const storage = new Map();
  const notices = [];
  const buttons = [];
  const wx = {
    cloud: { callFunction: request => requests.push(request) },
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showToast: notice => notices.push(notice.title),
    createImage: () => ({}),
    createUserInfoButton(options) {
      const button = { options, onTap(listener) { this.tap = listener; }, destroy() { this.destroyed = true; } };
      buttons.push(button);
      return button;
    },
  };
  const config = { env: 'test', name: 'game' };
  const placement = { left: 3, top: 6, width: 105, height: 41 };
  const profileKey = 'picture-wechat-display-profile';
  const account = createWechatAccount(wx, config, () => {});
  account.showProfileButton(placement);
  assert.equal(buttons.length, 0);
  account.signIn();
  requests[0].success({ result: { status: 200 } });
  account.showProfileButton(placement);
  account.showProfileButton(placement);
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].options.withCredentials, false);
  assert.equal(storage.has(profileKey), false);
  buttons[0].tap({ errMsg: 'getUserInfo:fail auth deny' });
  assert.equal(notices.pop(), '未授权头像和昵称');
  buttons[0].tap({ userInfo: { nickName: '微信用户', avatarUrl: 'https://example.com/default.png' } });
  assert.equal(storage.has(profileKey), false);

  const details = { nickName: '小小找物家', avatarUrl: 'https://wx.qlogo.cn/avatar.png' };
  buttons[0].tap({ userInfo: { ...details, avatarUrl: 'http://wx.qlogo.cn/avatar.png', gender: 0 }, encryptedData: 'unused' });
  assert.deepEqual(storage.get(profileKey), details);
  assert.deepEqual(account.profile, details);
  assert.equal(requests.length, 1);
  account.hideProfileButton();
  assert.equal(buttons[0].destroyed, true);
  buttons[0].tap({ userInfo: { ...details, nickName: '迟到回调' } });
  assert.deepEqual(account.profile, details);

  const restarted = createWechatAccount(wx, config, () => {});
  restarted.restore();
  assert.equal(restarted.profile, null);
  requests[1].success({ result: { status: 200 } });
  assert.deepEqual(restarted.profile, details);
  restarted.clearProfile();
  assert.equal(storage.has(profileKey), false);
  assert.equal(restarted.profile, null);
});
