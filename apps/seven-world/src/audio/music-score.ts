/**
 * Original MOBA Theme Composition: "Rift of Tides" (裂潮之境)
 * Key: D Dorian / D Natural Minor | Tempo: 90 BPM | Meter: 4/4 | Length: 48 bars = 128.000s
 *
 * Structure (A-B-C-D-E):
 *  - A. Intro            (Bars  0– 7,  0.0s–21.3s): D pedal strings, ethereal choir, harp, bells, solo flute motif
 *  - B. Main Theme       (Bars  8–23, 21.3s–64.0s): Heroic French horn & cello melody -> violin octave soar + timpani
 *  - C. Development      (Bars 24–35, 64.0s–96.0s): Tension harmonies (Gm9–Dm/F–Ebmaj7–A7–Bbmaj7–C–Dm9), spiccato & brass
 *  - D. Ambient Break    (Bars 36–43, 96.0s–117.3s): Breathable bed for gameplay SFX (harp, choir whisper, flute echo)
 *  - E. Loop Transition  (Bars 44–47, 117.3s–128.0s): Gm7 -> Asus4 -> A7 -> Dsus2 seamless return into Bar 0
 */

export type MusicStemId = 'normal' | 'tension' | 'combat' | 'intense';

export type InstrumentId =
  | 'strings_pad'
  | 'violin_lead'
  | 'cello_bass'
  | 'spiccato'
  | 'horn'
  | 'trombone'
  | 'choir'
  | 'harp'
  | 'flute'
  | 'timpani'
  | 'war_drum'
  | 'bell';

export interface ScoreNote {
  readonly instrument: InstrumentId;
  readonly stem: MusicStemId;
  readonly midi: number;
  readonly startBeat: number;
  readonly durationBeats: number;
  readonly velocity: number;
  readonly pan: number;
}

export const THEME_BPM = 90;
export const THEME_BEATS_PER_BAR = 4;
export const THEME_TOTAL_BARS = 48;
export const THEME_TOTAL_BEATS = THEME_TOTAL_BARS * THEME_BEATS_PER_BAR;
export const THEME_DURATION_SEC = (THEME_TOTAL_BEATS / THEME_BPM) * 60; // Exact 128.0s

export const THEME_SECTIONS: readonly {
  readonly id: 'A' | 'B' | 'C' | 'D' | 'E';
  readonly label: string;
  readonly startBar: number;
  readonly endBar: number;
}[] = [
  { id: 'A', label: 'Intro', startBar: 0, endBar: 8 },
  { id: 'B', label: 'Main Theme', startBar: 8, endBar: 24 },
  { id: 'C', label: 'Development', startBar: 24, endBar: 36 },
  { id: 'D', label: 'Ambient Break', startBar: 36, endBar: 44 },
  { id: 'E', label: 'Loop Transition', startBar: 44, endBar: 48 },
];

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface ChordBar {
  readonly bass: number;
  readonly pad: readonly number[];
  readonly arp: readonly number[];
}

const D_MIN: ChordBar = { bass: 38, pad: [50, 57, 62, 65], arp: [62, 69, 74, 77, 74, 69, 65, 62] };
const D_SUS2: ChordBar = { bass: 38, pad: [50, 57, 62, 64], arp: [62, 64, 69, 74, 76, 74, 69, 64] };
const BB_MAJ7: ChordBar = {
  bass: 34,
  pad: [46, 53, 57, 62],
  arp: [58, 62, 65, 69, 74, 69, 65, 62],
};
const C_MAJ: ChordBar = { bass: 36, pad: [48, 55, 60, 64], arp: [60, 64, 67, 72, 76, 72, 67, 64] };
const F_MAJ: ChordBar = { bass: 41, pad: [48, 53, 57, 65], arp: [57, 60, 65, 69, 72, 69, 65, 60] };
const G_MIN9: ChordBar = { bass: 43, pad: [50, 55, 58, 65], arp: [58, 62, 65, 69, 74, 69, 65, 62] };
const A_MIN7: ChordBar = { bass: 45, pad: [48, 52, 55, 64], arp: [60, 64, 67, 72, 76, 72, 67, 64] };
const A_SUS4: ChordBar = { bass: 45, pad: [50, 57, 62, 64], arp: [62, 64, 69, 74, 76, 74, 69, 64] };
const A_DOM7: ChordBar = { bass: 45, pad: [49, 55, 57, 64], arp: [61, 64, 67, 69, 73, 69, 67, 64] };
const EB_MAJ7: ChordBar = {
  bass: 39,
  pad: [50, 55, 58, 62],
  arp: [58, 62, 67, 70, 74, 70, 67, 62],
};

