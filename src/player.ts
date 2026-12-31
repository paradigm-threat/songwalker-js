/**
 * SongWalker Audio Player
 *
 * Streams short PCM blocks from the Rust DSP engine into Web Audio.
 * Routes through an AnalyserNode for real-time visualisation.
 */

import {
    SongStream,
    MidiVoice,
    MidiPreset,
    MidiPhrase,
    type SongDocument,
    render_song_wav,
    render_song_wav_with_presets,
    render_single_note,
    render_note_stream,
} from './wasm/songwalker_core.js';
import { prepareChipRenders, type ChipFileReader } from './prepare-chips.js';

// ── Player State ───────────────────────────────────────────

export interface PlayerState {
    playing: boolean;
    currentBeat: number;
    totalBeats: number;
    bpm: number;
}

export type SpcVoiceFrame = { id: string; peaks: number[] };

export type OnStateChange = (state: PlayerState) => void;

export type SongMonitorMix = {
    placements?: readonly number[];
    mutedInstruments?: readonly number[];
    backing?: number;
};

export type SongPlaybackOptions = {
    startBeat?: number;
    range?: { start: number; end: number; repeat?: boolean; ringOut?: boolean };
    mix?: SongMonitorMix;
};

type MidiAuditionVoice = {
    voice: MidiVoice;
    instrument: string;
    preset?: string;
    tuning: number;
    keys: Map<number, string>;
};

/**
 * Streams a finite Songwalker score and exposes an analyser and a recent PCM window.
 */
export class SongPlayer {
    private ctx: AudioContext | null = null;
    private stream: SongStream | null = null;
    private readonly nodes = new Set<AudioBufferSourceNode>();
    private queuedUntil = 0;
    private durationSeconds = 0;
    private tuningHz = 440;
    private offsetSeconds = 0;
    private request = 0;
    private analyser: AnalyserNode | null = null;
    private gainNode: GainNode | null = null;
    private totalBeats = 0;
    private bpm = 120;
    private startTime = 0;
    private stateTimer: number | null = null;
    private playing = false;
    private seeking = false;
    private rangeStart = 0;
    private rangeEnd = 0;
    private repeating = false;
    private ringOut = false;

    private get renderEnd(): number {
        return this.ringOut && this.stream ? this.stream.frames : this.rangeEnd;
    }
    private monitorKey = '';
    private monitorGeneration = 0;
    private midiPreset?: { name: string; source: string; loaded: MidiPreset; phrase?: MidiPhrase };
    private readonly midiVoices = new Map<number, MidiAuditionVoice>();
    private readonly midiTails: MidiAuditionVoice[] = [];
    private readonly midiParameters = new Map<string, number>();
    private readonly midiNodes = new Set<AudioBufferSourceNode>();
    private midiTimer: number | undefined;
    private previewGeneration = 0;
    private previewInstance = 0;
    private midiQueuedUntil = 0;
    private onStateChange: OnStateChange | null = null;

    /** The most recently queued audio block (left channel). Use the analyser for the audible waveform. */
    public renderedSamples: Float32Array | null = null;

    private readonly SAMPLE_RATE = 44100;

    private metering = false;
    private readonly scheduledMeters: { start: number; end: number; voices: SpcVoiceFrame[] }[] = [];

    constructor(private readonly contextOwner?: SongPlayer) { }

    setMetering(active: boolean): void {
        this.metering = active;
        if (!active) this.scheduledMeters.length = 0;
    }

    getSpcVoiceFrames(): SpcVoiceFrame[] {
        const now = this.ctx?.currentTime;
        if (now === undefined) return [];
        for (let i = this.scheduledMeters.length - 1; i >= 0; --i) {
            if (this.scheduledMeters[i].end <= now) this.scheduledMeters.splice(i, 1);
        }
        return this.scheduledMeters.filter(frame => frame.start <= now).flatMap(frame => frame.voices);
    }

    get isAuditioning(): boolean {
        return this.midiNodes.size > 0;
    }

    /** Register a callback for state changes. */
    onState(cb: OnStateChange): void {
        this.onStateChange = cb;
    }

    /** Get the AnalyserNode (created on first play). */
    getAnalyser(): AnalyserNode | null {
        return this.analyser;
    }

    /** Sample rate used for rendering. */
    get sampleRate(): number {
        return this.SAMPLE_RATE;
    }

