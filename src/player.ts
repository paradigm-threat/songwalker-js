/**
 * SongWalker Audio Player
 *
 * Streams short PCM blocks from the Rust DSP engine into Web Audio.
 * Routes through an AnalyserNode for real-time visualisation.
 */

import {
    SongStream,
    type SongDocument,
    render_song_wav,
    render_song_wav_with_presets,
    render_single_note,
} from './wasm/songwalker_core.js';

// ── Player State ───────────────────────────────────────────

export interface PlayerState {
    playing: boolean;
    currentBeat: number;
    totalBeats: number;
    bpm: number;
}

export type OnStateChange = (state: PlayerState) => void;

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
    private onStateChange: OnStateChange | null = null;

    /** The most recently queued audio block (left channel). Use the analyser for the audible waveform. */
    public renderedSamples: Float32Array | null = null;

    private readonly SAMPLE_RATE = 44100;

    constructor() { }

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
        const ctx = new AudioContext({ sampleRate: this.SAMPLE_RATE });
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
        if (context.state === 'suspended') await context.resume();
    }

    /** Compile a source score once and stream bounded PCM blocks from the Rust cursor. */
    async playSource(source: string, presetsJson = '[]'): Promise<void> {
        return this.playStream(new SongStream(source, this.SAMPLE_RATE, presetsJson));
    }

    /** Hear the exact validated revision that the editor displays. */
    async playDocument(document: SongDocument, presetsJson = '[]'): Promise<void> {
        return this.playStream(document.stream(this.SAMPLE_RATE, presetsJson));
    }

    /** Start at the host position without briefly playing from the start. */
    async playPackage(bytes: Uint8Array, presetsJson: string, positionSeconds = 0): Promise<void> {
        if (!Number.isFinite(positionSeconds)) throw new Error('Invalid Songwalker playback position');
        return this.playStream(SongStream.from_package(bytes, this.SAMPLE_RATE, presetsJson), positionSeconds);
    }

    private async playStream(stream: SongStream, positionSeconds = 0): Promise<void> {
        this.stop();
        const request = this.request;
        try {
            const ctx = this.audioContext();
            if (ctx.state === 'suspended') await ctx.resume();
        } catch (error) {
            stream.free();
            throw error;
        }
        if (request !== this.request) {
            stream.free();
            return;
        }
        this.stream = stream;
        this.durationSeconds = stream.frames / this.SAMPLE_RATE;
        this.offsetSeconds = Math.max(0, Math.min(positionSeconds, this.durationSeconds));
        this.bpm = stream.bpm;
        this.tuningHz = stream.tuning_hz;
        this.totalBeats = this.durationSeconds * this.bpm / 60;
        this.startStream();
    }

    get positionSeconds(): number {
        if (!this.ctx || !this.playing) return this.offsetSeconds;
        const elapsed = Math.max(0, Math.min(this.ctx.currentTime, this.queuedUntil) - this.startTime);
        return Math.min(this.offsetSeconds + elapsed, this.durationSeconds);
    }

    pause(): void {
        this.request += 1;
        this.offsetSeconds = this.positionSeconds;
        this.stopSources();
        this.emitState();
    }

    async resume(): Promise<void> {
        if (!this.ctx || !this.stream || this.playing) return;
        const request = ++this.request;
        if (this.ctx.state === 'suspended') await this.ctx.resume();
        if (request === this.request) this.startStream();
    }

    seekToSeconds(position: number): void {
        if (!this.stream || !Number.isFinite(position)) return;
        const playing = this.playing;
        this.request += 1;
        this.stopSources();
        this.offsetSeconds = Math.max(0, Math.min(position, this.durationSeconds));
        if (playing) this.startStream();
        else this.emitState();
    }

    stop(): void {
        this.request += 1;
        this.stopSources();
        this.offsetSeconds = 0;
        this.totalBeats = 0;
        this.durationSeconds = 0;
        this.renderedSamples = null;
        this.stream?.free();
        this.stream = null;
        this.emitState();
    }

    private startStream(): void {
        if (!this.ctx || !this.stream || this.offsetSeconds >= this.durationSeconds) {
            this.emitState();
            return;
        }
        const frame = Math.min(Math.round(this.offsetSeconds * this.SAMPLE_RATE), this.stream.frames);
        this.stream.seek(frame);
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
        if (now > this.queuedUntil && stream.position < stream.frames) {
            // Freeze the audible playhead through a browser scheduling stall.
            this.offsetSeconds = stream.position / this.SAMPLE_RATE;
            this.startTime = now + 0.02;
            this.queuedUntil = this.startTime;
        }
        while (stream.position < stream.frames && this.queuedUntil < now + 0.25) {
            const samples = stream.next_stereo(4096);
            const count = samples.length / 2;
            if (!count) break;
            const buffer = ctx.createBuffer(2, count, this.SAMPLE_RATE);
            const left = buffer.getChannelData(0);
            const right = buffer.getChannelData(1);
            for (let i = 0; i < count; i++) {
                left[i] = samples[i * 2];
                right[i] = samples[i * 2 + 1];
            }
            this.renderedSamples = left;
            const node = ctx.createBufferSource();
            node.buffer = buffer;
            node.connect(gainNode);
            node.onended = () => {
                if (!this.nodes.delete(node)) return;
                node.disconnect();
                if (!this.nodes.size && this.stream === stream && stream.position >= stream.frames) {
                    this.offsetSeconds = this.durationSeconds;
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
    exportWav(source: string, filename = 'song.wav', presetsJson?: string): void {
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
        return this.playing;
    }

    get currentBPM(): number {
        return this.bpm;
    }

    get currentTotalBeats(): number {
        return this.totalBeats;
    }

    /** Play a single preview note using the WASM engine. */
    async playNote(pitch: string, velocity: number, instrumentJson: string, presetsJson?: string): Promise<void> {
        const ctx = this.audioContext();
        if (ctx.state === 'suspended') await ctx.resume();

        const samples = render_single_note(
            pitch,
            velocity,
            0.5, // gate duration in beats
            this.bpm,
            this.tuningHz,
            this.SAMPLE_RATE,
            instrumentJson,
            presetsJson || "[]"
        );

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
        source.start();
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
