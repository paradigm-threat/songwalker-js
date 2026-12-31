/* tslint:disable */
/* eslint-disable */

export class ExportedMidi {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    bytes(): Uint8Array;
    warnings(): string[];
}

export class MidiPhrase {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    note_off(key: number): void;
    note_on(key: number, velocity: number): void;
    render(frames: number): Float32Array;
    readonly sounding: boolean;
}

/**
 * Loaded once per instrument selection. Individual notes share its sample buffers.
 */
export class MidiPreset {
    free(): void;
    [Symbol.dispose](): void;
    constructor(name: string, presets: string);
    phrase(rate: number): MidiPhrase | undefined;
    start(pitch: string, velocity: number, tuning_hz: number, rate: number, instrument: string): MidiVoice;
}

/**
 * One held MIDI note, including all of its prepared preset layers.
 */
export class MidiVoice {
    free(): void;
    [Symbol.dispose](): void;
    clear_parameter(name: string): void;
    glide_to(pitch: string, tuning_hz: number): boolean;
    constructor(pitch: string, velocity: number, tuning_hz: number, rate: number, instrument: string);
    release(): void;
    render(frames: number): Float32Array;
    /**
     * Reuse the single synth voice and keep delay/reverb running across a new attack.
     */
    restart_mono_note(pitch: string, velocity: number, tuning_hz: number): boolean;
    set_parameter(name: string, value: number): void;
    readonly finished: boolean;
}

/**
 * The validated document calculates source ranges once. A drag then asks for small patches only.
 */
export class NoteMove {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    exact(delta: number, midi: number): any;
    preview(raw_delta: number, midi: number): any;
    snapped_delta(raw_delta: number): number;
}

/**
 * Browser binding for the same transport used by native hosts.
 */
export class RealtimeSession {
    free(): void;
    [Symbol.dispose](): void;
    activeSong(): string | undefined;
    isFinished(): boolean;
    loadSong(id: string, source: string): void;
    constructor(source: string, sample_rate: number, presets_json: string);
    outputLength(): number;
    playSongIfChanged(key: string): boolean;
    playSong(id: string): boolean;
    position(): number;
    processBlock(frames: number): Float32Array;
    seek(frame: number): void;
    setState(json: string): void;
}

export class SongArchive {
    free(): void;
    [Symbol.dispose](): void;
    file(path: string): Uint8Array;
    manifest_json(): string;
    constructor(bytes: Uint8Array | number[]);
    playback_source(entry_source?: string | null): string;
    source(path: string): string;
}

export class SongArchiveBuilder {
    free(): void;
    [Symbol.dispose](): void;
    append(path: string, data: Uint8Array | number[], reference?: string | null, url?: string | null): void;
    finish(): Uint8Array;
    link(path: string, reference: string, url: string, sha256: string, size: number): void;
    constructor(entry: string);
}

/**
 * The editor projection and playback stream share the same compiled source revision.
 */
export class SongDocument {
    free(): void;
    [Symbol.dispose](): void;
    inspection(): any;
    /**
     * Render the mix with candidate normalization settings, retaining authored effects and assets.
     */
    mastering_stream(sample_rate: number, presets_json: string, gain: number, ceiling?: number | null): SongStream;
    constructor(source: string);
    note_move(event_index: number): NoteMove;
    package_bytes(): Uint8Array;
    quality_export(bytes: Uint8Array | number[], seconds: number): string;
    /**
     * Analyze the full authored mix with the same cursor used for playback.
     */
    quality_render(sample_rate: number, presets_json: string, seconds: number): string;
    quality_score(rules_json: string): string;
    stream(sample_rate: number, presets_json: string): SongStream;
    /**
     * End the schedule at the call boundary and let the same renderer finish its tails.
     */
    stream_with_tail(sample_rate: number, presets_json: string, end_beat: number): SongStream;
    /**
     * Prepare the same source for a track audition that bypasses song.solo.
     */
    without_instrument_solo(): SongDocument;
}

/**
 * Sample-clock transport for the live player. Only bounded stereo blocks cross the WASM boundary.
 */
