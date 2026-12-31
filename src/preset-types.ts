import type { PhraseAnalysisRef } from './phrase-analysis.js';
/**
 * TypeScript types mirroring the Rust preset system.
 *
 * These types define the JSON schema for preset descriptors,
 * catalog entries, and the library index.
 */

import type { InstrumentFallback } from './prepare-presets.js';

// ── Preset Descriptor ────────────────────────────────────

export type PresetCategory = 'synth' | 'sampler' | 'effect' | 'composite';

export interface PresetDescriptor {
    format: string;            // "songwalker-preset"
    version: number;           // 1
    name: string;
    category: PresetCategory;
    tags: string[];
    metadata?: PresetMetadata;
    tuning?: TuningInfo;
    maxVoices?: number;        // Per-preset voice limit (default: 64)
    node: PresetNode;
    graph?: PresetNode;
    fallback?: InstrumentFallback;
    kitVoices?: KitVoice[];
    /** Optional effects used by live preset audition. Songs set their own track effects. */
    auditionEffects?: AuditionEffect[];
}

export type AuditionEffect =
    | { Delay: { seconds: number; feedback: number; mix: number } }
    | { Reverb: { room_size: number; damping: number; mix: number } };

export interface KitVoice {
    id: string;
    note: number;
    label?: string;
    alias?: string;
}

export interface PresetMetadata {
    description?: string;
    author?: string;
    license?: string;
    gmProgram?: number;
    gmCategory?: string;
    source?: string;
    originalFile?: string;
}

export interface TuningInfo {
    a4Frequency: number;
    description?: string;
}

// ── Preset Nodes ─────────────────────────────────────────

export type PresetNode =
    | { type: 'oscillator'; config: OscillatorConfig }
    | { type: 'sampler'; config: SamplerConfig }
    | { type: 'effect'; effectType: string; params: Record<string, number> }
    | { type: 'composite'; mode: CompositeMode; children: PresetNode[]; mixLevels?: number[]; splitPoints?: number[]; config?: { mixLevels?: number[]; splitPoints?: number[] } };

export type WaveformType = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'additive';

export type ModulationEnvelope = ADSRConfig & { depth: number };

export interface OscillatorConfig {
    waveform: WaveformType;
    partials?: number[];
    brightness?: number;
    cutoff?: number;
    resonance?: number;
    cutoff_envelope?: ModulationEnvelope;
    pitch_envelope?: ModulationEnvelope;
    glide?: number;
    mod_wheel_cutoff?: number;
    unison_detune?: number;
    lowpass?: number;
    highpass?: number;
    tremolo_rate?: number;
    tremolo_depth?: number;
    vibrato_depth?: number;
    filter_motion?: number;
    envelope?: ADSRConfig;
    detune?: number;
    mixer?: number;
}

export type CompositeMode = 'layer' | 'split' | 'chain';

// ── Sampler Config ───────────────────────────────────────

export interface PhraseSettings {
    polyphony: number;
    slideMs: number;
    restartOnNote: boolean;
    loopSource: boolean;
    /** Omitted by older presets to retain their original correction behavior. */
    autoTune?: 'off' | 'halfStep' | 'quarterStep';
    pitchOffsetCents?: number;
    retuneMs?: number;
    unpitchedRoot?: number;
    correction: number;
    expression: number;
    tuning: number;
    unvoicedGain: number;
    speed: number;
    attackMs: number;
    releaseMs: number;
    velocityResponse: number;
    overlapSlide: boolean;
    followSourceClock?: boolean;
    reviewBends?: Array<{ start: number; end: number }>;
}

export interface PhrasePlayback {
    version: 1;
    analysis?: PhraseAnalysisRef;
    contour: Array<{ at: number; hz: number; referenceHz?: number }>;
    config: PhraseSettings;
}

export interface SamplerConfig {
    playbackMode?: 'classic' | 'phrase';
    phrase?: PhrasePlayback;
    zones: SampleZone[];
    oneShot?: boolean;
    isDrumKit?: boolean;
    defaultEnvelope?: ADSRConfig;
    envelope?: ADSRConfig;
}

export interface SampleZone {
    keyRange?: KeyRange;
    velocityRange?: VelocityRange;
    pitch: ZonePitch;
    audio: AudioReference;
    sampleRate: number;
    loopPoints?: LoopPoints;
    /** Alias used in preset.json files on disk */
    loop?: LoopPoints;
}

export interface KeyRange {
    low: number;   // MIDI 0-127
    high: number;
}

export interface VelocityRange {
    low: number;
    high: number;
}

export interface ZonePitch {
    rootNote: number;     // MIDI 0-127
    fineTuneCents: number;
    fixedPitch?: boolean;
}

export interface LoopPoints {
    start: number;    // sample index
    end: number;
}

export type AudioReference =
    | { type: 'external'; path?: string; url?: string; sha256?: string; codec?: AudioCodec }
    | { type: 'verified-sample'; origins: string[]; bytes: number; sha256: string; codec: AudioCodec }
    | { type: 'contentAddressed'; sha256: string; codec: AudioCodec }
    | { type: 'inlineFile'; data: string; codec: AudioCodec }       // base64
    | { type: 'inlinePcm'; data: string; sampleRate: number }       // base64
    | { type: 'archive'; archive: string; entry: string; codec?: AudioCodec };  // ZIP archive

export type AudioCodec = 'wav' | 'mp3' | 'ogg' | 'flac';

// ── Envelope ─────────────────────────────────────────────

export interface ADSRConfig {
    attack: number;
    decay: number;
    sustain: number;
    release: number;
}

// ── Generic Index ────────────────────────────────────────

/**
 * A generic index file that can contain preset references and/or
 * links to other indexes (sub-indexes). Any index file can serve
 * as a standalone entry point.
 */
export interface PresetIndex {
    format: 'songwalker-index';
    version: number;           // Currently 1
    name: string;              // Human-readable name
    description?: string;
    entries: IndexEntry[];
}

/**
 * Each entry is either a preset reference or a link to another index.
 * Discriminated union on `type`.
 */
export type IndexEntry = PresetEntry | SubIndexEntry;

/** A reference to a preset.json file */
export interface PresetEntry {
    type: 'preset';
    name: string;
    path: string;              // Relative path to preset.json
    category: PresetCategory;
    tags: string[];
    gmProgram?: number;
    zoneCount?: number;
    keyRange?: KeyRange;
}

/** A link to another index file (e.g., a source library) */
export interface SubIndexEntry {
    type: 'index';
    name: string;
    path: string;              // Relative path to sub-index.json
    description?: string;
    presetCount?: number;
    /** Number of instruments / presets in this sub-index (alias for presetCount) */
    instrumentCount?: number;
    /** Whether this sub-index contains drum-kit presets */
    hasDrumKit?: boolean;
    /** Tags describing the contents */
    tags?: string[];
    /** Song names associated with this sub-index (e.g., SNES game songs) */
    songs?: string[];
}

// ── Legacy compat alias (to be removed) ──────────────────
/** @deprecated Use PresetIndex */
export type LibraryIndex = PresetIndex;
/** @deprecated Use PresetEntry */
export type CatalogEntry = PresetEntry;
