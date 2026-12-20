import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../assets/audio');
const musicPack = path.resolve(import.meta.dirname, '../music');
const rate = 44100;
const clips = [];
for (const folder of [musicPack, path.join(root, 'sfx'), path.join(root, 'licenses')]) await mkdir(folder, { recursive: true });

function frequency(note) {
  return 440 * 2 ** ((note - 69) / 12);
}

function pluck(samples, at, note, level, decay, bell = false, wrap = false) {
  const start = Math.round(at * rate);
  const phaseStep = (2 * Math.PI * frequency(note)) / rate;
  const length = Math.min(Math.ceil(decay * 8 * rate), wrap ? samples.length : samples.length - start);
  for (let offset = 0; offset < length; offset++) {
    const time = offset / rate;
    const attack = Math.min(1, time / .009);
    const envelope = attack * Math.exp(-time / decay);
    const phase = phaseStep * offset;
    const tint = bell
      ? .16 * Math.sin(phase * 2.005) * Math.exp(-18 * time) + .06 * Math.sin(phase * 3.97) * Math.exp(-32 * time)
      : .13 * Math.sin(phase * 2.27) * Math.exp(-36 * time) + .05 * Math.sin(phase * 4.06) * Math.exp(-55 * time);
    const body = .18 * Math.sin(phase * 1.0) * Math.exp(-time / (decay * 1.9));
    const idx = (start + offset) % samples.length;
    samples[idx] += level * envelope * (.82 * Math.sin(phase) + tint + body);
  }
}

function rms(samples) {
  let sum = 0;
  for (const value of samples) sum += value * value;
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function peak(samples) {
  let max = 0;
  for (const value of samples) max = Math.max(max, Math.abs(value));
  return max;
}

// Level the clip to a target RMS, then keep peaks below the ceiling with a soft knee.
function normalize(samples, targetRms, ceiling = .92) {
  const gain = targetRms / Math.max(1e-6, rms(samples));
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  const top = peak(samples);
  const over = top / ceiling;
  if (over > 1) {
    const limit = 1 / over;
    for (let i = 0; i < samples.length; i++) samples[i] = Math.tanh(samples[i] * limit * 1.3) / 1.3;
  }
  return samples;
}

function fade(samples, inMs, outMs) {
  const inSamples = Math.round(inMs / 1000 * rate);
  const outSamples = Math.round(outMs / 1000 * rate);
  for (let i = 0; i < Math.min(inSamples, samples.length); i++) samples[i] *= i / inSamples;
  for (let i = 0; i < Math.min(outSamples, samples.length); i++) samples[samples.length - 1 - i] *= i / outSamples;
}

// Schroeder reverb: damped comb filters feeding two allpasses.
function reverb(input, { offsets = 0, decay = .82, mix = .24 } = {}) {
  const combs = [1557, 1617, 1491, 1422, 1277, 1356].map(length => length + offsets);
  const allpasses = [556, 441, 341].map(length => length + Math.round(offsets / 3));
  const out = new Float32Array(input.length);
  for (const length of combs) {
    const buffer = new Float32Array(length);
    let index = 0;
    let damp = 0;
    for (let i = 0; i < input.length; i++) {
      const delayed = buffer[index];
      damp = delayed * .7 + damp * .3;
      buffer[index] = input[i] + damp * decay;
      out[i] += delayed;
      index = (index + 1) % length;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= combs.length;
  for (const length of allpasses) {
    const buffer = new Float32Array(length);
    let index = 0;
    for (let i = 0; i < out.length; i++) {
      const delayed = buffer[index];
      const value = -out[i] + delayed;
      buffer[index] = out[i] + delayed * .5;
      out[i] = value;
      index = (index + 1) % length;
    }
  }
  const result = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) result[i] = input[i] * (1 - mix) + out[i] * mix;
  return result;
}

function pcmWav(left, right) {
  const samples = left.length;
  const channels = right ? 2 : 1;
  const bytes = Buffer.alloc(44 + samples * channels * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * channels * 2, 28);
  bytes.writeUInt16LE(channels * 2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * channels * 2, 40);
  for (let i = 0; i < samples; i++) {
    const scale = value => Math.round(Math.max(-1, Math.min(1, value)) * 32767);
    bytes.writeInt16LE(scale(left[i]), 44 + i * channels * 2);
    if (right) bytes.writeInt16LE(scale(right[i]), 46 + i * channels * 2);
  }
  return bytes;
}

async function save(relative, left, right, bitrate) {
  const file = relative === 'bgm/storybook.mp3' ? path.join(musicPack, 'storybook.mp3') : path.join(root, relative);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', 'pipe:0', '-map_metadata', '-1',
    '-c:a', 'libmp3lame', '-b:a', bitrate, '-ar', String(rate), file], { input: pcmWav(left, right) });
  const data = await readFile(file);
  clips.push({ file: relative, seconds: +(left.length / rate).toFixed(3), channels: right ? 2 : 1,
    sha256: createHash('sha256').update(data).digest('hex') });
  console.log(relative, (left.length / rate).toFixed(2) + 's', (data.length / 1024).toFixed(1) + 'KB');
}