export class SongStream {
    free(): void;
    [Symbol.dispose](): void;
    adopt_loop_monitor(prepared: SongStream): void;
    clear_live_parameters(): void;
    /**
     * Compile a revised schedule against the same prepared instrument assets.
     */
    edited_document(document: SongDocument): SongStream;
    /**
     * Replay a compiled score without evaluating its source on the receiver.
     */
    static from_package(bytes: Uint8Array | number[], sample_rate: number, presets_json: string): SongStream;
    /**
     * Prepare a checkpoint for a new loop mix without interrupting queued playback.
     */
    monitor_variant(): SongStream;
    constructor(source: string, sample_rate: number, presets_json: string);
    next_mono(frames: number): Float32Array;
    next_stereo(frames: number): Float32Array;
    peak_reduction_db(): number;
    remember_loop_start(): void;
    /**
     * Call between cursors prepared from the same instrument assets.
     */
    reuse_earlier_state(previous: SongStream, frame: number): void;
    seek(frame: number): void;
    seek_step(frame: number, budget: number): boolean;
    set_live_parameter(placements: Uint32Array | number[], name: string, value: number): void;
    set_monitor_mix(audition: boolean, placements: Uint32Array | number[], muted: Uint32Array | number[], backing: number): void;
    /**
     * Optional source-instance readings for the current render cursor.
     */
    spc_voice_peaks(): string;
    readonly bpm: number;
    readonly frames: number;
    readonly position: number;
    readonly tuning_hz: number;
}

/**
 * Return measured Hz, MIDI root, recorded cents offset, and confidence.
 */
export function analyze_sample_pitch(samples: Float32Array | number[], sample_rate: number): Float64Array;

/**
 * Cache key for one chip render after the file digest is known.
 */
export function chip_cache_key(settings_json: string, digest: string, sample_rate: number): string;

/**
 * Voice and sample names from an SPC or NSF snapshot.
 */
export function chip_inspect(bytes: Uint8Array | number[]): any;

/**
 * Prepare a chip render that the core can build without the browser GME module.
 */
export function chip_prepare(settings_json: string, sample_rate: number): string;

/**
 * Hold chip-file bytes so the next stream can read a prepared render.
 */
export function chip_provide_file(name: string, bytes: Uint8Array | number[]): void;

/**
 * Register a browser-rendered stereo chip buffer under its cache key.
 */
export function chip_register_pcm(key: string, left: Float32Array | number[], right: Float32Array | number[], root_hz: number, pitched: boolean, loop_start: number): void;

/**
 * Attach a decoder's 50 Hz SPC voice peaks to its prepared stereo render.
 */
export function chip_register_spc_peaks(key: string, peaks: Float32Array | number[]): void;

/**
 * WASM-exposed: compile `.sw` source into a JSON event list (strict/editor mode).
 * Errors if a note plays before track.instrument is set.
 */
export function compile_song(source: string): any;

/**
 * WASM-exposed: return the songwalker-core version string.
 */
export function core_version(): string;

export function export_midi_file(source: string): ExportedMidi;

/**
 * WASM-exposed: query the compilation state at a given cursor byte offset.
 *
 * Returns a JSON object with the active instrument, BPM, tuning, note length,
 * track name, and beat position at the cursor. Used by the editor to determine
 * which instrument to preview when a piano key is pressed.
 */
export function get_instrument_at_cursor(source: string, cursor_byte_offset: number): any;

/**
 * Standard MIDI File conversion uses the same Rust compiler as playback.
 */
export function import_midi_file(bytes: Uint8Array | number[]): string;

/**
 * Return the validated score and its editable source locations.
 */
export function inspect_song(source: string): any;

/**
 * Read dependencies from a validated score package without running its source.
 */
export function inspect_song_package(bytes: Uint8Array | number[]): any;

export function instrument_editor_schema(template: string): string;

/**
 * Measure local PCM WAV data at its encoded sample rate.
 */
export function quality_wav(bytes: Uint8Array | number[], seconds: number): string;

/**
 * Prepare a meter-aware preview of one note using the ordinary preview renderer.
 */
export function render_note_stream(pitch: string, velocity: number, gate_beats: number, bpm: number, tuning_pitch: number, sample_rate: number, instrument_json: string, presets_json: string): SongStream;

