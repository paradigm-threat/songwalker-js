import { unpackPhraseAnalysis } from './phrase-analysis.js';
import { validateKitBindings, type KitBinding } from './kit-voices.js';
import { inspect_song_package } from './wasm/songwalker_core.js';
import { PresetLoader } from './preset-loader.js';
import type { ADSRConfig, ModulationEnvelope, PresetDescriptor, PresetNode, SamplerConfig, WaveformType } from './preset-types.js';
import { assetReader, pinnedAssets, SampleAssetCache, type AssetReader, type SampleLibrary } from './sample-assets.js';

const MAX_PRESETS = 128;
const MAX_PCM_FRAMES = 3_000_000;
const MAX_ZONES = 128;

export type PresetLoadFallback = 'tone' | 'sine' | 'require-sample';

export interface PresetSubstitution {
    name: string;
    reason: string;
    fallback: InstrumentFallback;
}

export interface PreparePresetOptions {
    libraries?: SampleLibrary[];
    kitBindings?: readonly KitBinding[];
    baseUrl?: string;
    readAsset?: AssetReader;
    fallback?: PresetLoadFallback;
    signal?: AbortSignal;
    hostFallbacks?: ReadonlyMap<string, InstrumentFallback>;
}

export interface PreparedSongPresets {
    json: string;
    substitutions: PresetSubstitution[];
}

interface LoadedZone {
    keyRangeLow: number;
    keyRangeHigh: number;
    velocityRange?: { low: number; high: number };
    rootNote: number;
    fineTuneCents: number;
    fixedPitch?: boolean;
    sampleRate: number;
    loopStart: number | null;
    loopEnd: number | null;
    samples: Float32Array;
}

interface SampledInstrument {
    type: 'sampler';
    isDrumKit: boolean;
    zones: LoadedZone[];
    envelope?: ADSRConfig;
}

interface SynthInstrument {
    type: 'oscillator';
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
    mixer?: number;
    attack?: number;
    decay?: number;
    sustain?: number;
    release?: number;
    detune?: number;
}

type Instrument = SampledInstrument | SynthInstrument | ({ type: 'composite' } & InstrumentPlan);

interface InstrumentPlan {
    mode: 'layer' | 'split';
    children: Instrument[];
    mixLevels?: number[];
    splitPoints?: number[];
}

export interface InstrumentFallback {
    waveform: 'sine' | 'triangle';
    gain?: number;
    attack?: number;
    release?: number;
}

function ranged(value: number, min: number, max: number, description: string): number {
    if (!Number.isFinite(value) || value < min || value > max) {
        throw new Error(`Invalid ${description}`);
    }
    return value;
}

function midi(value: number, description: string): number {
    if (!Number.isInteger(value)) throw new Error(`Invalid ${description}`);
    return ranged(value, 0, 127, description);
}

function resolveFallback(settings: PresetLoadFallback, presetFallback?: InstrumentFallback): InstrumentFallback {
    const waveform = presetFallback?.waveform ?? (settings === 'sine' ? 'sine' : 'triangle');
    if (waveform !== 'sine' && waveform !== 'triangle') throw new Error('Invalid fallback waveform');
    return {
        waveform,
        gain: ranged(presetFallback?.gain ?? 0.08, 0, 0.2, 'fallback level'),
        attack: ranged(presetFallback?.attack ?? 0.25, 0.01, 5, 'fallback attack'),
        release: ranged(presetFallback?.release ?? 0.35, 0.01, 5, 'fallback release'),
    };
}

/** Load every required instrument once, before playback or export can start. */
export class SongPresetPreparation {
    private readonly assets = new SampleAssetCache();

    constructor(private readonly defaultLoader: PresetLoader) { }

    async preparePackage(bytes: Uint8Array, options: Omit<PreparePresetOptions, 'libraries'> = {}): Promise<PreparedSongPresets> {
        const dependencies: { required_presets: string[]; libraries: SampleLibrary[]; kit_bindings?: KitBinding[] } = inspect_song_package(bytes);
        return this.prepare(dependencies.required_presets, { ...options, libraries: dependencies.libraries, kitBindings: dependencies.kit_bindings });
    }

