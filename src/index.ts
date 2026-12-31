/**
 * songwalker-js — SongWalker player and preset loader for the browser.
 *
 * Main entry point — exports player, preset loader, and WASM bindings.
 */

// ── Preset Types ─────────────────────────────────────────
export type {
    PresetCategory,
    PresetDescriptor,
    PresetMetadata,
    TuningInfo,
    PresetNode,
    WaveformType,
    OscillatorConfig,
    CompositeMode,
    SamplerConfig,
    SampleZone,
    KeyRange,
    VelocityRange,
    ZonePitch,
    LoopPoints,
    AudioReference,
    AudioCodec,
    ADSRConfig,
    PresetIndex,
    IndexEntry,
    PresetEntry,
    SubIndexEntry,
    LibraryIndex,
    CatalogEntry,
} from './preset-types.js';
export type { PhrasePlayback, PhraseSettings } from './preset-types.js';

// ── Preset Loader ────────────────────────────────────────
export {
    PresetLoader,
    type LoadedLibrary,
    type LoadedSubIndex,
    type SearchOptions,
    type LibraryInfo,
} from './preset-loader.js';

export { SongPresetPreparation } from './prepare-presets.js';
export { prepareChipRenders, inspectChipFile, type ChipSettings, type ChipFileReader } from './prepare-chips.js';
export type {
    InstrumentFallback,
    PreparedSongPresets,
    PresetLoadFallback,
    PreparePresetOptions,
    PresetSubstitution,
} from './prepare-presets.js';
export type { SampleLibrary } from './sample-assets.js';

// ── Preset Browser UI ────────────────────────────────────
export { PresetBrowser } from './preset-browser.js';

export { openSongArchive, OpenSongArchive, SONG_ARCHIVE_LIMIT, type SongArchiveManifest } from './song-archive.js';

// ── Fullscreen ───────────────────────────────────────────
export { setupFullscreen } from './fullscreen.js';

// ── Player ───────────────────────────────────────────────
export {
    SongPlayer,
    type PlayerState,
    type OnStateChange,
    type SongMonitorMix,
    type SongPlaybackOptions,
} from './player.js';

// ── WASM Bindings ────────────────────────────────────────
export {
    compile_song,
    inspect_song,
    inspect_song_package,
    SongArchiveBuilder,
    SongDocument,
    NoteMove,
    SongStream,
    core_version,
    instrument_editor_schema,
    validate_instrument_editor,
    render_song_samples,
    analyze_sample_pitch,
    quality_wav,
    import_midi_file,
    export_midi_file,
    ExportedMidi,
    render_song_samples_with_presets,
    render_song_wav,
    render_song_wav_with_presets,
    render_single_note,
    get_instrument_at_cursor,
    supports_single_timing_model,
    supports_vocal_instrument,
    supports_chip_instrument,
    chip_provide_file,
    chip_register_pcm,
    chip_cache_key,
    chip_inspect,
    chip_prepare,
    initSync,
    default as initWasm,
} from './wasm/songwalker_core.js';

export type {
    InitInput,
    InitOutput,
    SyncInitInput,
} from './wasm/songwalker_core.js';

export { kitPitch, kitVoices, suggestKitAliases, previewKitUpgrade, validateKitBindings, type KitAlias, type KitBinding } from "./kit-voices.js";

export { NOTE_CONFIDENCE_THRESHOLD, packPhraseAnalysis, unpackPhraseAnalysis, type PhraseAnalysis, type PhraseAnalysisRef, type StoredPhraseAnalysis, type DetectedNote } from './phrase-analysis.js';