    private audioContext(): AudioContext {
        if (this.ctx) return this.ctx;
        const ctx = this.contextOwner?.audioContext() ?? new AudioContext({ sampleRate: this.SAMPLE_RATE });
        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 2048;
        this.analyser.smoothingTimeConstant = 0.8;
        this.gainNode = ctx.createGain();
        this.gainNode.connect(this.analyser);
        this.analyser.connect(ctx.destination);
        this.ctx = ctx;
        return ctx;
    }

    /** Open the audio context during the Play gesture, before sample I/O. */
    async unlock(): Promise<void> {
        const context = this.audioContext();
        if (context.state !== 'running' && context.state !== 'closed') await context.resume();
    }

    chipReader?: ChipFileReader;

    /** Compile a source score once and stream bounded PCM blocks from the Rust cursor. */
    async playSource(source: string, presetsJson = '[]'): Promise<void> {
        await this.prepareChips(source);
        return this.playStream(new SongStream(source, this.SAMPLE_RATE, presetsJson));
    }

    /** Hear the exact validated revision that the editor displays. */
    async playDocument(document: SongDocument, presetsJson = '[]', options: SongPlaybackOptions = {}): Promise<void> {
        await this.prepareChips(document.inspection());
        return this.playStream(this.documentStream(document, presetsJson, options), 0, options);
    }

    private documentStream(document: SongDocument, presetsJson: string, options: SongPlaybackOptions): SongStream {
        const range = options.range;
        return range?.ringOut && !range.repeat
            ? document.stream_with_tail(this.SAMPLE_RATE, presetsJson, range.end)
            : document.stream(this.SAMPLE_RATE, presetsJson);
    }

    private async prepareChips(source: string | unknown) {
        const inspection = typeof source === 'string'
            ? (await import('./wasm/songwalker_core.js')).inspect_song(source) as { score?: unknown }
            : source as { score?: unknown };
        const score = (inspection as { score?: { events?: unknown[] } }).score ?? inspection;
        await prepareChipRenders(score as never, this.SAMPLE_RATE, this.chipReader ?? (async path => {
            if (/^https:\/\//.test(path)) {
                const response = await fetch(path);
                if (!response.ok) throw new Error(`Could not download chip file ${path}`);
                return new Uint8Array(await response.arrayBuffer());
            }
            throw new Error(`Chip file '${path}' is not prepared`);
        }), this.metering);
    }

    /** Change the contribution of already prepared voices at the next queued block. */
    async setMonitorMix(mix: SongMonitorMix): Promise<void> {
        const stream = this.stream;
        const key = JSON.stringify(mix);
        if (!stream || key === this.monitorKey) return;
        this.monitorKey = key;
        const generation = ++this.monitorGeneration;
        if (!this.repeating) this.applyMix(stream, mix);
        else await this.prepareLoopMix(stream, mix, generation);
    }

    private async prepareLoopMix(stream: SongStream, mix: SongMonitorMix, generation: number): Promise<void> {
        const prepared = stream.monitor_variant();
        const start = this.rangeStart;
        try {
            this.applyMix(prepared, mix);
            const current = () => this.stream === stream && this.monitorGeneration === generation;
            if (await this.prepareSeek(prepared, start, current) && current()) stream.adopt_loop_monitor(prepared);
        } finally {
            prepared.free();
        }
    }

    private async prepareSeek(stream: SongStream, frame: number, current: () => boolean): Promise<boolean> {
        let deadline = performance.now() + 8;
        while (current() && !stream.seek_step(frame, 16_384)) {
            if (performance.now() >= deadline) {
                await new Promise<void>(resolve => setTimeout(resolve, 0));
                deadline = performance.now() + 8;
            }
        }
        return current();
    }

    /** Replace an edited score at the current song beat, reusing prepared instruments when possible. */
    async replaceDocument(document: SongDocument, options: SongPlaybackOptions, presetsJson?: string): Promise<void> {
        const previous = this.stream;
        if (!this.isPlaying || !previous) return;
        const startBeat = this.getCurrentBeat();
        const ringOut = options.range?.ringOut && !options.range.repeat;
        if (ringOut && presetsJson === undefined) {
            throw new Error('Prepare instruments before replacing a track audition with effect tails.');
        }
        const edited = presetsJson === undefined
            ? previous.edited_document(document)
            : this.documentStream(document, presetsJson, options);
        if (this.playing && presetsJson === undefined && this.adoptWhileQueued(edited, previous, options)) return;
        return this.playStream(edited, 0, { ...options, startBeat }, presetsJson === undefined ? previous : undefined);
    }

