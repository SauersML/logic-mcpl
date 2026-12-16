/** Logic's own audio effects. The menu is as printed from an effect slot of Logic 13.0.1 on 16 December 2026, by its folders. */
import type { Instrument } from './instruments.js';

const MENU: Record<string, string[]> = {
  'Amps and Pedals': ['Amp Designer', 'Bass Amp Designer', 'Pedalboard'],
  'Amps and Pedals > Stompboxes > Delay': ['Blue Echo', 'Spring Box', 'Tie Dye Delay', 'Tru-Tape Delay'],
  'Amps and Pedals > Stompboxes > Distortion': ['Candy Fuzz', 'Double Dragon', 'Fuzz Machine', 'Grinder', 'Grit', 'Happy Face Fuzz', 'Hi-Drive',
    'Monster Fuzz', 'OctaFuzz', 'Rawk! Distortion', 'Tube Burner', 'Vintage Drive'],
  'Amps and Pedals > Stompboxes > Dynamics': ['Squash Compressor'],
  'Amps and Pedals > Stompboxes > Filter': ['Auto-Funk', 'Classic Wah', 'Graphic EQ', 'Modern Wah'],
  'Amps and Pedals > Stompboxes > Modulation': ['Flange Factory', 'Heavenly Chorus', 'Phase Tripper', 'Phaze 2', 'Retro Chorus', 'Robo Flanger',
    'Roswell Ringer', 'Roto Phase', 'Spin Box', 'The Vibe', 'Total Tremolo', 'Trem-O-Tone'],
  'Amps and Pedals > Stompboxes > Pitch': ['Dr. Octave', 'Wham'],
  'Delay': ['Delay Designer', 'Echo', 'Sample Delay', 'Stereo Delay', 'Tape Delay'],
  'Distortion': ['Bitcrusher', 'ChromaGlow', 'Clip Distortion', 'Distortion', 'Distortion II', 'Overdrive', 'Phase Distortion'],
  'Dynamics': ['Adaptive Limiter', 'Compressor', 'DeEsser 2', 'Enveloper', 'Expander', 'Limiter', 'Multipressor', 'Noise Gate'],
  'EQ': ['Channel EQ', 'Linear Phase EQ', 'Match EQ', 'Single Band EQ'],
  'EQ > Vintage EQ Collection': ['Vintage Console EQ', 'Vintage Graphic EQ', 'Vintage Tube EQ'],
  'Filter': ['AutoFilter', 'EVOC 20 Filterbank', 'EVOC 20 TrackOscillator', 'Fuzz-Wah', 'Spectral Gate'],
  'Imaging': ['Binaural Post-Processing', 'Direction Mixer', 'Stereo Spread'],
  'Metering': ['BPM Counter', 'Correlation Meter', 'Level Meter', 'Loudness Meter', 'MultiMeter', 'Tuner'],
  'Modulation': ['Chorus', 'Ensemble', 'Flanger', 'Microphaser', 'Modulation Delay', 'Phaser', 'Ringshifter', 'Rotor Cabinet', 'Scanner Vibrato',
    'Spreader', 'Tremolo'],
  'Multi Effects': ['Beat Breaker', 'Phat FX', 'Remix FX', 'Step FX'],
  'Pitch': ['Pitch Correction', 'Pitch Shifter', 'Vocal Transformer'],
  'Reverb': ['ChromaVerb', 'EnVerb', 'Quantec Room Simulator', 'SilverVerb', 'Space Designer'],
  'Specialized': ['Exciter', 'SubBass'],
  'Utility': ['Auto Sampler', 'Gain', 'I/O', 'Test Oscillator'],
};

/** Described like instruments, because a slot, its menu and its settings are the same. The settings of an effect are kept under its name. */
export const EFFECTS: Instrument[] = Object.entries(MENU).flatMap(([menu, names]) => names.map((name) => ({ name, menu })));