const PROGRESSION: readonly ChordBar[] = [
  // A. Intro (0..7)
  D_SUS2,
  D_SUS2,
  BB_MAJ7,
  C_MAJ,
  D_MIN,
  BB_MAJ7,
  G_MIN9,
  A_SUS4,
  // B1. Main Theme Statement (8..15)
  D_MIN,
  BB_MAJ7,
  C_MAJ,
  D_MIN,
  F_MAJ,
  C_MAJ,
  G_MIN9,
  A_DOM7,
  // B2. Main Theme Soar (16..23)
  D_MIN,
  BB_MAJ7,
  C_MAJ,
  A_MIN7,
  BB_MAJ7,
  F_MAJ,
  G_MIN9,
  A_DOM7,
  // C. Development (24..35)
  G_MIN9,
  D_MIN,
  EB_MAJ7,
  A_DOM7,
  BB_MAJ7,
  C_MAJ,
  D_MIN,
  D_MIN,
  G_MIN9,
  EB_MAJ7,
  A_SUS4,
  A_DOM7,
  // D. Ambient Break (36..43)
  D_SUS2,
  BB_MAJ7,
  F_MAJ,
  C_MAJ,
  D_MIN,
  G_MIN9,
  BB_MAJ7,
  C_MAJ,
  // E. Loop Transition (44..47)
  G_MIN9,
  A_SUS4,
  A_DOM7,
  D_SUS2,
];

function pushMelody(
  notes: ScoreNote[],
  instrument: InstrumentId,
  stem: MusicStemId,
  phrases: readonly (readonly [number, number, number, number])[], // [startBeat, midi, dur, vel]
  pan: number,
): void {
  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i];
    if (!p) continue;
    notes.push({
      instrument,
      stem,
      startBeat: p[0],
      midi: p[1],
      durationBeats: p[2],
      velocity: p[3],
      pan,
    });
  }
}

