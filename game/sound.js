const AudioEngine = window.AudioContext || window.webkitAudioContext;
const preferenceKey = 'picture-hide-and-seek.sound';
let context;
let enabled = true;

try {
  enabled = localStorage.getItem(preferenceKey) !== 'off';
} catch {
  // The sound setting still works for this page if storage is unavailable.
}

async function readyContext() {
  if (!enabled || !AudioEngine) return null;
  context ??= new AudioEngine();
  if (context.state !== 'running') await context.resume();
  return context.state === 'running' && enabled ? context : null;
}

export function prepareSound() {
  void readyContext().catch(() => {});
}

export function setupSoundToggle(button) {
  if (!AudioEngine) return;
  function updateLabel() {
    button.textContent = enabled ? '音效开' : '音效关';
    button.setAttribute('aria-pressed', String(enabled));
  }
  updateLabel();
  button.hidden = false;
  button.addEventListener('click', () => {
    enabled = !enabled;
    updateLabel();
    try {
      localStorage.setItem(preferenceKey, enabled ? 'on' : 'off');
    } catch {
      // Keep the current setting even when it cannot be saved.
    }
    if (enabled) prepareSound();
  });
}

export async function playFoundSound() {
  try {
    const audio = await readyContext();
    if (!audio || !enabled) return;
    const start = audio.currentTime;
    for (const [frequency, offset, duration] of [[740, 0, 0.12], [988, 0.055, 0.16]]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const onset = start + offset;
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, onset);
      volume.gain.linearRampToValueAtTime(0.12, onset + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.001, onset + duration);
      tone.connect(volume);
      volume.connect(audio.destination);
      tone.start(onset);
      tone.stop(onset + duration);
    }
  } catch {
    // Audio availability must not affect scoring.
  }
}
