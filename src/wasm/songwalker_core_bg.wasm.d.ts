/* tslint:disable */
/* eslint-disable */
export const memory: WebAssembly.Memory;
export const __wbg_songstream_free: (a: number, b: number) => void;
export const compile_song: (a: number, b: number) => [number, number, number];
export const core_version: () => [number, number];
export const get_instrument_at_cursor: (a: number, b: number, c: number) => [number, number, number];
export const render_single_note: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number, number, number];
export const render_song_samples: (a: number, b: number, c: number) => [number, number, number, number];
export const render_song_samples_with_presets: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
export const render_song_wav: (a: number, b: number, c: number) => [number, number, number, number];
export const render_song_wav_with_presets: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
export const songstream_bpm: (a: number) => number;
export const songstream_frames: (a: number) => number;
export const songstream_new: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
export const songstream_next_stereo: (a: number, b: number) => [number, number];
export const songstream_position: (a: number) => number;
export const songstream_seek: (a: number, b: number) => void;
export const songstream_tuning_hz: (a: number) => number;
export const __wbindgen_malloc: (a: number, b: number) => number;
export const __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
export const __wbindgen_free: (a: number, b: number, c: number) => void;
export const __wbindgen_externrefs: WebAssembly.Table;
export const __externref_table_dealloc: (a: number) => void;
export const __wbindgen_start: () => void;