/**
 * WASM-exposed: render a single note to mono f32 PCM samples.
 *
 * Used by the piano keyboard to preview notes with the instrument active
 * at the cursor. Constructs a minimal EventList, renders through the
 * AudioEngine with `EndMode::Release`, and caps at 4 seconds.
 *
 * * `pitch` — note name (e.g. "C4", "A3")
 * * `velocity` — note velocity 0–127
 * * `gate_beats` — audible note duration in beats
 * * `bpm` — tempo for beat→seconds conversion
 * * `tuning_pitch` — A4 reference frequency (e.g. 440.0)
 * * `sample_rate` — output sample rate
 * * `instrument_json` — `InstrumentConfig` serialized as JSON
 * * `presets_json` — optional JSON array of loaded preset data (pass "[]" if none)
 */
export function render_single_note(pitch: string, velocity: number, gate_beats: number, bpm: number, tuning_pitch: number, sample_rate: number, instrument_json: string, presets_json: string): Float32Array;

export function render_song_samples(source: string, sample_rate: number): Float32Array;

export function render_song_samples_with_presets(source: string, sample_rate: number, presets_json: string): Float32Array;

/**
 * Render a finite buffered WAV export for callers that explicitly request it.
 */
export function render_song_wav(source: string, sample_rate: number): Uint8Array;

export function render_song_wav_with_presets(source: string, sample_rate: number, presets_json: string): Uint8Array;

/**
 * Whether this engine can prepare Chip instruments from cached SPC or NSF renders.
 */
export function supports_chip_instrument(): boolean;

/**
 * A reader with this feature uses the single explicit timing grammar.
 */
export function supports_single_timing_model(): boolean;

/**
 * Whether this engine understands quoted voice cues and score-v2 packages.
 */
export function supports_vocal_instrument(): boolean;

