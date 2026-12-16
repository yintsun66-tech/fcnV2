// Recording clean-up before Whisper (ADR 0090), pure so it can be tested without a browser. The
// samples are mono floats in -1..1 at the given rate.
//   - Silence before the first word and after the last is cut, keeping a short margin. Whisper
//     invents closing lines in trailing silence, and a shorter clip answers sooner.
//   - A quiet recording is raised so its loudest point reaches PEAK_TARGET. Phones held away from
//     the mouth record faintly, and Whisper then misses words. The gain is capped, so a recording
//     of nothing but noise is not blown up into something Whisper reads as speech.

const FRAME_SECONDS = 0.02;
const MARGIN_SECONDS = 0.4;
// A frame is speech when its loudness reaches this share of the loudest frame's, and at least
// SILENCE_FLOOR in absolute terms.
const SPEECH_SHARE = 0.1;
const SILENCE_FLOOR = 0.005;
const PEAK_TARGET = 0.9;
const MAX_GAIN = 8;

function frameLoudness(samples, start, end) {
  let sum = 0;
  for (let index = start; index < end; index += 1) sum += samples[index] * samples[index];
  return Math.sqrt(sum / Math.max(1, end - start));
}

// The part of the recording from the first speech frame to the last, with MARGIN_SECONDS either
// side. A recording with no frame loud enough comes back whole: deciding there was no speech is
// Whisper's job, and the dialog then says it heard nothing.
export function trimSilence(samples, sampleRate) {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const count = Math.ceil(samples.length / frame);
  const loudness = Array.from({ length: count }, (_, index) => frameLoudness(samples, index * frame, Math.min(samples.length, (index + 1) * frame)));
  const threshold = Math.max(SILENCE_FLOOR, Math.max(0, ...loudness) * SPEECH_SHARE);
  const first = loudness.findIndex(value => value >= threshold);
  if (first < 0) return samples;
  const last = loudness.findLastIndex(value => value >= threshold);
  const margin = Math.round(sampleRate * MARGIN_SECONDS);
  const start = Math.max(0, first * frame - margin);
  const end = Math.min(samples.length, (last + 1) * frame + margin);
  return start === 0 && end === samples.length ? samples : samples.slice(start, end);
}

// The samples scaled so the loudest reaches PEAK_TARGET, by at most MAX_GAIN; a recording already
// that loud, or silent, is returned as it is.
export function normalizePeak(samples) {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  if (peak === 0 || peak >= PEAK_TARGET) return samples;
  const gain = Math.min(MAX_GAIN, PEAK_TARGET / peak);
  return samples.map(sample => sample * gain);
}

export function prepareSpeech(samples, sampleRate) {
  return normalizePeak(trimSilence(samples, sampleRate));
}