    async describePreset(name: string, options: PreparePresetOptions = {}): Promise<PresetDescriptor> {
        const libraries = new Map((options.libraries ?? []).map(library => [library.alias, library]));
        return (await this.resolve(name, libraries, new Map(), options)).preset;
    }

    /** Decode a plain sampler through the same verified loader used for playback. */
    async samplerForEditing(name: string, options: PreparePresetOptions = {}) {
        const libraries = new Map((options.libraries ?? []).map(library => [library.alias, library]));
        const { preset, presetUrl, loader } = await this.resolve(name, libraries, new Map(), options);
        const node = preset.node ?? preset.graph;
        if (node?.type !== 'sampler' || !node.config.zones.length || node.config.zones.length > 128) {
            throw Error('Choose a plain sampler with up to 128 sample zones.');
        }
        const audio: AudioBuffer[] = [];
        let frames = 0;
        for (const zone of node.config.zones) {
            if (options.signal?.aborted) throw options.signal.reason;
            const buffer = await loader.decodeAudio(zone.audio, presetUrl, zone.sampleRate);
            frames += buffer.length;
            if (frames > 2_000_000) throw Error('This sampler is too large to copy into the song.');
            audio.push(buffer);
        }
        if (options.signal?.aborted) throw options.signal.reason;
        return { preset, node, audio };
    }

    listLibraryPresets(library: SampleLibrary, path: readonly string[], options: PreparePresetOptions = {}) {
        return this.pinnedLoader(library, options).listIndexedPresets(path);
    }

    private pinnedLoader(library: SampleLibrary, options: PreparePresetOptions) {
        const baseUrl = options.baseUrl ?? globalThis.location?.href;
        if (!baseUrl) throw new Error('No base URL for the song’s sample libraries');
        const pinned = pinnedAssets(library, baseUrl, this.assets, options.signal, options.readAsset);
        const loader = new PresetLoader(pinned.directory, { indexUrl: pinned.root, readAsset: pinned.read });
        const context = this.defaultLoader.getAudioContext();
        if (context) loader.setAudioContext(context);
        return loader;
    }

    private async resolve(
        name: string, libraries: Map<string, SampleLibrary>, scoped: Map<string, PresetLoader>,
        options: PreparePresetOptions,
    ) {
        const separator = name.indexOf('/');
        const alias = name.slice(0, Math.max(0, separator));
        const library = libraries.get(alias);
        if (!library) {
            if (/^https?:\/\//.test(name)) {
                const loader = options.readAsset || options.signal
                    ? this.defaultLoader.withAssetReader(options.readAsset ?? assetReader(options.signal))
                    : this.defaultLoader;
                return { ...await loader.loadLinkedPreset(name), loader };
            }
            let loader = scoped.get('');
            if (!loader) {
                loader = options.readAsset ? this.defaultLoader.withAssetReader(options.readAsset) : this.defaultLoader;
                scoped.set('', loader);
            }
            await loader.loadRootIndex();
            return { ...await loader.loadPresetWithContext(name), loader };
        }
        let loader = scoped.get(alias);
        if (!loader) {
            loader = this.pinnedLoader(library, options);
            scoped.set(alias, loader);
        }
        return { ...await loader.loadIndexedPreset(name.slice(separator + 1)), loader };
    }

