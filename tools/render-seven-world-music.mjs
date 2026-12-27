/* global Buffer, performance */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  THEME_BPM,
  THEME_DURATION_SEC,
  THEME_SECTIONS,
} from '../apps/seven-world/src/audio/music-score.ts';
import { renderThemeStem, renderThemeStinger } from '../apps/seven-world/src/audio/music-synth.ts';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(rootDir, 'apps', 'seven-world', 'public', 'audio');
fs.mkdirSync(outDir, { recursive: true });

const SAMPLE_RATE = 44100;

function writeWav16Stereo(filePath, left, right, sampleRate) {
  const numSamples = left.length;
  const numChannels = 2;
  const bytesPerSample = 2;
  const dataSize = numSamples * numChannels * bytesPerSample;
  const buf = Buffer.allocUnsafe(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28);
  buf.writeUInt16LE(numChannels * bytesPerSample, 32);
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  let clipped = 0;
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i] ?? 0));
    const r = Math.max(-1, Math.min(1, right[i] ?? 0));
    if (Math.abs(l) >= 0.9999 || Math.abs(r) >= 0.9999) clipped++;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  fs.writeFileSync(filePath, buf);
  const rms = Math.sqrt(sumSq / Math.max(1, numSamples));
  return {
    bytes: buf.length,
    mib: buf.length / (1024 * 1024),
    peakDb: 20 * Math.log10(Math.max(1e-6, peak)),
    rmsDb: 20 * Math.log10(Math.max(1e-6, rms)),
    clipped,
  };
}

function measureSectionRmsDb(left, right, startSec, endSec, sr) {
  const s0 = Math.max(0, Math.floor(startSec * sr));
  const s1 = Math.min(left.length, Math.floor(endSec * sr));
  let sumSq = 0;
  const n = Math.max(1, s1 - s0);
  for (let i = s0; i < s1; i++) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    sumSq += (l * l + r * r) * 0.5;
  }
  return 20 * Math.log10(Math.max(1e-6, Math.sqrt(sumSq / n)));
}

const t0 = performance.now();
console.log(
  `Rendering "Rift of Tides" (${THEME_BPM} BPM, ${THEME_DURATION_SEC.toFixed(1)}s @ ${SAMPLE_RATE} Hz stereo)...`,
);

const master = renderThemeStem('all', SAMPLE_RATE);
const masterPath = path.join(outDir, 'seven-world-theme-master.wav');
const masterStats = writeWav16Stereo(masterPath, master.left, master.right, SAMPLE_RATE);

const lastIdx = master.left.length - 1;
const wrapDeltaL = Math.abs((master.left[0] ?? 0) - (master.left[lastIdx] ?? 0));
const wrapDeltaR = Math.abs((master.right[0] ?? 0) - (master.right[lastIdx] ?? 0));

console.log(
  `  master: ${masterStats.mib.toFixed(2)} MiB | peak ${masterStats.peakDb.toFixed(2)} dBFS | rms ${masterStats.rmsDb.toFixed(2)} dBFS | clipped ${masterStats.clipped} | loop seam delta L=${wrapDeltaL.toFixed(5)} R=${wrapDeltaR.toFixed(5)}`,
);
const barSec = (4 * 60) / THEME_BPM;
for (const sec of THEME_SECTIONS) {
  const db = measureSectionRmsDb(
    master.left,
    master.right,
    sec.startBar * barSec,
    sec.endBar * barSec,
    SAMPLE_RATE,
  );
  console.log(
    `    Section ${sec.id} (${sec.label}, Bars ${sec.startBar}-${sec.endBar - 1}): RMS ${db.toFixed(2)} dBFS`,
  );
}

for (const kind of ['victory', 'defeat']) {
  const st = renderThemeStinger(kind, SAMPLE_RATE);
  const p = path.join(outDir, `seven-world-${kind}.wav`);
  const s = writeWav16Stereo(p, st.left, st.right, SAMPLE_RATE);
  console.log(
    `  ${kind}: ${st.durationSec.toFixed(1)}s | ${(s.bytes / 1024).toFixed(0)} KB | peak ${s.peakDb.toFixed(2)} dBFS | rms ${s.rmsDb.toFixed(2)} dBFS | clipped ${s.clipped}`,
  );
}

console.log(`Done in ${((performance.now() - t0) / 1000).toFixed(2)}s.`);
