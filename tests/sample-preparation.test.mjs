import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openSongArchive, SongArchiveBuilder, initSync, PresetLoader, SongDocument, SongPresetPreparation, SongStream, render_song_wav_with_presets } from '../dist/index.js';

initSync({ module: readFileSync(new URL('../dist/wasm/songwalker_core_bg.wasm', import.meta.url)) });
const digest = body => createHash('sha256').update(body).digest('hex');
const json = value => JSON.stringify(value);
const sample = new Uint8Array([83, 87, 1, 0]);
const preset = json({
    format: 'songwalker-preset', version: 1, name: 'Soft Choir', category: 'sampler',
    fallback: { waveform: 'sine', gain: 0.12, attack: 0.2 },
    node: { type: 'sampler', config: { zones: [
        { pitch: { rootNote: 69, fineTuneCents: 0 }, sampleRate: 22_050, loop: { start: 100, end: 900 },
            velocityRange: { low: 1, high: 63 },
            audio: { type: 'external', path: 'sample.wav', sha256: digest(sample), codec: 'wav' } },
    ] }},
});
const index = json({
    format: 'songwalker-index', version: 1, name: 'Choir',
    entries: [{ type: 'preset', name: 'Soft Choir', category: 'sampler', path: 'voices/preset.json' }],
    integrity: { 'voices/preset.json': digest(preset), 'voices/sample.wav': digest(sample) },
});
const libraries = [{
    alias: 'Choir', index: 'https://primary.test/catalog/custom.json',
    mirrors: ['https://mirror.test/choir/index.json'], sha256: digest(index),
}];
const baseUrl = 'https://player.test/';

function fixtures(context, unavailable = false) {
    const calls = [];
    context.mock.method(globalThis, 'fetch', async url => {
        calls.push(new URL(url).href);
        if (String(url).includes('primary.test')) return new Response('wrong asset');
        if (url.endsWith('/index.json')) return new Response(index);
        if (url.endsWith('/voices/preset.json')) return new Response(preset);
        if (!unavailable && url.endsWith('/voices/sample.wav')) return new Response(sample);
        return new Response('', { status: 404 });
    });
    const loader = new PresetLoader('https://legacy.test');
    const channels = [
        Float32Array.from({ length: 2400 }, (_, frame) => 0.36 * Math.sin(frame * 2 * Math.PI / 100)),
        Float32Array.from({ length: 2400 }, (_, frame) => 0.12 * Math.sin(frame * 2 * Math.PI / 100)),
    ];
    loader.setAudioContext({
        async decodeAudioData(bytes) {
            assert.deepEqual(new Uint8Array(bytes), sample);
            return { sampleRate: 44_100, length: channels[0].length, numberOfChannels: 2, getChannelData: n => channels[n] };
        },
    });
    return { calls, prep: new SongPresetPreparation(loader) };
}

function document() {
    return new SongDocument(`
        library("Choir", "${libraries[0].index}", "${libraries[0].sha256}", "${libraries[0].mirrors[0]}");
        const choir = loadPreset("Choir/Soft Choir");
        song.tuningPitch = 432;
        song.endMode = 'tail';
        song.roomMix = 0.18;
        song.chorusMix = 0.06;
        song.delayMix = 0.035;
        song.compressorThreshold = -24;
        score(choir);
        track score(inst) { track.instrument = inst; A4*48@6 6 }
    `);
}

test('matching mirror bytes are ready before playback and reused on a second start', async t => {
    const { calls, prep } = fixtures(t);
    const song = document();
    const inspected = song.inspection();
    assert.deepEqual(inspected.libraries, libraries);
    const ready = await prep.prepare(inspected.required_presets, { libraries, baseUrl });
    assert.deepEqual(ready.substitutions, []);
    const [data] = JSON.parse(ready.json);
    const [zone] = data.children[0].zones;
    assert.equal(zone.sampleRate, 44_100);
    assert.equal(zone.loopStart, 200);
    assert.equal(zone.loopEnd, 1800);
    assert.deepEqual(zone.velocityRange, { low: 1, high: 63 });
    assert.ok(Math.abs(Math.max(...zone.samples) - 0.24) < 1e-6);
    assert.equal(calls.length, 6, 'each asset tries the corrupt primary, then the mirror');
    await prep.prepare(inspected.required_presets, { libraries, baseUrl });
    assert.equal(calls.length, 6, 'validated bytes are cached by digest');
    const stream = song.stream(8000, ready.json);
    const continuous = [];
    while (stream.position < stream.frames) continuous.push(...stream.next_stereo(1024));
    for (const position of [2500, 20_000, 24_120]) {
        stream.seek(position);
        const lateJoin = stream.next_stereo(180);
        assert.deepEqual([...lateJoin], continuous.slice(position * 2, (position + 180) * 2));
        assert.ok(lateJoin.some(value => value !== 0));
    }
    assert.equal(calls.length, 6, 'seek and render issue no asset requests');
    assert.ok(continuous.some((value, i) => i % 2 === 0 && value !== continuous[i + 1]),
        'playback preserves the stereo effects');
    stream.free();
    song.free();
});