    async prepare(names: readonly string[], options: PreparePresetOptions = {}): Promise<PreparedSongPresets> {
        const distinct = [...new Set(names)];
        if (distinct.length > MAX_PRESETS) throw new Error('This song uses too many external presets');
        const libraries = new Map((options.libraries ?? []).map(library => [library.alias, library]));
        const scoped = new Map<string, PresetLoader>();
        const presets: unknown[] = [];
        const substitutions: PresetSubstitution[] = [];
        let frames = 0;
        const budget = (count: number) => {
            if (frames + count > MAX_PCM_FRAMES) throw new Error('The song exceeds the decoded sample budget');
            frames += count;
        };

        for (const name of distinct) {
            if (options.signal?.aborted) throw options.signal.reason;
            let presetFallback: InstrumentFallback | undefined;
            const hostFallback = options.hostFallbacks?.get(name);
            if (hostFallback) {
                const fallback = resolveFallback('tone', hostFallback);
                presets.push(wasmFallback(name, fallback));
                substitutions.push({ name, reason: 'The host substituted this instrument', fallback });
                continue;
            }
            const startFrames = frames;
            let mappingError: Error | undefined;
            try {
                const { preset, presetUrl, loader } = await this.resolve(name, libraries, scoped, options);
                presetFallback = preset.fallback;
                try {
                    validateKitBindings(preset, options.kitBindings?.filter(item => item.preset === name) ?? []);
                } catch (error) {
                    mappingError = error instanceof Error ? error : new Error(String(error));
                    throw mappingError;
                }
                const node = preset.node ?? preset.graph;
                if (node?.type === 'sampler' && node.config.playbackMode === 'phrase') {
                    const phrase = node.config.phrase;
                    if (phrase?.version !== 1 || node.config.zones.length !== 1) {
                        throw new Error('Phrase requires one analyzed source');
                    }
                    const prepared = await prepareSampler(node.config, loader, presetUrl, budget, options.signal);
                    const zone = prepared.zones[0];
                    if (zone.sampleRate !== 22_050) throw new Error('Phrase source must decode at 22.05 kHz');
                    let playback = phrase;
                    if (phrase.analysis) {
                        const pin = node.config.zones[0].audio;
                        try {
                            const bytes = await loader.readPhraseAnalysis(phrase.analysis.path, presetUrl, phrase.analysis.sha256);
                            const result = unpackPhraseAnalysis(JSON.parse(new TextDecoder().decode(bytes)),
                                'sha256' in pin ? pin.sha256 ?? '' : '', zone.samples.length);
                            playback = { ...phrase, contour: result.contour.length ? result.contour : [{ at: 0, hz: 0 }] };
                        } catch (error) {
                            options.signal?.throwIfAborted();
                            playback = { ...phrase, contour: [{ at: 0, hz: 0 }],
                                config: { ...phrase.config, autoTune: 'off', unpitchedRoot: undefined } };
                        }
                    }
                    presets.push({ name, presetType: 'phrase', zones: prepared.zones, phrase: playback });
                } else {
                    const plan = await prepareInstrument(node, loader, presetUrl, budget, options.signal);
                    presets.push({ name, presetType: 'composite', ...plan,
                        ...(preset.auditionEffects && { audition_effects: preset.auditionEffects }) });
                }
            } catch (error) {
                if (options.signal?.aborted) throw options.signal.reason;
                if (mappingError) throw mappingError;
                frames = startFrames;
                let reason = error instanceof Error ? error.message : String(error);
                const fallback = options.fallback ?? 'tone';
                if (!presetFallback && fallback === 'require-sample') {
                    throw new Error(`Could not load ${name}. ${reason}`);
                }
                let resolved: InstrumentFallback;
                try {
                    resolved = resolveFallback(fallback, presetFallback);
                } catch {
                    reason += '. Invalid instrument fallback. Using the standard tone.';
                    resolved = resolveFallback('tone');
                }
                presets.push(wasmFallback(name, resolved));
                substitutions.push({ name, reason, fallback: resolved });
            }
        }

        if (options.signal?.aborted) throw options.signal.reason;
        return {
            json: JSON.stringify(presets, (key, value) => key === 'samples' ? Array.from(value as Float32Array) : value),
            substitutions,
        };
    }
}

function wasmFallback(name: string, fallback: InstrumentFallback) {
    const { waveform, gain, attack, release } = fallback;
    const voice: SynthInstrument = { type: 'oscillator', waveform, mixer: gain, attack, release, sustain: 0.75 };
    return { name, presetType: 'composite', mode: 'layer', children: [voice] };
}