    private adoptWhileQueued(edited: SongStream, previous: SongStream, options: SongPlaybackOptions): boolean {
        const range = options.range;
        const start = range ? this.beatToFrame(edited, range.start) : 0;
        const end = range ? this.beatToFrame(edited, range.end) : edited.frames;
        if (this.ringOut || range?.ringOut || this.repeating !== Boolean(range?.repeat) || start !== this.rangeStart ||
            (range && end !== this.rangeEnd) || end <= previous.position || edited.bpm !== previous.bpm) return false;
        this.applyMix(edited, options.mix);
        edited.reuse_earlier_state(previous, previous.position);
        if (edited.position !== previous.position) return false;
        this.request += 1;
        this.monitorGeneration += 1;
        this.monitorKey = JSON.stringify(options.mix ?? {});
        this.stream = edited;
        this.rangeEnd = end;
        this.durationSeconds = edited.frames / this.SAMPLE_RATE;
        this.totalBeats = this.durationSeconds * edited.bpm / 60;
        this.tuningHz = edited.tuning_hz;
        previous.free();
        this.emitState();
        return true;
    }

    /** Start at the host position without briefly playing from the start. */
    async playPackage(bytes: Uint8Array, presetsJson: string, positionSeconds = 0): Promise<void> {
        if (!Number.isFinite(positionSeconds)) throw new Error('Invalid Songwalker playback position');
        return this.playStream(SongStream.from_package(bytes, this.SAMPLE_RATE, presetsJson), positionSeconds);
    }

    private applyMix(stream: SongStream, mix: SongMonitorMix = {}): void {
        stream.set_monitor_mix(mix.placements !== undefined, Uint32Array.from(mix.placements ?? []),
            Uint32Array.from(mix.mutedInstruments ?? []), mix.backing ?? 0);
    }

    private beatToFrame(stream: SongStream, beat: number): number {
        return Math.max(0, Math.min(stream.frames, Math.floor(beat * 60 / stream.bpm * this.SAMPLE_RATE)));
    }

    private async playStream(stream: SongStream, positionSeconds = 0, options: SongPlaybackOptions = {},
        previous?: SongStream): Promise<void> {
        const range = options.range;
        const begin = range ? this.beatToFrame(stream, range.start) : 0;
        const end = range ? this.beatToFrame(stream, range.end) : stream.frames;
        if (range && (!Number.isFinite(begin) || !Number.isFinite(end) || end <= begin)) {
            stream.free();
            throw new Error('Choose a track call with a playable range.');
        }
        const initial = options.startBeat === undefined
            ? (range ? begin : Math.round(positionSeconds * this.SAMPLE_RATE))
            : Math.max(0, Math.min(stream.frames, Math.round(options.startBeat * 60 / stream.bpm * this.SAMPLE_RATE)));
        const frame = range && (initial < begin || initial >= end) ? begin : Math.min(initial, end);
        this.applyMix(stream, options.mix);
        if (previous) stream.reuse_earlier_state(previous, range?.repeat ? begin : frame);
        this.stop();
        const request = this.request;
        try {
            const ctx = this.audioContext();
            if (ctx.state !== 'running' && ctx.state !== 'closed') await ctx.resume();
            const targets = range?.repeat && begin < frame ? [begin, frame] : [frame];
            for (const target of targets) {
                if (!await this.prepareSeek(stream, target, () => request === this.request)) break;
                if (range?.repeat && target === begin) stream.remember_loop_start();
            }
        } catch (error) {
            stream.free();
            throw error;
        }
        if (request !== this.request) {
            stream.free();
            return;
        }
        this.stream = stream;
        this.monitorKey = JSON.stringify(options.mix ?? {});
        this.durationSeconds = stream.frames / this.SAMPLE_RATE;
        this.offsetSeconds = frame / this.SAMPLE_RATE;
        this.rangeStart = begin;
        this.rangeEnd = end;
        this.repeating = range?.repeat ?? false;
        this.ringOut = Boolean(range?.ringOut) && !this.repeating;
        this.bpm = stream.bpm;
        this.tuningHz = stream.tuning_hz;
        this.totalBeats = this.durationSeconds * this.bpm / 60;
        this.startStream();
    }

    get positionSeconds(): number {
        return Math.min(this.audiblePositionSeconds(), this.rangeEnd / this.SAMPLE_RATE);
    }