export function validate_instrument_editor(template: string, values: string): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_exportedmidi_free: (a: number, b: number) => void;
    readonly __wbg_midiphrase_free: (a: number, b: number) => void;
    readonly __wbg_midipreset_free: (a: number, b: number) => void;
    readonly __wbg_midivoice_free: (a: number, b: number) => void;
    readonly __wbg_notemove_free: (a: number, b: number) => void;
    readonly __wbg_realtimesession_free: (a: number, b: number) => void;
    readonly __wbg_songarchive_free: (a: number, b: number) => void;
    readonly __wbg_songarchivebuilder_free: (a: number, b: number) => void;
    readonly __wbg_songdocument_free: (a: number, b: number) => void;
    readonly __wbg_songstream_free: (a: number, b: number) => void;
    readonly analyze_sample_pitch: (a: number, b: number, c: number) => [number, number];
    readonly chip_cache_key: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly chip_inspect: (a: number, b: number) => [number, number, number];
    readonly chip_prepare: (a: number, b: number, c: number) => [number, number, number, number];
    readonly chip_provide_file: (a: number, b: number, c: number, d: number) => void;
    readonly chip_register_pcm: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number];
    readonly chip_register_spc_peaks: (a: number, b: number, c: number, d: number) => void;
    readonly compile_song: (a: number, b: number) => [number, number, number];
    readonly core_version: () => [number, number];
    readonly export_midi_file: (a: number, b: number) => [number, number, number];
    readonly exportedmidi_bytes: (a: number) => [number, number];
    readonly exportedmidi_warnings: (a: number) => [number, number];
    readonly get_instrument_at_cursor: (a: number, b: number, c: number) => [number, number, number];
    readonly import_midi_file: (a: number, b: number) => [number, number, number, number];
    readonly inspect_song: (a: number, b: number) => [number, number, number];
    readonly inspect_song_package: (a: number, b: number) => [number, number, number];
    readonly instrument_editor_schema: (a: number, b: number) => [number, number, number, number];
    readonly midiphrase_note_off: (a: number, b: number) => void;
    readonly midiphrase_note_on: (a: number, b: number, c: number) => void;
    readonly midiphrase_render: (a: number, b: number) => [number, number];
    readonly midiphrase_sounding: (a: number) => number;
    readonly midipreset_new: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly midipreset_phrase: (a: number, b: number) => [number, number, number];
    readonly midipreset_start: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly midivoice_clear_parameter: (a: number, b: number, c: number) => void;
    readonly midivoice_finished: (a: number) => number;
    readonly midivoice_glide_to: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly midivoice_new: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly midivoice_release: (a: number) => void;
    readonly midivoice_render: (a: number, b: number) => [number, number];
    readonly midivoice_restart_mono_note: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly midivoice_set_parameter: (a: number, b: number, c: number, d: number) => void;
    readonly notemove_exact: (a: number, b: number, c: number) => [number, number, number];
    readonly notemove_preview: (a: number, b: number, c: number) => [number, number, number];
    readonly notemove_snapped_delta: (a: number, b: number) => number;
    readonly quality_wav: (a: number, b: number, c: number) => [number, number, number, number];
    readonly realtimesession_activeSong: (a: number) => [number, number];
    readonly realtimesession_isFinished: (a: number) => number;
    readonly realtimesession_loadSong: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly realtimesession_new: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly realtimesession_outputLength: (a: number) => number;
    readonly realtimesession_playSong: (a: number, b: number, c: number) => number;
    readonly realtimesession_playSongIfChanged: (a: number, b: number, c: number) => number;
    readonly realtimesession_position: (a: number) => number;
    readonly realtimesession_processBlock: (a: number, b: number) => [number, number];
    readonly realtimesession_seek: (a: number, b: number) => void;
    readonly realtimesession_setState: (a: number, b: number, c: number) => [number, number];
    readonly render_note_stream: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number, number];
    readonly render_single_note: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number, number, number];
    readonly render_song_samples: (a: number, b: number, c: number) => [number, number, number, number];
    readonly render_song_samples_with_presets: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly render_song_wav: (a: number, b: number, c: number) => [number, number, number, number];
    readonly render_song_wav_with_presets: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly songarchive_file: (a: number, b: number, c: number) => [number, number, number, number];
    readonly songarchive_manifest_json: (a: number) => [number, number];
    readonly songarchive_new: (a: number, b: number) => [number, number, number];
    readonly songarchive_playback_source: (a: number, b: number, c: number) => [number, number, number, number];
    readonly songarchive_source: (a: number, b: number, c: number) => [number, number, number, number];
    readonly songarchivebuilder_append: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number];
    readonly songarchivebuilder_finish: (a: number) => [number, number, number, number];
    readonly songarchivebuilder_link: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number];
    readonly songarchivebuilder_new: (a: number, b: number) => number;
    readonly songdocument_inspection: (a: number) => [number, number, number];
    readonly songdocument_mastering_stream: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly songdocument_new: (a: number, b: number) => [number, number, number];
    readonly songdocument_note_move: (a: number, b: number) => [number, number, number];
    readonly songdocument_package_bytes: (a: number) => [number, number, number, number];
    readonly songdocument_quality_export: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly songdocument_quality_render: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly songdocument_quality_score: (a: number, b: number, c: number) => [number, number, number, number];
    readonly songdocument_stream: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly songdocument_stream_with_tail: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly songdocument_without_instrument_solo: (a: number) => [number, number, number];
    readonly songstream_adopt_loop_monitor: (a: number, b: number) => void;
    readonly songstream_bpm: (a: number) => number;
    readonly songstream_clear_live_parameters: (a: number) => void;
    readonly songstream_edited_document: (a: number, b: number) => [number, number, number];
    readonly songstream_frames: (a: number) => number;
    readonly songstream_from_package: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly songstream_monitor_variant: (a: number) => number;
    readonly songstream_new: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly songstream_next_mono: (a: number, b: number) => [number, number];
    readonly songstream_next_stereo: (a: number, b: number) => [number, number];
    readonly songstream_peak_reduction_db: (a: number) => number;
    readonly songstream_position: (a: number) => number;
    readonly songstream_remember_loop_start: (a: number) => void;
    readonly songstream_reuse_earlier_state: (a: number, b: number, c: number) => void;
    readonly songstream_seek: (a: number, b: number) => void;
    readonly songstream_seek_step: (a: number, b: number, c: number) => number;
    readonly songstream_set_live_parameter: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly songstream_set_monitor_mix: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly songstream_spc_voice_peaks: (a: number) => [number, number];
    readonly songstream_tuning_hz: (a: number) => number;
    readonly supports_chip_instrument: () => number;
    readonly supports_single_timing_model: () => number;
    readonly supports_vocal_instrument: () => number;
    readonly validate_instrument_editor: (a: number, b: number, c: number, d: number) => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