export function buildThemeScore(): ScoreNote[] {
  const notes: ScoreNote[] = [];

  for (let bar = 0; bar < THEME_TOTAL_BARS; bar++) {
    const chord = PROGRESSION[bar] ?? D_MIN;
    const b0 = bar * 4;
    const isIntro = bar < 8;
    const isB1 = bar >= 8 && bar < 16;
    const isB2 = bar >= 16 && bar < 24;
    const isDev = bar >= 24 && bar < 36;
    const isBreak = bar >= 36 && bar < 44;

    // 1. Normal bed: warm strings pad + cello root pedal
    const padVel = isBreak ? 0.34 : isIntro ? 0.36 : isDev ? 0.56 : 0.48;
    for (let k = 0; k < chord.pad.length; k++) {
      const m = chord.pad[k];
      if (m === undefined) continue;
      notes.push({
        instrument: 'strings_pad',
        stem: 'normal',
        midi: m,
        startBeat: b0,
        durationBeats: 4.18,
        velocity: padVel,
        pan: -0.45 + k * 0.3,
      });
    }
    notes.push({
      instrument: 'cello_bass',
      stem: 'normal',
      midi: chord.bass,
      startBeat: b0,
      durationBeats: 4.1,
      velocity: isBreak ? 0.42 : 0.56,
      pan: -0.18,
    });

    // 2. Harp arpeggios (ethereal movement in Intro, Theme B1, Break & Loop)
    if (isIntro || isB1 || isBreak || bar >= 44) {
      const step = isIntro || isBreak ? 1.0 : 0.5;
      const count = Math.floor(4 / step);
      for (let i = 0; i < count; i++) {
        const midi = chord.arp[i % chord.arp.length] ?? 62;
        notes.push({
          instrument: 'harp',
          stem: 'normal',
          midi,
          startBeat: b0 + i * step,
          durationBeats: step * 2.2,
          velocity: isBreak ? 0.34 : isIntro ? 0.32 : 0.28,
          pan: -0.35 + (i % 4) * 0.24,
        });
      }
    }

    // 3. Ethereal Choir (Intro swells, B2 soar, Dev peaks, D whisper)
    if (bar % 2 === 0 && (isIntro || isB2 || isDev || isBreak)) {
      const stem: MusicStemId = isDev || isB2 ? 'intense' : 'normal';
      const vel = isBreak ? 0.22 : isIntro ? 0.26 : 0.42;
      for (let k = 1; k < Math.min(3, chord.pad.length); k++) {
        const padMidi = chord.pad[k];
        if (padMidi === undefined) continue;
        notes.push({
          instrument: 'choir',
          stem,
          midi: padMidi + 12,
          startBeat: b0,
          durationBeats: 8.2,
          velocity: vel,
          pan: k === 1 ? -0.3 : 0.3,
        });
      }
    }

    // 4. Tension stem: rhythmic low-string spiccato ostinato (8th notes)
    if (!isBreak) {
      const activeVel = isIntro ? 0.24 : isDev ? 0.56 : 0.42;
      for (let e = 0; e < 8; e++) {
        const accent = e === 0 || e === 3 || e === 6 ? 1.0 : 0.68;
        const octave = e === 3 ? 12 : e === 6 ? 7 : 0;
        notes.push({
          instrument: 'spiccato',
          stem: 'tension',
          midi: chord.bass + 12 + octave,
          startBeat: b0 + e * 0.5,
          durationBeats: 0.36,
          velocity: activeVel * accent,
          pan: -0.25 + (e % 2) * 0.14,
        });
      }
    }

    // 5. Combat stem: timpani + war drums + low trombone swells
    if (!isBreak) {
      const hitVel = isDev ? 0.68 : isB2 ? 0.6 : isB1 ? 0.48 : 0.34;
      notes.push({
        instrument: 'timpani',
        stem: 'combat',
        midi: chord.bass,
        startBeat: b0,
        durationBeats: 1.4,
        velocity: hitVel,
        pan: -0.22,
      });
      if (isB2 || isDev) {
        notes.push({
          instrument: 'war_drum',
          stem: 'combat',
          midi: 40,
          startBeat: b0 + 1.5,
          durationBeats: 0.45,
          velocity: hitVel * 0.72,
          pan: 0.18,
        });
        notes.push({
          instrument: 'war_drum',
          stem: 'combat',
          midi: 38,
          startBeat: b0 + 2.5,
          durationBeats: 0.5,
          velocity: hitVel * 0.85,
          pan: -0.1,
        });
        notes.push({
          instrument: 'trombone',
          stem: 'combat',
          midi: chord.bass + 12,
          startBeat: b0,
          durationBeats: 3.6,
          velocity: isDev ? 0.52 : 0.42,
          pan: 0.32,
        });
      }
    }

    // 6. Intense stem: doubled octave war drums on syncopated accents
    if (isB2 || isDev) {
      for (const offset of [0, 1, 2, 3, 3.5]) {
        notes.push({
          instrument: 'war_drum',
          stem: 'intense',
          midi: offset === 3.5 ? 43 : 36,
          startBeat: b0 + offset,
          durationBeats: 0.38,
          velocity: offset === 0 ? 0.68 : offset === 3.5 ? 0.52 : 0.42,
          pan: offset % 2 === 0 ? -0.2 : 0.25,
        });
      }
    }
  }

  // Tubular bells anchoring key structural downbeats
  for (const [bar, midi, vel] of [
    [0, 62, 0.32],
    [8, 69, 0.36],
    [16, 74, 0.42],
    [24, 67, 0.4],
    [36, 62, 0.3],
    [44, 69, 0.28],
  ] as const) {
    notes.push({
      instrument: 'bell',
      stem: bar === 24 ? 'tension' : 'normal',
      midi,
      startBeat: bar * 4,
      durationBeats: 6.5,
      velocity: vel,
      pan: 0.42,
    });
  }

  // Section A — Intro solo flute motif (mysterious rising D Dorian call)
  pushMelody(
    notes,
    'flute',
    'normal',
    [
      [8, 69, 2.0, 0.42],
      [10, 72, 1.0, 0.38],
      [11, 74, 2.5, 0.46],
      [16, 76, 1.5, 0.42],
      [17.5, 74, 1.0, 0.38],
      [18.5, 72, 1.5, 0.38],
      [20, 69, 3.0, 0.44],
      [24, 67, 1.5, 0.38],
      [26, 69, 2.0, 0.4],
      [28, 72, 1.5, 0.36],
      [30, 69, 2.0, 0.34],
    ],
    -0.22,
  );

  // Section B1 — Original Main Theme on French Horn (Bars 8–15, beats 32–63)
  const mainThemeHorn: readonly [number, number, number, number][] = [
    // Phrase 1 (D -> A -> G -> F -> E -> D)
    [32, 62, 1.5, 0.66],
    [33.5, 69, 1.5, 0.72],
    [35, 67, 1.0, 0.62],
    [36, 65, 2.0, 0.64],
    [38, 64, 1.0, 0.58],
    [39, 62, 1.0, 0.6],
    [40, 60, 1.5, 0.62],
    [41.5, 64, 1.0, 0.64],
    [42.5, 67, 1.5, 0.68],
    [44, 69, 3.2, 0.74],
    // Phrase 2 (answer climbing higher)
    [48, 65, 1.5, 0.66],
    [49.5, 69, 1.0, 0.68],
    [50.5, 72, 1.5, 0.74],
    [52, 74, 2.0, 0.76],
    [54, 72, 1.0, 0.66],
    [55, 67, 1.0, 0.64],
    [56, 69, 1.5, 0.68],
    [57.5, 67, 1.0, 0.64],
    [58.5, 65, 1.5, 0.66],
    [60, 64, 3.4, 0.68],
  ];
  pushMelody(notes, 'horn', 'normal', mainThemeHorn, 0.16);

  // Section B2 — Soaring Violin Lead doubling Main Theme an octave above + horn power
  const mainThemeViolin: readonly [number, number, number, number][] = mainThemeHorn.map((p) => [
    p[0] + 32,
    p[1] + 12,
    p[2],
    Math.min(0.84, p[3] + 0.08),
  ]);
  pushMelody(notes, 'violin_lead', 'normal', mainThemeViolin, -0.26);
  pushMelody(
    notes,
    'horn',
    'combat',
    mainThemeHorn.map((p) => [p[0] + 32, p[1], p[2], p[3]]),
    0.22,
  );

  // Section C — Dramatic Development Theme (Bars 24–35, beats 96–143)
  pushMelody(
    notes,
    'horn',
    'tension',
    [
      [96, 67, 1.5, 0.7],
      [97.5, 70, 1.5, 0.74],
      [99, 74, 1.0, 0.78],
      [100, 72, 2.0, 0.74],
      [102, 69, 2.0, 0.68],
      [104, 70, 1.5, 0.72],
      [105.5, 67, 1.0, 0.68],
      [106.5, 63, 1.5, 0.7],
      [108, 69, 3.2, 0.78],
      [112, 70, 1.5, 0.74],
      [113.5, 74, 1.5, 0.78],
      [115, 77, 1.0, 0.82],
      [116, 76, 2.0, 0.78],
      [118, 72, 2.0, 0.74],
      [120, 74, 3.6, 0.84],
      [128, 70, 1.5, 0.72],
      [129.5, 74, 1.5, 0.76],
      [131, 75, 1.0, 0.78],
      [132, 74, 2.0, 0.76],
      [134, 70, 2.0, 0.7],
      [136, 69, 3.5, 0.78],
      [140, 69, 3.6, 0.82],
    ],
    0.12,
  );
  pushMelody(
    notes,
    'violin_lead',
    'intense',
    [
      [112, 82, 1.5, 0.7],
      [113.5, 81, 1.5, 0.68],
      [115, 79, 1.0, 0.72],
      [116, 77, 2.0, 0.7],
      [118, 76, 2.0, 0.68],
      [120, 74, 3.8, 0.76],
      [128, 79, 2.0, 0.68],
      [130, 82, 2.0, 0.74],
      [132, 81, 2.0, 0.72],
      [134, 79, 2.0, 0.7],
      [136, 81, 3.6, 0.76],
      [140, 79, 1.8, 0.72],
      [141.8, 81, 2.0, 0.78],
    ],
    -0.28,
  );

  // Section D — Ambient Break Flute Echo (Bars 36–43, beats 144–175)
  pushMelody(
    notes,
    'flute',
    'normal',
    [
      [146, 74, 2.5, 0.36],
      [149, 72, 1.5, 0.32],
      [151, 69, 3.0, 0.34],
      [158, 77, 2.0, 0.34],
      [160, 76, 2.0, 0.32],
      [162, 72, 3.0, 0.3],
      [168, 69, 2.0, 0.32],
      [170, 70, 2.0, 0.3],
      [172, 67, 3.0, 0.28],
    ],
    -0.18,
  );

  // Section E — Loop Transition Horn Breath into Bar 0 Dsus2 (Bars 44–47, beats 176–191)
  pushMelody(
    notes,
    'horn',
    'normal',
    [
      [176, 67, 2.5, 0.44],
      [180, 69, 3.2, 0.48],
      [184, 64, 2.5, 0.46],
      [188, 62, 3.8, 0.42],
    ],
    0.1,
  );

  return notes;
}