    private audiblePositionSeconds(): number {
        if (!this.ctx || !this.playing) return this.offsetSeconds;
        const elapsed = Math.max(0, Math.min(this.ctx.currentTime, this.queuedUntil) - this.startTime);
        const position = this.offsetSeconds * this.SAMPLE_RATE + elapsed * this.SAMPLE_RATE;
        if (this.repeating && position >= this.rangeEnd) {
            return (this.rangeStart + (position - this.rangeEnd) % (this.rangeEnd - this.rangeStart)) / this.SAMPLE_RATE;
        }
        return Math.min(position, this.renderEnd) / this.SAMPLE_RATE;
    }

    pause(): void {
        this.request += 1;
        this.offsetSeconds = this.audiblePositionSeconds();
        this.seeking = false;
        this.stopSources();
        this.emitState();
    }

    async resume(): Promise<void> {
        if (!this.ctx || !this.stream || this.isPlaying) return;
        await this.prepareRestart();
    }

    async seekToSeconds(position: number): Promise<void> {
        if (!this.stream || !Number.isFinite(position)) return;
        const shouldPlay = this.isPlaying;
        this.request += 1;
        this.stopSources();
        const frame = Math.round(position * this.SAMPLE_RATE);
        this.offsetSeconds = (this.repeating && (frame < this.rangeStart || frame >= this.rangeEnd)
            ? this.rangeStart : Math.max(this.rangeStart, Math.min(frame, this.rangeEnd))) / this.SAMPLE_RATE;
        if (shouldPlay) await this.prepareRestart();
        else this.emitState();
    }

    private async prepareRestart(): Promise<void> {
        const stream = this.stream!;
        const request = ++this.request;
        const current = () => request === this.request && stream === this.stream;
        this.seeking = true;
        try {
            await this.unlock();
            const frame = Math.round(this.offsetSeconds * this.SAMPLE_RATE);
            if (await this.prepareSeek(stream, frame, current)) this.startStream();
        } finally {
            if (current() && this.seeking) {
                this.seeking = false;
                this.emitState();
            }
        }
    }

    stop(): void {
        this.request += 1;
        this.monitorGeneration += 1;
        this.monitorKey = '';
        this.seeking = false;
        this.stopSources();
        this.offsetSeconds = 0;
        this.totalBeats = 0;
        this.durationSeconds = 0;
        this.rangeStart = 0;
        this.rangeEnd = 0;
        this.repeating = false;
        this.ringOut = false;
        this.renderedSamples = null;
        this.stream?.free();
        this.stream = null;
        this.emitState();
    }

    private startStream(): void {
        this.seeking = false;
        if (!this.ctx || !this.stream || this.offsetSeconds >= this.renderEnd / this.SAMPLE_RATE) {
            this.emitState();
            return;
        }
        const frame = Math.min(Math.round(this.offsetSeconds * this.SAMPLE_RATE), this.stream.frames);
        this.offsetSeconds = frame / this.SAMPLE_RATE;
        this.startTime = this.ctx.currentTime + 0.025;
        this.queuedUntil = this.startTime;
        this.playing = true;
        this.queueBlocks();
        if (this.playing) this.stateTimer = window.setInterval(() => this.queueBlocks(), 25);
    }