test('the packaged runtime leaves an unmapped sample key silent', () => {
    const source = `
        const sampler = loadPreset("Project/One Key");
        song.beatsPerMinute = 120;
        play(); track play() { track.instrument = sampler; B4@1 1 A4@1 1 }
    `;
    const sampleRate = 8000;
    const samples = Array.from({ length: sampleRate }, (_, frame) => 0.3 * Math.sin(frame * 2 * Math.PI * 440 / sampleRate));
    const prepared = [{
        name: 'Project/One Key', isDrumKit: false,
        zones: [{ keyRangeLow: 69, keyRangeHigh: 69, rootNote: 69, fineTuneCents: 0, sampleRate, samples }],
    }];
    const stream = new SongStream(source, sampleRate, json(prepared));
    try {
        assert.ok(stream.next_stereo(512).every(value => value === 0));
        stream.seek(sampleRate / 2);
        assert.ok(stream.next_stereo(512).some(value => Math.abs(value) > 0.01));
    } finally {
        stream.free();
    }
});

test('the packaged runtime chooses the matching velocity layer', () => {
    const source = `
        const sampler = loadPreset("Project/Velocity");
        song.beatsPerMinute = 120;
        play(); track play() { track.instrument = sampler; A4*63@1 1 A4*64@1 1 }
    `;
    const sampleRate = 8000;
    const key = { keyRangeLow: 69, keyRangeHigh: 69, rootNote: 69, fineTuneCents: 0, sampleRate };
    const prepared = [{
        name: 'Project/Velocity', isDrumKit: false,
        zones: [
            { ...key, velocityRange: { low: 1, high: 63 }, samples: Array(1024).fill(0.25) },
            { ...key, velocityRange: { low: 64, high: 127 }, samples: Array(1024).fill(-0.25) },
        ],
    }];
    const stream = new SongStream(source, sampleRate, json(prepared));
    try {
        assert.ok(stream.next_stereo(512).some(value => value > 0.01));
        stream.seek(sampleRate / 2);
        assert.ok(stream.next_stereo(512).some(value => value < -0.01));
    } finally {
        stream.free();
    }
});

test('copying a sampler uses verified library bytes and keeps the source pitch and loop metadata', async t => {
    const { calls, prep } = fixtures(t);
    const result = await prep.samplerForEditing('Choir/Soft Choir', { libraries, baseUrl });
    assert.equal(result.preset.name, 'Soft Choir');
    assert.deepEqual(result.node.config.zones[0].pitch, { rootNote:69, fineTuneCents:0 });
    assert.deepEqual(result.node.config.zones[0].loop, { start:100, end:900 });
    assert.equal(result.audio[0].sampleRate, 44_100);
    assert.equal(calls.length, 6);
    const controller = new AbortController();
    controller.abort(Error('Sample copy canceled'));
    await assert.rejects(prep.samplerForEditing('Choir/Soft Choir', { libraries, baseUrl, signal:controller.signal }), /canceled/);
});

test('preset browsing reads the verified song index without decoding a sample', async t => {
    const { calls, prep } = fixtures(t);
    const entries = await prep.listLibraryPresets(libraries[0], [], { baseUrl });
    assert.deepEqual(entries.map(entry => [entry.type, entry.name]), [['preset', 'Soft Choir']]);
    assert.equal(calls.length, 2, 'only the primary and mirror indexes were requested');
    await assert.rejects(prep.listLibraryPresets(libraries[0], ['Absent'], { baseUrl }), /No indexed folder/);
});

test('sample failure selects the instrument fallback before the stream begins', async t => {
    const { prep } = fixtures(t, true);
    const ready = await prep.prepare(['Choir/Soft Choir'], { libraries, baseUrl, fallback: 'require-sample' });
    assert.deepEqual(ready.substitutions.map(item => item.name), ['Choir/Soft Choir']);
    const [data] = JSON.parse(ready.json);
    assert.equal(data.children[0].waveform, 'sine');
    assert.equal(data.children[0].mixer, 0.12);
    const song = document();
    const stream = song.stream(8000, ready.json);
    const pcm = stream.next_stereo(4096).filter((_, i) => i % 2 === 0);
    const periods = pcm.slice(2400, 4000).filter((value, i, frames) => value >= 0 && frames[i - 1] < 0).length;
    assert.ok(Math.abs(periods / 0.2 - 432) < 6, 'fallback preserves song tuning');
    assert.ok(Math.max(...pcm.map(Math.abs)) < 0.13);
    stream.free();
    song.free();
});

