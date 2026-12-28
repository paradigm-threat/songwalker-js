/* tslint:disable */
/* eslint-disable */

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
    constructor(source: string);
    note_move(event_index: number): NoteMove;
    package_bytes(): Uint8Array;
    stream(sample_rate: number, presets_json: string): SongStream;
}

/**
 * Sample-clock transport for the live player. Only bounded stereo blocks cross the WASM boundary.
 */
export class SongStream {
    free(): void;
    [Symbol.dispose](): void;
    adopt_loop_monitor(prepared: SongStream): void;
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
    next_stereo(frames: number): Float32Array;
    remember_loop_start(): void;
    /**
     * Call between cursors prepared from the same instrument assets.
     */
    reuse_earlier_state(previous: SongStream, frame: number): void;
    seek(frame: number): void;
    seek_step(frame: number, budget: number): boolean;
    set_monitor_mix(audition: boolean, placements: Uint32Array | number[], muted: Uint32Array | number[], backing: number): void;
    readonly bpm: number;
    readonly frames: number;
    readonly position: number;
    readonly tuning_hz: number;
}

/**
 * WASM-exposed: compile `.sw` source into a JSON event list (strict/editor mode).
 * Errors if a note plays before track.instrument is set.
 */
export function compile_song(source: string): any;

export function convert_archive_timing(bytes: Uint8Array | number[]): Uint8Array;

export function convert_song_timing(source: string): string;

/**
 * WASM-exposed: return the songwalker-core version string.
 */
export function core_version(): string;

/**
 * WASM-exposed: query the compilation state at a given cursor byte offset.
 *
 * Returns a JSON object with the active instrument, BPM, tuning, note length,
 * track name, and beat position at the cursor. Used by the editor to determine
 * which instrument to preview when a piano key is pressed.
 */
export function get_instrument_at_cursor(source: string, cursor_byte_offset: number): any;

/**
 * Return the validated score and its editable source locations.
 */
export function inspect_song(source: string): any;

/**
 * Read dependencies from a validated score package without running its source.
 */
export function inspect_song_package(bytes: Uint8Array | number[]): any;

export function migrate_song_archive(bytes: Uint8Array | number[]): Uint8Array;

export function migrate_song_source(source: string): string;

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

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_notemove_free: (a: number, b: number) => void;
    readonly __wbg_realtimesession_free: (a: number, b: number) => void;
    readonly __wbg_songarchive_free: (a: number, b: number) => void;
    readonly __wbg_songarchivebuilder_free: (a: number, b: number) => void;
    readonly __wbg_songdocument_free: (a: number, b: number) => void;
    readonly __wbg_songstream_free: (a: number, b: number) => void;
    readonly compile_song: (a: number, b: number) => [number, number, number];
    readonly convert_archive_timing: (a: number, b: number) => [number, number, number, number];
    readonly convert_song_timing: (a: number, b: number) => [number, number, number, number];
    readonly core_version: () => [number, number];
    readonly get_instrument_at_cursor: (a: number, b: number, c: number) => [number, number, number];
    readonly inspect_song: (a: number, b: number) => [number, number, number];
    readonly inspect_song_package: (a: number, b: number) => [number, number, number];
    readonly migrate_song_archive: (a: number, b: number) => [number, number, number, number];
    readonly migrate_song_source: (a: number, b: number) => [number, number, number, number];
    readonly notemove_exact: (a: number, b: number, c: number) => [number, number, number];
    readonly notemove_preview: (a: number, b: number, c: number) => [number, number, number];
    readonly notemove_snapped_delta: (a: number, b: number) => number;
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
    readonly songdocument_new: (a: number, b: number) => [number, number, number];
    readonly songdocument_note_move: (a: number, b: number) => [number, number, number];
    readonly songdocument_package_bytes: (a: number) => [number, number, number, number];
    readonly songdocument_stream: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly songstream_adopt_loop_monitor: (a: number, b: number) => void;
    readonly songstream_bpm: (a: number) => number;
    readonly songstream_edited_document: (a: number, b: number) => [number, number, number];
    readonly songstream_frames: (a: number) => number;
    readonly songstream_from_package: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly songstream_monitor_variant: (a: number) => number;
    readonly songstream_new: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly songstream_next_stereo: (a: number, b: number) => [number, number];
    readonly songstream_position: (a: number) => number;
    readonly songstream_remember_loop_start: (a: number) => void;
    readonly songstream_reuse_earlier_state: (a: number, b: number, c: number) => void;
    readonly songstream_seek: (a: number, b: number) => void;
    readonly songstream_seek_step: (a: number, b: number, c: number) => number;
    readonly songstream_set_monitor_mix: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly songstream_tuning_hz: (a: number) => number;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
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
