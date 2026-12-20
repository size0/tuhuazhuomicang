const roomPattern = /^[A-Za-z0-9_-]{24}$/;
const connectTimeoutMs = 7000;

function fingerprint(level) {
  let hash = 2166136261;
  const value = JSON.stringify([level.id, level.version, level.targets.map(t => [t.id, t.points])]);
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function roomLevel(level) {
  return { id: level.id, fingerprint: fingerprint(level), board: level.board };
}

function createCoop(wx, { url }, notify) {
  let state = { phase: 'idle' };
  let socket;
  let generation = 0;
  let retryTimer;
  let connectTimer;
  let retries = 0;
  let sent;
  const emit = patch => { state = { ...state, ...patch }; notify(state); };

  function send(message) {
    if (!socket) return;
    try { socket.send({ data: JSON.stringify(message), fail: () => {} }); } catch (_) {}
  }

  function stop(phase = 'idle', message = '', signal = false) {
    if (signal && state.phase === 'ready') send({ type: 'leave' });
    generation++;
    clearTimeout(retryTimer);
    clearTimeout(connectTimer);
    try { socket?.close({ code: 1000 }); } catch (_) {}
    socket = undefined;
    sent = undefined;
    state = { phase, message };
    notify(state);
  }

  function connect(firstMessage) {
    if (!url || typeof wx.connectSocket !== 'function') {
      stop('error', '好友协作暂未开放。');
      return;
    }
    const attempt = ++generation;
    let disconnected = false;
    let initialSent = false;
    function lost() {
      if (attempt !== generation || disconnected) return;
      disconnected = true;
      clearTimeout(connectTimer);
      try { socket?.close({ code: 1000 }); } catch (_) {}
      socket = undefined;
      if (state.key && retries < 5) {
        emit({ phase: 'reconnecting' });
        retryTimer = setTimeout(() => connect({ type: 'join', room: state.room, role: state.role, key: state.key }),
          Math.min(6000, 500 * 2 ** retries++));
      } else stop('error', '连接中断，请重新发起协作。');
    }

    connectTimer = setTimeout(lost, connectTimeoutMs);
    let task;
    try {
      task = wx.connectSocket({ url, fail: lost });
    } catch (_) {
      lost();
      return;
    }
    if (disconnected || attempt !== generation) {
      try { task?.close({ code: 1000 }); } catch (_) {}
      return;
    }
    if (!task) { lost(); return; }
    socket = task;
    socket.onOpen(() => {
      if (attempt !== generation || disconnected || initialSent) return;
      initialSent = true;
      clearTimeout(connectTimer);
      connectTimer = setTimeout(lost, connectTimeoutMs);
      send(firstMessage);
    });
    socket.onError(lost);
    socket.onClose(lost);
    socket.onMessage(({ data }) => {
      if (attempt !== generation || disconnected || typeof data !== 'string') return;
      let message;
      try { message = JSON.parse(data); } catch (_) { lost(); return; }
      if (message.type === 'joined') {
        clearTimeout(connectTimer);
        retries = 0;
        sent = undefined;
        emit({ phase: 'ready', room: message.room, key: message.key, role: message.role, snapshot: message.snapshot });
      } else if (message.type === 'update') {
        emit({ snapshot: message.snapshot });
      } else if (message.type === 'ended') {
        stop('ended', '本局协作已结束。');
      } else if (message.type === 'error') {
        stop('error', message.message);
      }
    });
  }

  function begin(role, firstMessage) {
    stop();
    retries = 0;
    emit({ phase: 'connecting', role, room: firstMessage.room });
    connect(firstMessage);
  }

  return {
    create(level, progress) { begin('host', { type: 'create', level: roomLevel(level), progress }); },
    join(room) { if (roomPattern.test(room)) begin('guest', { type: 'join', room }); },
    stop() { stop('idle', '', true); },
    mark(x, y) { if (state.phase === 'ready' && state.role === 'guest') send({ type: 'mark', x, y }); },
    sync(progress, clearMarker = false) {
      if (state.phase !== 'ready' || state.role !== 'host') return;
      const signature = JSON.stringify([progress.status, progress.paused, progress.found,
        progress.mistakePasses, progress.lastMiss?.sequence]);
      if (!clearMarker && signature === sent) return;
      sent = signature;
      send({ type: 'progress', progress, clearMarker });
    },
  };
}

module.exports = { createCoop, fingerprint, roomPattern };