    private queueBlocks(): void {
        const { ctx, stream, gainNode } = this;
        if (!ctx || !stream || !gainNode || !this.playing) return;
        const now = ctx.currentTime;
        const renderEnd = this.renderEnd;
        if (now > this.queuedUntil && (this.repeating || stream.position < renderEnd)) {
            // Freeze the audible playhead through a browser scheduling stall.
            this.offsetSeconds = stream.position / this.SAMPLE_RATE;
            this.startTime = now + 0.02;
            this.queuedUntil = this.startTime;
        }
        while ((this.repeating || stream.position < renderEnd) && this.queuedUntil < now + 0.25) {
            const count = this.repeating ? 4096 : Math.min(4096, renderEnd - stream.position);
            const buffer = ctx.createBuffer(2, count, this.SAMPLE_RATE);
            const left = buffer.getChannelData(0);
            const right = buffer.getChannelData(1);
            let written = 0;
            while (written < count) {
                if (this.repeating && stream.position === this.rangeEnd) {
                    stream.seek(this.rangeStart);
                    stream.remember_loop_start();
                }
                const start = stream.position;
                const window = this.metering ? Math.ceil(this.SAMPLE_RATE / 50) : count;
                const samples = stream.next_stereo(Math.min(window, count - written, renderEnd - start));
                const frames = samples.length / 2;
                for (let i = 0; i < frames; i++) {
                    left[written + i] = samples[i * 2];
                    right[written + i] = samples[i * 2 + 1];
                }
                if (this.metering && frames) {
                    const time = this.queuedUntil + written / this.SAMPLE_RATE;
                    while (this.scheduledMeters[0]?.end <= now) this.scheduledMeters.shift();
                    const voices = JSON.parse(stream.spc_voice_peaks()) as SpcVoiceFrame[];
                    if (voices.length) this.scheduledMeters.push({ start: time, end: time + frames / this.SAMPLE_RATE, voices });
                }
                // Repeating a complete short call returns to the exact same checkpoint each pass.
                if (!this.metering && start === this.rangeStart && this.repeating && stream.position === this.rangeEnd) {
                    while (written + 2 * frames <= count) {
                        left.copyWithin(written + frames, written, written + frames);
                        right.copyWithin(written + frames, written, written + frames);
                        written += frames;
                    }
                }
                written += frames;
            }
            this.renderedSamples = left;
            const node = ctx.createBufferSource();
            node.buffer = buffer;
            node.connect(gainNode);
            node.onended = () => {
                if (!this.nodes.delete(node)) return;
                node.disconnect();
                if (!this.nodes.size && this.stream && !this.repeating && this.stream.position >= this.renderEnd) {
                    this.offsetSeconds = this.rangeEnd / this.SAMPLE_RATE;
                    this.stopSources();
                    this.emitState();
                }
            };
            this.nodes.add(node);
            node.start(this.queuedUntil);
            this.queuedUntil += count / this.SAMPLE_RATE;
        }
        this.emitState();
    }

    private stopSources(): void {
        this.scheduledMeters.length = 0;
        this.playing = false;
        for (const node of this.nodes) {
            node.onended = null;
            node.stop();
            node.disconnect();
        }
        this.nodes.clear();
        if (this.stateTimer !== null) {
            window.clearInterval(this.stateTimer);
            this.stateTimer = null;
        }
    }

    /** Export the current song as a WAV file download. */
    async exportWav(source: string, filename = 'song.wav', presetsJson?: string): Promise<Uint8Array> {
        await this.prepareChips(source);
        let wavBytes: Uint8Array;
        try {
            wavBytes = presetsJson
                ? render_song_wav_with_presets(source, this.SAMPLE_RATE, presetsJson)
                : render_song_wav(source, this.SAMPLE_RATE);
        } catch (err) {
            if (err instanceof WebAssembly.CompileError || err instanceof WebAssembly.RuntimeError) {
                throw new Error(`WASM engine error: ${err.message}. The WASM module may not be loaded correctly.`);
            }
            throw err;
        }
        const blob = new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        return wavBytes;
    }

    /** Get current playback position in beats. */
    getCurrentBeat(): number {
        return (this.positionSeconds * this.bpm) / 60;
    }

    /** Fraction of playback elapsed (0..1). */
    getProgress(): number {
        if (this.totalBeats <= 0) return 0;
        return Math.min(this.getCurrentBeat() / this.totalBeats, 1);
    }

    get isPlaying(): boolean {
        return this.playing || this.seeking;
    }

    get currentBPM(): number {
        return this.bpm;
    }

    get currentTotalBeats(): number {
        return this.totalBeats;
    }

