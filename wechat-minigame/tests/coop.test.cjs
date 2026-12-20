const assert = require('node:assert/strict');
const test = require('node:test');
const { createCoop } = require('../src/coop');

const config = { url: 'wss://xdw0.cn/coop' };
const room = 'AAAAAAAAAAAAAAAAAAAAAAAA';

function socketStub() {
  return {
    sent: [], closed: false,
    onOpen(callback) { this.open = callback; },
    onMessage(callback) { this.message = data => callback({ data: JSON.stringify(data) }); },
    onError(callback) { this.error = callback; },
    onClose(callback) { this.remoteClose = callback; },
    send({ data }) { this.sent.push(JSON.parse(data)); },
    close() { this.closed = true; },
  };
}

test('cooperation uses the configured WSS destination without consulting cloud development', () => {
  const task = socketStub();
  const client = createCoop({
    get cloud() { assert.fail('Cooperation must work without wx.cloud'); },
    connectSocket({ url }) { assert.equal(url, config.url); return task; },
  }, config, () => {});
  try {
    client.join(room);
    task.open();
    task.open();
    assert.deepEqual(task.sent, [{ type: 'join', room }]);
  } finally { client.stop(); }
});

test('a closed or timed-out connection cannot send a late join', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const phases = [];
  const task = socketStub();
  const client = createCoop({ connectSocket: () => task }, config, state => phases.push(state.phase));
  try {
    client.join(room);
    t.mock.timers.tick(7000);
    task.open();
    assert.deepEqual(task.sent, []);
    assert.equal(task.closed, true);
    assert.equal(phases.at(-1), 'error');
  } finally { client.stop(); }
});

test('a disconnected member reconnects to the same room with its existing key', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = socketStub();
  const second = socketStub();
  const attempts = [first, second];
  const phases = [];
  const client = createCoop({ connectSocket: () => attempts.shift() }, config, state => phases.push(state.phase));
  try {
    client.join(room);
    first.open();
    first.message({ type: 'joined', room, role: 'guest', key: 'existing-key' });
    first.remoteClose({ code: 1006 });
    assert.equal(phases.at(-1), 'reconnecting');
    t.mock.timers.tick(500);
    second.open();
    assert.deepEqual(second.sent, [{ type: 'join', room, role: 'guest', key: 'existing-key' }]);
    first.open();
    assert.equal(first.sent.length, 1);
  } finally { client.stop(); }
});