async function prepareSampler(
    config: SamplerConfig,
    loader: PresetLoader,
    presetUrl: string,
    budget: (frames: number) => void,
    signal?: AbortSignal,
): Promise<SampledInstrument> {
    if (!Array.isArray(config.zones) || config.zones.length < 1 || config.zones.length > MAX_ZONES) {
        throw new Error('Invalid number of zones in the sample preset');
    }
    const zones: LoadedZone[] = [];
    const oneShot = config.oneShot ?? config.isDrumKit ?? false;
    const envelope = prepareEnvelope(config.defaultEnvelope ?? config.envelope);
    for (const zone of config.zones) {
        if (signal?.aborted) throw signal.reason;
        const sourceRate = ranged(zone.sampleRate, 8_000, 96_000, 'sample rate');
        const keyRangeLow = midi(zone.keyRange?.low ?? 0, 'zone bottom note');
        const keyRangeHigh = midi(zone.keyRange?.high ?? 127, 'zone top note');
        if (keyRangeLow > keyRangeHigh) throw new Error('Invalid sample zone range');
        const velocityRange = zone.velocityRange && {
            low: midi(zone.velocityRange.low, 'zone minimum velocity'),
            high: midi(zone.velocityRange.high, 'zone maximum velocity'),
        };
        if (velocityRange && velocityRange.low > velocityRange.high) {
            throw new Error('Invalid sample zone velocity range');
        }
        const rootNote = midi(zone.pitch.rootNote, 'zone root note');
        const fineTuneCents = ranged(zone.pitch.fineTuneCents ?? 0, -1200, 1200, 'sample tuning');
        const buffer = await loader.decodeAudio(zone.audio, presetUrl, sourceRate);
        if (signal?.aborted) throw signal.reason;
        budget(buffer.length);
        const loop = zone.loopPoints ?? zone.loop;
        const ratio = buffer.sampleRate / sourceRate;
        let loopStart: number | null = null;
        let loopEnd: number | null = null;
        if (loop && !oneShot) {
            loopStart = Math.round(loop.start * ratio);
            loopEnd = Math.round(loop.end * ratio);
            if (!Number.isInteger(loopStart) || !Number.isInteger(loopEnd)
                || loopStart < 0 || loopEnd <= loopStart || loopEnd > buffer.length) {
                throw new Error('Sample sustain loop is outside the decoded buffer');
            }
        }
        const samples = new Float32Array(buffer.length);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const values = buffer.getChannelData(channel);
            for (let frame = 0; frame < values.length; frame++) {
                if (!Number.isFinite(values[frame])) throw new Error('Sample has non-finite PCM data');
                samples[frame] += values[frame] / buffer.numberOfChannels;
            }
        }
        zones.push({ keyRangeLow, keyRangeHigh, rootNote, fineTuneCents, velocityRange,
            ...(zone.pitch.fixedPitch === true ? { fixedPitch: true } : {}),
            sampleRate: buffer.sampleRate, loopStart, loopEnd, samples });
    }
    return { type: 'sampler', isDrumKit: oneShot, zones, envelope };
}

function prepareEnvelope(envelope?: ADSRConfig): ADSRConfig | undefined {
    return envelope && {
        attack: ranged(envelope.attack, 0, 120, 'envelope attack'),
        decay: ranged(envelope.decay, 0, 120, 'envelope decay'),
        sustain: ranged(envelope.sustain, 0, 1, 'envelope sustain'),
        release: ranged(envelope.release, 0, 120, 'envelope release'),
    };
}

function prepareModulationEnvelope(envelope: ModulationEnvelope, maxDepth: number): ModulationEnvelope {
    return { ...prepareEnvelope(envelope)!, depth: ranged(envelope.depth, -maxDepth, maxDepth, 'modulation depth') };
}