    /** Audition a held MIDI key on the shared synth and preset engines. */
    midiNote(pitch: number, spelling: string, velocity: number, instrumentJson: string, tuning = this.tuningHz,
        preset?: { name: string; json: string }): void {
        const audio = this.audioContext();
        if (audio.state !== 'running') void audio.resume().catch(() => {});
        if (preset && (this.midiPreset?.name !== preset.name || this.midiPreset.source !== preset.json)) {
            const loaded = new MidiPreset(preset.name, preset.json);
            this.midiPreset?.phrase?.free();
            this.midiPreset?.loaded.free();
            this.midiPreset = { name: preset.name, source: preset.json, loaded, phrase: loaded.phrase(this.SAMPLE_RATE) };
        }
        if (preset && this.midiPreset?.phrase) {
            this.releaseMidiNote(pitch);
            this.midiPreset.phrase.note_on(pitch, velocity);
            this.startMidiQueue(audio);
            return;
        }
        const matches = (active: MidiAuditionVoice) => active.instrument === instrumentJson &&
            active.preset === preset?.json && active.tuning === tuning;
        const active = Array.from(this.midiVoices.entries()).find(([, note]) => matches(note));
        if (active) {
            const [key, note] = active;
            if (key !== pitch && note.voice.glide_to(spelling, tuning)) {
                this.midiVoices.delete(key);
                this.releaseMidiNote(pitch);
                note.keys.delete(pitch);
                note.keys.set(pitch, spelling);
                this.midiVoices.set(pitch, note);
                return;
            }
            if (key === pitch && note.voice.restart_mono_note(spelling, velocity, tuning)) return;
        }
        this.releaseMidiNote(pitch);
        if (this.midiVoices.size >= 32) return;
        const tailIndex = this.midiTails.findIndex(tail => matches(tail)
            && tail.voice.restart_mono_note(spelling, velocity, tuning));
        if (tailIndex >= 0) {
            const [note] = this.midiTails.splice(tailIndex, 1);
            note.keys.set(pitch, spelling);
            this.midiVoices.set(pitch, note);
        } else {
            const voice = preset
                ? this.midiPreset!.loaded.start(spelling, velocity, tuning, this.SAMPLE_RATE, instrumentJson)
                : new MidiVoice(spelling, velocity, tuning, this.SAMPLE_RATE, instrumentJson);
            if (voice.finished) { voice.free(); return; }
            for (const [name, value] of this.midiParameters) voice.set_parameter(name, value);
            this.midiVoices.set(pitch, {
                voice, instrument: instrumentJson, preset: preset?.json, tuning, keys: new Map([[pitch, spelling]]),
            });
        }
        this.startMidiQueue(audio);
    }

    private startMidiQueue(audio: AudioContext): void {
        if (this.midiTimer === undefined) {
            this.midiQueuedUntil = audio.currentTime;
            this.midiTimer = window.setInterval(() => this.queueMidi(), 8);
        }
        this.queueMidi();
    }

    releaseMidiNote(pitch: number): void {
        this.midiPreset?.phrase?.note_off(pitch);
        const active = this.midiVoices.get(pitch);
        for (const note of this.midiVoices.values()) note.keys.delete(pitch);
        if (!active) return;
        this.midiVoices.delete(pitch);
        const previous = Array.from(active.keys.entries()).at(-1);
        if (previous && active.voice.glide_to(previous[1], active.tuning)) {
            this.midiVoices.set(previous[0], active);
        } else {
            active.voice.release();
            if (this.midiTails.length >= 32) this.midiTails.shift()?.voice.free();
            this.midiTails.push(active);
        }
    }

    setMidiParameter(placements: number[], name: string, value: number): void {
        this.midiParameters.set(name, value);
        for (const { voice } of this.midiVoices.values()) voice.set_parameter(name, value);
        for (const { voice } of this.midiTails) voice.set_parameter(name, value);
        this.stream?.set_live_parameter(Uint32Array.from(placements), name, value);
    }

    clearMidiParameters(): void {
        for (const [name] of this.midiParameters) {
            const value = ({ volume: 1, expression: 1, pitchBend: 0 } as Record<string, number>)[name];
            for (const voice of [...this.midiVoices.values(), ...this.midiTails].map(note => note.voice)) {
                if (value !== undefined) voice.set_parameter(name, value);
                else voice.clear_parameter(name);
            }
        }
        this.midiParameters.clear();
        this.stream?.clear_live_parameters();
    }

