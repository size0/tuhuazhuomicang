const clips = {
  click: ['click', .45],
  open: ['page-open', .55],
  hint: ['hint', .8],
  mistake: ['mistake', .72],
  friend: ['friend', .5],
  complete: ['complete', .95],
};
const finds = ['find-1', 'find-2', 'find-3'];

function createSoundEffects(wx, volume) {
  const contexts = new Map();
  let active;
  let nextFind = 0;

  function contextFor(name) {
    if (contexts.has(name)) return contexts.get(name);
    let context;
    try {
      context = wx.createInnerAudioContext();
      context.onError(() => {
        if (active === context) active = undefined;
        contexts.set(name, null);
        try { context.destroy?.(); } catch (_) {}
      });
      context.src = 'assets/audio/sfx/' + name + '.mp3';
    } catch (_) {
      try { context?.destroy?.(); } catch (_) {}
      context = null;
    }
    contexts.set(name, context);
    return context;
  }

  function stop() {
    try { active?.stop(); } catch (_) {}
    active = undefined;
  }

  function play(effect) {
    if (volume === 0) return;
    let clip = clips[effect];
    if (effect === 'find') {
      clip = [finds[nextFind], 1];
      nextFind = (nextFind + 1) % finds.length;
    }
    if (!clip) return;
    const [name, gain] = clip;
    const context = contextFor(name);
    if (!context) return;
    stop();
    active = context;
    try {
      // Every cue is mastered to the same level, so the table above only encodes
      // how prominent the event should be at full volume.
      context.volume = Math.min(1, gain * volume);
      context.play();
    } catch (_) { active = undefined; }
  }

  function setVolume(value) {
    volume = value;
    if (volume === 0) stop();
  }

  return { play, stop, setVolume };
}

function createBackgroundMusic(wx, volume, loadMusic) {
  let context;
  let playing = false;
  let wanted = false;
  let loading = false;

  function setPlaying(enabled) {
    wanted = enabled;
    if (!wanted) {
      if (playing) {
        try { context.pause(); } catch (_) {}
        playing = false;
      }
      return;
    }
    if (playing || loading) return;
    loading = true;
    void loadMusic().then(() => {
      if (wanted) {
        if (!context) {
          context = wx.createInnerAudioContext();
          context.loop = true;
          context.volume = volume;
          context.onError(() => { playing = false; });
          context.src = 'music/storybook.mp3';
        }
        context.play();
        playing = true;
      }
    }).catch(() => { playing = false; }).finally(() => { loading = false; });
  }

  function setVolume(value) {
    volume = value;
    if (context) context.volume = value;
  }

  return { setPlaying, setVolume };
}

module.exports = { createSoundEffects, createBackgroundMusic };
