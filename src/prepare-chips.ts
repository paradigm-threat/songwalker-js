import {
    chip_cache_key,
    chip_inspect,
    chip_prepare,
    chip_provide_file,
    chip_register_pcm,
    chip_register_spc_peaks,
} from './wasm/songwalker_core.js';

export type ChipSettings = {
    file: string;
    mode?: string;
    track?: number;
    mute?: string[];
    sample?: string;
    overlap?: string;
    release?: string;
    enhance?: {
        snesFilter?: boolean;
        stereoSeparation?: number;
        echo?: boolean;
        pan?: number[];
        stereoize?: number;
        highpass?: number;
        lowpass?: number;
        dcBlock?: boolean;
        declick?: boolean;
        noiseReduction?: number;
        normalize?: boolean;
    };
};

type ChipModule = {
    memory: WebAssembly.Memory;
    chip_alloc: (len: number) => number;
    chip_dealloc: (ptr: number, len: number) => void;
    chip_set_sample_rate: (rate: number) => number;
    chip_voice_names: (ptr: number, len: number) => number;
    chip_render: (ptr: number, len: number, track: number, mute: number, accuracy: number, limit_ms: number) => number;
    chip_pcm_ptr: () => number;
    chip_render_metered?: ChipModule['chip_render'];
    chip_voice_peak_ptr?: () => number;
    chip_voice_peak_count?: () => number;
};

let chipModule: Promise<ChipModule> | undefined;

function chipWasmUrl() {
    return new URL('./wasm/songwalker_chip.wasm', import.meta.url);
}

async function loadChipModule(): Promise<ChipModule> {
    chipModule ??= WebAssembly.instantiateStreaming
        ? WebAssembly.instantiateStreaming(fetch(chipWasmUrl()), {}).then(result => result.instance.exports as unknown as ChipModule)
            .catch(async () => {
                const bytes = await fetch(chipWasmUrl()).then(response => response.arrayBuffer());
                return (await WebAssembly.instantiate(bytes, {})).instance.exports as unknown as ChipModule;
            })
        : fetch(chipWasmUrl()).then(response => response.arrayBuffer())
            .then(bytes => WebAssembly.instantiate(bytes, {}))
            .then(result => result.instance.exports as unknown as ChipModule);
    return chipModule;
}

function readCString(module: ChipModule, ptr: number) {
    const memory = new Uint8Array(module.memory.buffer);
    let end = ptr;
    while (memory[end]) end++;
    return new TextDecoder().decode(memory.subarray(ptr, end));
}

async function digest(bytes: Uint8Array) {
    const hash = await crypto.subtle.digest('SHA-256', bytes.slice());
    return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function cacheStore() {
    return new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('songwalker-chip-cache', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('renders');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
    });
}

type CachedRender = {
    left: Float32Array; right: Float32Array; rootHz: number; pitched: boolean; loopStart: number;
    voicePeaks?: Float32Array;
};