test('preset decoding keeps lower source rates and caches each decoded rate separately', async t => {
    const rates = [];
    class Decoder {
        constructor(_channels, _frames, sampleRate) { this.sampleRate = sampleRate; }
        async decodeAudioData(bytes) {
            assert.deepEqual(new Uint8Array(bytes), sample);
            rates.push(this.sampleRate);
            return { sampleRate: this.sampleRate, length: 1, numberOfChannels: 1, getChannelData: () => new Float32Array(1) };
        }
    }
    t.mock.method(globalThis, 'fetch', async () => new Response(sample));
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
    Object.defineProperty(globalThis, 'OfflineAudioContext', { value: Decoder, configurable: true });
    t.after(() => {
        if (prior) Object.defineProperty(globalThis, 'OfflineAudioContext', prior);
        else delete globalThis.OfflineAudioContext;
    });
    const loader = new PresetLoader('https://catalog.test');
    loader.setAudioContext(new Decoder(1, 1, 44_100));
    const reference = { type: 'external', path: 'sample.wav', sha256: digest(sample), codec: 'wav' };
    assert.equal((await loader.decodeAudio(reference, undefined, 22_050)).sampleRate, 22_050);
    assert.equal((await loader.decodeAudio(reference)).sampleRate, 44_100);
    assert.equal((await loader.decodeAudio(reference, undefined, 22_050)).sampleRate, 22_050);
    assert.equal((await loader.decodeAudio(reference, undefined, 48_000)).sampleRate, 44_100);
    assert.deepEqual(rates, [22_050, 44_100]);
});

test('a missing index uses settings and a canceled request never resolves as ready', async t => {
    const { calls, prep } = fixtures(t);
    const broken = [{ ...libraries[0], sha256: '0'.repeat(64) }];
    const asTone = await prep.prepare(['Choir/Soft Choir'], { libraries: broken, baseUrl });
    assert.equal(JSON.parse(asTone.json)[0].children[0].waveform, 'triangle');
    const asSine = await prep.prepare(['Choir/Soft Choir'], { libraries: broken, baseUrl, fallback: 'sine' });
    assert.equal(JSON.parse(asSine.json)[0].children[0].waveform, 'sine');
    await assert.rejects(prep.prepare(['Choir/Soft Choir'], { libraries: broken, baseUrl, fallback: 'require-sample' }),
        /Could not load Choir\/Soft Choir/);
    const count = calls.length;
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(prep.prepare(['Choir/Soft Choir'], { libraries, baseUrl, signal: aborted.signal }), /abort/i);
    assert.equal(calls.length, count);
});

test('a receiver replays a compiled package and keeps the host substitution and position', async t => {
    const { calls, prep } = fixtures(t, true);
    const song = document();
    const bytes = song.package_bytes();
    const host = await prep.preparePackage(bytes, { baseUrl });
    const requests = calls.length;
    const hostFallbacks = new Map(host.substitutions.map(item => [item.name, item.fallback]));
    const receiver = await prep.preparePackage(bytes, { baseUrl, hostFallbacks });
    assert.equal(calls.length, requests);
    const live = song.stream(8000, host.json);
    const joined = SongStream.from_package(bytes, 8000, receiver.json);
    live.seek(12345);
    joined.seek(12345);
    assert.deepEqual(joined.next_stereo(600), live.next_stereo(600));
    const source = 'song.roomMix = 0.3; tone(); track tone() { track.instrument = "sine"; A4@1 1 }';
    const wav = render_song_wav_with_presets(source, 8000, '[]');
    const stereo = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2);
    assert.ok(stereo.some((value, i) => i % 2 === 0 && value !== stereo[i + 1]));
    joined.free();
    live.free();
    song.free();
});