async function prepareInstrument(
    node: PresetNode | undefined,
    loader: PresetLoader,
    url: string,
    budget: (frames: number) => void,
    signal?: AbortSignal,
    depth = 0,
): Promise<InstrumentPlan> {
    if (depth > 3) throw new Error('Composite instruments are nested too deeply');
    if (!node) throw new Error('Preset is missing its instrument graph');
    if (node.type === 'composite') {
        if (node.mode !== 'layer' && node.mode !== 'split') throw new Error('Unsupported composite mode');
        if (!Array.isArray(node.children) || node.children.length < 1 || node.children.length > 8) {
            throw new Error('Invalid composite instrument size');
        }
        const children: Instrument[] = [];
        for (const child of node.children) {
            const plan = await prepareInstrument(child, loader, url, budget, signal, depth + 1);
            if (child.type === 'composite') children.push({ type: 'composite', ...plan });
            else children.push(...plan.children);
        }
        const mixLevels = (node.mixLevels ?? node.config?.mixLevels)?.map(level => ranged(level, 0, 1, 'layer level'));
        const splitPoints = (node.splitPoints ?? node.config?.splitPoints)?.map(point => midi(point, 'split point'));
        if (splitPoints && (splitPoints.length !== children.length - 1
            || splitPoints.some((point, i) => i > 0 && point <= splitPoints[i - 1]))) {
            throw new Error('Composite split points must be ordered between each instrument');
        }
        return { mode: node.mode, children, mixLevels, splitPoints };
    }
    if (node.type === 'sampler') {
        if (node.config.playbackMode === 'phrase') throw new Error('Phrase mode requires a standalone sampler');
        return { mode: 'layer', children: [await prepareSampler(node.config, loader, url, budget, signal)] };
    }
    if (node.type === 'oscillator') {
        const { waveform, envelope, detune, mixer, partials, brightness, lowpass, highpass, tremolo_rate,
            tremolo_depth, vibrato_depth, filter_motion, cutoff, resonance, cutoff_envelope,
            pitch_envelope, glide, mod_wheel_cutoff, unison_detune } = node.config;
        if (filter_motion !== undefined && filter_motion > 0 && lowpass === undefined) {
            throw new Error('Filter motion requires a low-pass cutoff');
        }
        if (!['sine', 'triangle', 'sawtooth', 'square', 'additive'].includes(waveform)) throw new Error('Invalid oscillator waveform');
        if (waveform === 'additive' ? !Array.isArray(partials) || partials.length < 1 || partials.length > 16
            : partials !== undefined || brightness !== undefined) throw new Error('Invalid additive oscillator configuration');
        const child: SynthInstrument = {
            type: 'oscillator', waveform,
            ...(mixer !== undefined && { mixer: ranged(mixer, 0, 1, 'oscillator level') }),
            ...(detune !== undefined && { detune: ranged(detune, -1200, 1200, 'oscillator detune') }),
            ...(partials && { partials: partials.map(level => ranged(level, 0, 1, 'partial gain')) }),
            ...(brightness !== undefined && { brightness: ranged(brightness, 0, 1, 'brightness') }),
            ...(lowpass !== undefined && { lowpass: ranged(lowpass, 20, 20_000, 'low-pass cutoff') }),
            ...(cutoff !== undefined && { cutoff: ranged(cutoff, 0, 127, 'cutoff') }),
            ...(resonance !== undefined && { resonance: ranged(resonance, 0, 127, 'resonance') }),
            ...(cutoff_envelope && { cutoff_envelope: prepareModulationEnvelope(cutoff_envelope, 1) }),
            ...(pitch_envelope && { pitch_envelope: prepareModulationEnvelope(pitch_envelope, 4800) }),
            ...(glide !== undefined && { glide: ranged(glide, 0, 2, 'glide time') }),
            ...(unison_detune !== undefined && { unison_detune: ranged(unison_detune, 0, 50, 'unison detune') }),
            ...(mod_wheel_cutoff !== undefined && { mod_wheel_cutoff: ranged(mod_wheel_cutoff, 0, 127, 'mod wheel cutoff range') }),
            ...(highpass !== undefined && { highpass: ranged(highpass, 20, 20_000, 'high-pass cutoff') }),
            ...(tremolo_rate !== undefined && { tremolo_rate: ranged(tremolo_rate, .01, 20, 'tremolo rate') }),
            ...(tremolo_depth !== undefined && { tremolo_depth: ranged(tremolo_depth, 0, 1, 'tremolo amount') }),
            ...(vibrato_depth !== undefined && { vibrato_depth: ranged(vibrato_depth, 0, 100, 'vibrato cents') }),
            ...(filter_motion !== undefined && { filter_motion: ranged(filter_motion, 0, 2, 'filter motion in octaves') }),
            ...prepareEnvelope(envelope),
        };
        return { mode: 'layer', children: [child] };
    }
    throw new Error('Preset is an effect. Select a playable instrument');
}