async function cacheGet(key: string) {
    const db = await cacheStore();
    return new Promise<CachedRender | undefined>((resolve, reject) => {
        const request = db.transaction('renders').objectStore('renders').get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function cachePut(key: string, value: CachedRender) {
    const db = await cacheStore();
    await new Promise<void>((resolve, reject) => {
        const request = db.transaction('renders', 'readwrite').objectStore('renders').put(value, key);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

function muteMask(voices: string[], mute: string[] | undefined) {
    let mask = 0;
    voices.forEach((name, index) => {
        if (mute?.includes(name)) mask |= 1 << index;
    });
    return mask;
}

function enhance(left: Float32Array, right: Float32Array, sampleRate: number, settings: ChipSettings) {
    const flags = settings.enhance ?? {};
    if ((flags.stereoSeparation ?? 0) > 0) {
        const amount = flags.stereoSeparation!;
        for (let i = 0; i < left.length; i++) {
            const mid = 0.5 * (left[i] + right[i]);
            const side = 0.5 * (left[i] - right[i]) * amount;
            left[i] = mid + side;
            right[i] = mid - side;
        }
    }
    if ((flags.stereoize ?? 0) > 0) {
        const delay = Math.round(sampleRate * 0.012 * flags.stereoize!);
        if (delay > 0) {
            for (let i = right.length - 1; i >= delay; i--) {
                right[i] = right[i] * (1 - 0.35 * flags.stereoize!) + left[i - delay] * (0.35 * flags.stereoize!);
            }
        }
    }
    const filter = (samples: Float32Array, cutoff: number, high: boolean) => {
        const rc = 1 / (2 * Math.PI * Math.max(1, cutoff));
        const dt = 1 / sampleRate;
        const alpha = high ? rc / (rc + dt) : dt / (rc + dt);
        let prevX = 0;
        let prevY = 0;
        for (let i = 0; i < samples.length; i++) {
            const x = samples[i];
            const y = high ? alpha * (prevY + x - prevX) : prevY + alpha * (x - prevY);
            prevX = x;
            prevY = y;
            samples[i] = y;
        }
    };
    if (flags.dcBlock) {
        for (const samples of [left, right]) {
            let prevX = 0;
            let prevY = 0;
            for (let i = 0; i < samples.length; i++) {
                const x = samples[i];
                const y = x - prevX + 0.995 * prevY;
                prevX = x;
                prevY = y;
                samples[i] = y;
            }
        }
    }
    if ((flags.highpass ?? 0) > 0) {
        filter(left, flags.highpass!, true);
        filter(right, flags.highpass!, true);
    }
    if ((flags.lowpass ?? 0) > 0) {
        filter(left, flags.lowpass!, false);
        filter(right, flags.lowpass!, false);
    }
    if (flags.declick) {
        const fade = Math.max(1, Math.floor(sampleRate / 200));
        for (let i = 0; i < Math.min(fade, left.length); i++) {
            const gain = i / fade;
            left[i] *= gain;
            right[i] *= gain;
        }
    }
    if ((flags.noiseReduction ?? 0) > 0 && left.length >= 2048) {
        for (const samples of [left, right]) {
            let quiet = Infinity;
            for (let start = 0; start + 1024 < samples.length; start += 1024) {
                let energy = 0;
                for (let i = 0; i < 1024; i++) energy += samples[start + i] * samples[start + i];
                quiet = Math.min(quiet, energy);
            }
            const floor = Math.sqrt(quiet / 1024) * (0.4 + flags.noiseReduction!);
            for (let i = 0; i < samples.length; i++) {
                if (Math.abs(samples[i]) < floor) samples[i] *= 1 - flags.noiseReduction!;
            }
        }
    }
    if (flags.normalize) {
        let peak = 0;
        for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
        if (peak > 0) {
            const gain = 0.89 / peak;
            for (let i = 0; i < left.length; i++) {
                left[i] *= gain;
                right[i] *= gain;
            }
        }
    }
}

export type ChipFileReader = (path: string) => Promise<Uint8Array>;

export async function prepareChipRenders(
    score: { events?: Array<{ kind?: unknown }> },
    sampleRate: number,
    readFile: ChipFileReader,
    meters = false,
) {
    const chips = new Map<string, ChipSettings>();
    for (const event of score.events ?? []) {
        const note = (event.kind as { Note?: { instrument?: { chip?: ChipSettings } }; note?: { instrument?: { chip?: ChipSettings } } } | undefined);
        const settings = note?.Note?.instrument?.chip ?? note?.note?.instrument?.chip
            ?? (event as { kind?: { instrument?: { chip?: ChipSettings } } }).kind?.instrument?.chip;
        if (settings?.file) chips.set(JSON.stringify(settings), settings);
    }
    if (!chips.size) return;
    for (const settings of chips.values()) {
        const bytes = await readFile(settings.file);
        const renderSettings = JSON.stringify({
            file: settings.file,
            mode: settings.mode ?? 'song',
            track: settings.track ?? 1,
            mute: settings.mute ?? [],
            sample: settings.sample,
            overlap: settings.overlap ?? 'polyphonic',
            release: settings.release ?? 'natural',
            enhance: {
                snesFilter: settings.enhance?.snesFilter ?? false,
                stereoSeparation: settings.enhance?.stereoSeparation ?? 0,
                echo: settings.enhance?.echo ?? true,
                pan: settings.enhance?.pan ?? [],
                stereoize: settings.enhance?.stereoize ?? 0,
                highpass: settings.enhance?.highpass ?? 0,
                lowpass: settings.enhance?.lowpass ?? 0,
                dcBlock: settings.enhance?.dcBlock ?? false,
                declick: settings.enhance?.declick ?? false,
                noiseReduction: settings.enhance?.noiseReduction ?? 0,
                normalize: settings.enhance?.normalize ?? false,
            },
        });
        const key = chip_cache_key(renderSettings, await digest(bytes), sampleRate);
        // PCM produced before rate selection moved into the synchronous render may be mislabeled.
        const isSpc = bytes.length >= 4 && bytes[0] === 0x53 && bytes[1] === 0x4e && bytes[2] === 0x45 && bytes[3] === 0x53;
        const instrumentMeters = meters && isSpc;
        const cacheKey = (instrumentMeters ? 'spc-peaks-v1:' : 'v2:') + key;
        const cached = await cacheGet(cacheKey).catch(() => undefined);
        if (cached) {
            chip_provide_file(settings.file, bytes);
            chip_register_pcm(key, cached.left, cached.right, cached.rootHz, cached.pitched, cached.loopStart);
            if (instrumentMeters && cached.voicePeaks) chip_register_spc_peaks(key, cached.voicePeaks);
            continue;
        }
        if ((settings.mode ?? 'song') === 'sample' && (settings.sample ?? '').startsWith('srcn:')) {
            chip_provide_file(settings.file, bytes);
            chip_prepare(renderSettings, sampleRate);
            continue;
        }
        const module = await loadChipModule();
        // The decoder has one mutable rate and output buffer. Keep rate selection,
        // decoding and copying in the same synchronous turn.
        if (module.chip_set_sample_rate(sampleRate) !== sampleRate) {
            throw new Error(`Unsupported chip sample rate ${sampleRate}`);
        }
        const ptr = module.chip_alloc(bytes.length);
        new Uint8Array(module.memory.buffer, ptr, bytes.length).set(bytes);
        const voices = readCString(module, module.chip_voice_names(ptr, bytes.length)).split('\n').filter(Boolean);
        let mute = muteMask(voices, settings.mute);
        let limit = 0;
        if ((settings.mode ?? 'song') === 'sample') {
            const sample = settings.sample ?? '';
            if (!sample.startsWith('srcn:')) {
                mute = muteMask(voices, voices.filter(name => name !== sample));
                limit = 1500;
            }
        }
        const render = instrumentMeters && module.chip_render_metered || module.chip_render;
        const frames = render(
            ptr, bytes.length, settings.track ?? 1, mute,
            settings.enhance?.snesFilter ? 1 : 0, limit,
        );
        module.chip_dealloc(ptr, bytes.length);
        if (!frames) throw new Error(`Could not render chip file ${settings.file}`);
        const peakCount = instrumentMeters ? module.chip_voice_peak_count?.() ?? 0 : 0;
        const voicePeaks = peakCount && module.chip_voice_peak_ptr ?
            new Float32Array(module.memory.buffer, module.chip_voice_peak_ptr(), peakCount * 8).slice() : undefined;
        const pcm = new Float32Array(module.memory.buffer, module.chip_pcm_ptr(), frames * 2);
        const left = new Float32Array(frames);
        const right = new Float32Array(frames);
        for (let i = 0; i < frames; i++) {
            left[i] = pcm[i * 2];
            right[i] = pcm[i * 2 + 1];
        }
        enhance(left, right, sampleRate, settings);
        const pitched = (settings.mode ?? 'song') === 'sample' && (settings.sample ?? '') !== 'Noise';
        chip_provide_file(settings.file, bytes);
        chip_register_pcm(key, left, right, 440, pitched, pitched ? 0 : -1);
        if (voicePeaks) chip_register_spc_peaks(key, voicePeaks);
        await cachePut(voicePeaks || !instrumentMeters ? cacheKey : 'v2:' + key, { left, right, rootHz: 440, pitched, loopStart: pitched ? 0 : -1, voicePeaks }).catch(() => undefined);
    }
}

export async function inspectChipFile(bytes: Uint8Array) {
    const module = await loadChipModule();
    const ptr = module.chip_alloc(bytes.length);
    try {
        new Uint8Array(module.memory.buffer, ptr, bytes.length).set(bytes);
        const voices = readCString(module, module.chip_voice_names(ptr, bytes.length)).split('\n').filter(Boolean);
        if (!voices.length) throw new Error('Could not detect voices in this chip file.');
        const isSpc = new TextDecoder().decode(bytes.subarray(0, 11)) === 'SNES-SPC700';
        const samples = isSpc ? (chip_inspect(bytes) as { samples: string[] }).samples : voices;
        return { voices, samples };
    } finally {
        module.chip_dealloc(ptr, bytes.length);
    }
}