const cues = [
  ['click', .11, [[0, 60, .47, .024]]],
  ['page-open', .26, [[0, 59, .42, .048], [.075, 64, .31, .048]]],
  ['find-1', .24, [[0, 72, .58, .045], [.041, 79, .24, .040]]],
  ['find-2', .24, [[0, 74, .58, .045], [.041, 81, .23, .040]]],
  ['find-3', .25, [[0, 69, .59, .051], [.046, 76, .25, .041]]],
  ['hint', .34, [[0, 69, .42, .061], [.076, 76, .38, .056], [.150, 81, .28, .055]]],
  ['mistake', .12, [[0, 48, .48, .022], [.028, 53, .20, .020]]],
  ['friend', .19, [[0, 67, .51, .045], [.045, 72, .19, .033]]],
  ['complete', 1.08, [[0, 67, .52, .091], [.126, 72, .57, .105], [.250, 76, .54, .107], [.392, 79, .43, .15], [.394, 55, .28, .185]]],
];

// Every cue now lands on the same perceived level, so the runtime gains only encode
// the importance of the event instead of also compensating for a 10 dB spread.
for (const [name, duration, notes] of cues) {
  const samples = new Float32Array(Math.round(duration * rate));
  for (const note of notes) pluck(samples, ...note, false);
  const release = Math.round(.022 * rate);
  for (let i = 0; i < release; i++) samples[samples.length - 1 - i] *= i / release;
  normalize(samples, name === 'complete' ? .16 : .105, .9);
  fade(samples, 2, 12);
  await save('sfx/' + name + '.mp3', samples, null, '96k');
}

const beat = .67;
const bars = 16;
const length = Math.round(bars * 4 * beat * rate);
const tail = Math.round(1.4 * rate);
const music = new Float32Array(length + tail);
const harmony = [
  [48, 55, 60, 64], [45, 52, 57, 60], [50, 57, 62, 65], [43, 55, 59, 62],
  [48, 55, 60, 64], [45, 52, 57, 60], [41, 53, 57, 60], [43, 55, 59, 62],
  [52, 55, 59, 64], [45, 52, 57, 60], [50, 57, 62, 65], [43, 55, 59, 62],
  [41, 53, 57, 60], [48, 55, 60, 64], [50, 57, 62, 65], [43, 55, 59, 62],
];
const melody = [
  [[.5, 67], [1.5, 64], [3, 72]], [[.25, 69], [2, 64]], [[1, 65], [2.5, 69]],
  [[0, 67], [2, 62]], [[.5, 64], [2, 67], [3, 74]], [[.5, 72], [2, 69]],
  [[.5, 65], [1.75, 64], [3, 60]], [[1, 62], [2.8, 67]], [[.5, 71], [2, 67]],
  [[0, 69], [1.5, 64], [3, 72]], [[.5, 74], [2.5, 69]], [[1, 67], [2, 62]],
  [[.5, 65], [2, 69], [3, 72]], [[.5, 67], [2.5, 64]], [[.5, 62], [2, 65]],
  [[0, 67], [1.5, 62], [2.6, 59]],
];
harmony.forEach((chord, bar) => {
  const at = bar * 4 * beat;
  for (const [position, index] of [[0, 0], [1.55, 1], [2.5, 2], [3.3, 3]]) {
    pluck(music, at + position * beat, chord[index], index === 0 ? .26 : .15, .37, false, true);
  }
  melody[bar].forEach(([position, pitch]) => pluck(music, at + position * beat, pitch, .25, .22, true, true));
});

// Fold the ringing tail back into the head so loop=true has no bump at the seam.
const looped = new Float32Array(length);
const fadeLength = tail;
for (let i = 0; i < length; i++) looped[i] = music[i];
for (let i = 0; i < fadeLength; i++) {
  const weight = i / fadeLength;
  looped[i] = looped[i] * weight + music[length + i] * (1 - weight);
}

const left = new Float32Array(length);
const right = new Float32Array(length);
const wetLeft = reverb(looped, { offsets: 0, decay: .84, mix: .26 });
const wetRight = reverb(looped, { offsets: 17, decay: .84, mix: .26 });
for (let i = 0; i < length; i++) {
  left[i] = looped[i] * .82 + wetLeft[i] * .55;
  right[i] = looped[i] * .82 + wetRight[i] * .55;
}
normalize(left, .055, .88);
normalize(right, .055, .88);
await save('bgm/storybook.mp3', left, right, '96k');

await writeFile(path.join(root, 'licenses/audio_sources.json'), JSON.stringify({
  origin: 'Original synthesized sound cues and music arrangement for this project.',
  generator: 'scripts/prepare-feedback-audio.mjs',
  thirdPartySamples: false,
  encoding: 'MP3 44.1 kHz, cues mono 96 kbps, music stereo 96 kbps',
  mastering: 'cue RMS levelled, 2 ms attack / 12 ms release fades, music loop crossfade 1.4 s',
  clips,
}, null, 2) + '\n');