test('an archive uses only its embedded samples and two readers agree after a seek', async t => {
    const { calls, prep } = fixtures(t);
    const text = new TextEncoder();
    const source = `include("./voice.sw");
library("Choir", "./index.json", "${digest(index)}");
score(loadPreset("Choir/Soft Choir"));`;
    const builder = new SongArchiveBuilder('song.sw');
    builder.append('song.sw', text.encode(source));
    builder.append('voice.sw', text.encode('track score(inst) { track.instrument = inst; A4*48@6 6 }'));
    builder.append('index.json', text.encode(index), './index.json');
    builder.append('voices/preset.json', text.encode(preset), './voices/preset.json');
    builder.append('voices/sample.wav', sample, './voices/sample.wav');
    const bytes = builder.finish();
    builder.free();
    const host = openSongArchive(bytes);
    const receiver = openSongArchive(bytes);
    const restored = openSongArchive(host.save(source + '\n// Retain this edit.'));
    assert.match(restored.source(), /Retain this edit/);
    assert.match(restored.source('voice.sw'), /A4/);
    restored.free();

    const doc = new SongDocument(host.playbackSource());
    const receivedDoc = new SongDocument(receiver.playbackSource());
    const { libraries, required_presets: names } = doc.inspection();
    const instruments = await prep.prepare(names, { libraries, ...host.assetOptions() });
    const receivedInstruments = await prep.prepare(names, { libraries, ...receiver.assetOptions() });
    assert.deepEqual(instruments.substitutions, []);
    assert.deepEqual(receivedInstruments.substitutions, []);
    const live = doc.stream(8000, instruments.json);
    const late = receivedDoc.stream(8000, receivedInstruments.json);
    live.next_stereo(3000);
    late.seek(3000);
    const heard = live.next_stereo(200);
    assert.ok(heard.some(value => Math.abs(value) > 0.01));
    assert.deepEqual(late.next_stereo(200), heard);
    assert.deepEqual(calls, []);
    live.free();
    late.free();
    doc.free();
    receivedDoc.free();
    host.free();
    receiver.free();
});

test('a linked archive sample loads verified bytes and remains subject to the existing fallback policy', async t => {
    const { calls, prep } = fixtures(t);
    const builder = new SongArchiveBuilder('song.sw');
    const encoder = new TextEncoder();
    builder.append('song.sw', encoder.encode(
        `library("Choir", "./index.json", "${digest(index)}");
        score(loadPreset("Choir/Soft Choir"));
        track score(inst) { track.instrument = inst; A4 1 }`,
    ));
    builder.append('index.json', encoder.encode(index), './index.json');
    builder.append('voices/preset.json', encoder.encode(preset), './voices/preset.json');
    builder.link('voices/sample.wav', './voices/sample.wav', 'https://mirror.test/voices/sample.wav', digest(sample), sample.length);
    const archive = openSongArchive(builder.finish());
    builder.free();
    const doc = new SongDocument(archive.playbackSource());
    const { libraries, required_presets: names } = doc.inspection();
    const ready = await prep.prepare(names, { libraries, ...archive.assetOptions() });
    assert.deepEqual(ready.substitutions, []);
    assert.deepEqual(calls, ['https://mirror.test/voices/sample.wav']);

    const reopened = openSongArchive(archive.save(archive.source()));
    t.mock.method(globalThis, 'fetch', async () => new Response('wrong asset'));
    const failed = await prep.prepare(names, { libraries, ...reopened.assetOptions() });
    assert.deepEqual(failed.substitutions.map(item => item.name), ['Choir/Soft Choir']);
    reopened.free();
    archive.free();
    doc.free();
});

test('verified oscillator presets preserve pitch and filter modulation through the renderer', async t => {
    const modulationPreset = (config) => json({
        format: 'songwalker-preset', version: 1, name: 'Motif', category: 'oscillator',
        node: { type: 'oscillator', config: { waveform: 'triangle', lowpass: 900, ...config } },
    });
    let current = modulationPreset({ tremolo_rate: 0.8, vibrato_depth: 35, filter_motion: 0.7 });
    const bankIndex = () => json({
        format: 'songwalker-index', version: 1, name: 'Bank',
        entries: [{ type: 'preset', name: 'Motif', category: 'oscillator', path: 'motif.json' }],
        integrity: { 'motif.json': digest(current) },
    });
    t.mock.method(globalThis, 'fetch', async url =>
        new Response(String(url).endsWith('/motif.json') ? current : bankIndex()));
    const prepareMotif = () => new SongPresetPreparation(new PresetLoader('https://legacy.test'))
        .prepare(['Bank/Motif'], {
            libraries: [{ alias: 'Bank', index: 'https://preset.test/index.json', sha256: digest(bankIndex()) }],
            baseUrl,
        });
    const ready = await prepareMotif();
    assert.deepEqual(ready.substitutions, []);
    const data = JSON.parse(ready.json);
    assert.equal(data[0].children[0].vibrato_depth, 35);
    assert.equal(data[0].children[0].filter_motion, 0.7);
    const source = 'const tone = loadPreset("Bank/Motif"); phrase(); track phrase() { track.instrument = tone; A4@1 1 }';
    const modulated = new SongStream(source, 44100, ready.json);
    delete data[0].children[0].vibrato_depth;
    delete data[0].children[0].filter_motion;
    const dry = new SongStream(source, 44100, json(data));
    try {
        modulated.seek(6000);
        dry.seek(6000);
        assert.notDeepEqual(modulated.next_stereo(128), dry.next_stereo(128));
    } finally {
        modulated.free();
        dry.free();
    }

    current = modulationPreset({ lowpass: undefined, filter_motion: 0.7 });
    const bad = await prepareMotif();
    assert.match(bad.substitutions[0].reason, /requires a low-pass cutoff/i);
});