export function buildStingerScore(kind: 'victory' | 'defeat'): {
  durationSec: number;
  notes: ScoreNote[];
} {
  const notes: ScoreNote[] = [];
  if (kind === 'victory') {
    // Triumphant D-major brass fanfare (6.4s)
    const chords: readonly (readonly [number, readonly number[]])[] = [
      [0, [50, 54, 57, 62]],
      [2, [55, 59, 62, 67]],
      [4, [57, 61, 64, 69]],
      [5.5, [50, 54, 57, 62, 66, 74]],
    ];
    for (const [beat, midis] of chords) {
      for (const m of midis) {
        notes.push({
          instrument: 'horn',
          stem: 'normal',
          midi: m,
          startBeat: beat,
          durationBeats: beat === 5.5 ? 4.2 : 1.9,
          velocity: 0.72,
          pan: 0.15,
        });
        notes.push({
          instrument: 'strings_pad',
          stem: 'normal',
          midi: m,
          startBeat: beat,
          durationBeats: beat === 5.5 ? 4.5 : 2.1,
          velocity: 0.56,
          pan: -0.2,
        });
      }
      notes.push({
        instrument: 'timpani',
        stem: 'normal',
        midi: 38,
        startBeat: beat,
        durationBeats: 1.5,
        velocity: 0.75,
        pan: 0,
      });
    }
    pushMelody(
      notes,
      'violin_lead',
      'normal',
      [
        [0, 74, 1.0, 0.72],
        [1, 78, 1.0, 0.76],
        [2, 79, 2.0, 0.78],
        [4, 81, 1.5, 0.82],
        [5.5, 86, 4.0, 0.86],
      ],
      -0.15,
    );
    notes.push({
      instrument: 'bell',
      stem: 'normal',
      midi: 74,
      startBeat: 5.5,
      durationBeats: 4.5,
      velocity: 0.55,
      pan: 0.35,
    });
    return { durationSec: 6.8, notes };
  }
  // Somber D-minor horn & cello lament (6.4s)
  for (const [beat, bass, pad] of [
    [0, 43, [55, 58, 62]],
    [3, 41, [53, 57, 60]],
    [5.5, 38, [50, 53, 57, 62]],
  ] as const) {
    notes.push({
      instrument: 'cello_bass',
      stem: 'normal',
      midi: bass,
      startBeat: beat,
      durationBeats: 3.4,
      velocity: 0.62,
      pan: -0.1,
    });
    for (const m of pad) {
      notes.push({
        instrument: 'strings_pad',
        stem: 'normal',
        midi: m,
        startBeat: beat,
        durationBeats: beat === 5.5 ? 4.5 : 3.2,
        velocity: 0.5,
        pan: 0.1,
      });
    }
  }
  pushMelody(
    notes,
    'horn',
    'normal',
    [
      [0, 67, 2.6, 0.58],
      [3, 65, 2.2, 0.52],
      [5.5, 62, 4.2, 0.46],
    ],
    0.18,
  );
  notes.push({
    instrument: 'timpani',
    stem: 'normal',
    midi: 38,
    startBeat: 5.5,
    durationBeats: 3.2,
    velocity: 0.52,
    pan: 0,
  });
  return { durationSec: 6.8, notes };
}