    private queueMidi(): void {
        const ctx = this.ctx;
        if (!ctx || ctx.state !== 'running') return;
        const voices = [...this.midiVoices.values(), ...this.midiTails].map(note => note.voice);
        const phrase = this.midiPreset?.phrase;
        if (!voices.length && !phrase?.sounding) {
            window.clearInterval(this.midiTimer);
            this.midiTimer = undefined;
            return;
        }
        const now = ctx.currentTime;
        this.midiQueuedUntil = Math.max(this.midiQueuedUntil, now + 0.004);
        while (this.midiQueuedUntil < now + 0.025) {
            const buffer = ctx.createBuffer(1, 256, this.SAMPLE_RATE);
            const output = buffer.getChannelData(0);
            if (phrase?.sounding) {
                const data = phrase.render(output.length);
                for (let index = 0; index < output.length; index++) output[index] = data[index] * 0.35;
            }
            for (const voice of voices) {
                const data = voice.render(output.length);
                for (let index = 0; index < output.length; index++) output[index] += data[index] * 0.35;
            }
            for (let index = 0; index < output.length; index++) output[index] = Math.tanh(output[index]);
            const node = ctx.createBufferSource();
            node.buffer = buffer;
            node.connect(this.gainNode!);
            this.midiNodes.add(node);
            node.onended = () => { this.midiNodes.delete(node); node.disconnect(); };
            node.start(this.midiQueuedUntil);
            this.midiQueuedUntil += buffer.duration;
        }
        for (const [pitch, { voice }] of this.midiVoices) {
            if (voice.finished) { this.midiVoices.delete(pitch); voice.free(); }
        }
        for (let index = this.midiTails.length - 1; index >= 0; index--) {
            if (this.midiTails[index].voice.finished) this.midiTails.splice(index, 1)[0].voice.free();
        }
    }

    clearNotePreview(): void {
        this.scheduledMeters.length = 0;
        this.previewGeneration++;
        window.clearInterval(this.midiTimer);
        this.midiTimer = undefined;
        for (const { voice } of this.midiVoices.values()) voice.free();
        for (const { voice } of this.midiTails) voice.free();
        this.midiVoices.clear();
        this.midiPreset?.phrase?.free();
        this.midiPreset?.loaded.free();
        this.midiPreset = undefined;
        this.midiTails.length = 0;
        this.clearMidiParameters();
        for (const node of this.midiNodes) {
            node.onended = null;
            node.stop();
            node.disconnect();
        }
        this.midiNodes.clear();
    }

    /** Play a single preview note using the WASM engine. */
    async playNote(pitch: string, velocity: number, instrumentJson: string, presetsJson?: string,
        tuning = this.tuningHz): Promise<void> {
        const generation = this.previewGeneration;
        const ctx = this.audioContext();
        if (ctx.state === 'suspended') await ctx.resume();
        if (generation !== this.previewGeneration) return;

        const parameters = [pitch, velocity, 0.5, this.bpm, tuning,
            this.SAMPLE_RATE, instrumentJson, presetsJson || '[]'] as const;
        let samples: Float32Array;
        const timeline: { offset: number; frames: number; voices: SpcVoiceFrame[] }[] = [];
        if (this.metering && JSON.parse(instrumentJson).chip) {
            const stream = render_note_stream(...parameters);
            try {
                const instance = this.previewInstance++;
                samples = new Float32Array(stream.frames);
                for (let offset = 0; offset < samples.length;) {
                    const chunk = stream.next_mono(Math.ceil(this.SAMPLE_RATE / 50));
                    if (!chunk.length) break;
                    samples.set(chunk, offset);
                    const voices = (JSON.parse(stream.spc_voice_peaks()) as SpcVoiceFrame[])
                        .map(voice => ({ ...voice, id: instance + ':' + voice.id }));
                    if (voices.length) timeline.push({ offset, frames: chunk.length, voices });
                    offset += chunk.length;
                }
            } finally {
                stream.free();
            }
        } else {
            samples = render_single_note(...parameters);
        }

        if (samples.length === 0) {
            console.warn(`[SongPlayer] Rendered 0 samples for preview: ${pitch}`);
            return;
        }

        console.log(`[SongPlayer] Playing preview: ${samples.length} samples (${(samples.length / this.SAMPLE_RATE).toFixed(2)}s)`);
        const buffer = ctx.createBuffer(1, samples.length, this.SAMPLE_RATE);
        buffer.getChannelData(0).set(samples);

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.gainNode!);
        this.midiNodes.add(source);
        source.onended = () => { this.midiNodes.delete(source); source.disconnect(); };
        const start = ctx.currentTime;
        source.start(start);
        for (const frame of timeline) {
            this.scheduledMeters.push({
                start: start + frame.offset / this.SAMPLE_RATE,
                end: start + (frame.offset + frame.frames) / this.SAMPLE_RATE,
                voices: frame.voices,
            });
        }
        if (this.scheduledMeters.length > 800) this.scheduledMeters.splice(0, this.scheduledMeters.length - 800);
    }

    private emitState(): void {
        if (this.onStateChange) {
            this.onStateChange({
                playing: this.playing,
                currentBeat: this.getCurrentBeat(),
                totalBeats: this.totalBeats,
                bpm: this.bpm,
            });
        }
    }
}
