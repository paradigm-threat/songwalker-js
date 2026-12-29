import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    initSync, inspectChipFile, openSongArchive, prepareChipRenders, SongArchiveBuilder, SongDocument,
} from '../dist/index.js';
import { loopSpc, pulseNsf } from './chip-fixtures.mjs';

const wasm = name => new URL('../dist/wasm/' + name, import.meta.url);
initSync({ module: readFileSync(wasm('songwalker_core_bg.wasm')) });
const fetchWeb = globalThis.fetch;
globalThis.fetch = (url, ...options) => String(url) === wasm('songwalker_chip.wasm').href
    ? Promise.resolve(new Response(readFileSync(wasm('songwalker_chip.wasm')), {
        headers: { 'Content-Type': 'application/wasm' },
    }))
    : fetchWeb(url, ...options);

function document(file, options = '') {
    return new SongDocument(`const tone = Chip({file: "${file}", release: "gate"${options}});
        play(); track play() { track.instrument = tone; C4@4 4 }`);
}

function leftChannel(doc, rate) {
    const stream = doc.stream(rate, '[]');
    try {
        const left = new Float32Array(rate / 2);
        for (let offset = 0; offset < left.length; offset += 4096) {
            const stereo = stream.next_stereo(Math.min(4096, left.length - offset));
            assert.ok(stereo.length);
            left.set(stereo.filter((_sample, i) => i % 2 === 0), offset);
        }
        return left;
    } finally {
        stream.free();
    }
}

function frequency(samples, rate) {
    const steady = samples.subarray(rate / 5, 2 * rate / 5);
    let crossings = 0;
    for (let i = 1; i < steady.length; i++) {
        if (steady[i - 1] <= 0 && steady[i] > 0) crossings++;
    }
    return rate * crossings / steady.length;
}

test('interleaved WASM preparations preserve SPC and NSF frequency at all supported rates', async () => {
    const spc = loopSpc();
    const nsf = pulseNsf();
    const documents = [
        [document('fixture.spc'), spc, 32000, 500],
        [document('fixture.nsf', ', mute: ["DMC"]'), nsf, 44100, 440],
        [document('fixture-48.nsf', ', mute: ["DMC"]'), nsf, 48000, 440],
    ];
    const pending = [];
    let ready;
    const started = new Promise(resolve => { ready = resolve; });
    try {
        const jobs = documents.map(([doc, bytes, rate]) =>
            prepareChipRenders(doc.inspection().score, rate, () => new Promise(resolve => {
                pending.push(() => resolve(bytes));
                if (pending.length === documents.length) ready();
            })));
        await Promise.race([started, Promise.all(jobs)]);
        assert.equal(pending.length, documents.length);
        // Start each render only after all three readings are suspended.
        pending.forEach(resolve => resolve());
        await Promise.all(jobs);
        for (const [doc, , rate, expected] of documents) {
            const pcm = leftChannel(doc, rate);
            assert.ok(pcm.some(value => Math.abs(value) > 0.01), `audible PCM at ${rate} Hz`);
            const actual = frequency(pcm, rate);
            assert.ok(Math.abs(actual - expected) <= 10, `expected ${expected} Hz at ${rate}, got ${actual}`);
        }
    } finally {
        for (const [doc] of documents) doc.free();
    }
});

test('detected SPC samples and NSF channels can be prepared from an offline archive', async () => {
    const spc = loopSpc();
    const nsf = pulseNsf();
    const source = `const tone = Chip({file: "fixture.spc", mode: "sample", sample: "srcn:00"});
        first(); track first() { track.instrument = tone; A4@2 2 }`;
    const builder = new SongArchiveBuilder('test.sw');
    builder.append('test.sw', new TextEncoder().encode(source));
    builder.append('fixture.spc', spc);
    const archive = openSongArchive(builder.finish());
    builder.free();
    const doc = new SongDocument(archive.playbackSource());
    const dmc = document('dmc.nsf', ', mode: "sample", sample: "DMC"');
    try {
        const voices = await inspectChipFile(archive.embeddedFile('fixture.spc'));
        assert.equal(voices.voices.length, 8);
        assert.deepEqual(voices.samples, ['srcn:00']);
        assert.deepEqual((await inspectChipFile(nsf)).samples, ['Square 1', 'Square 2', 'Triangle', 'Noise', 'DMC']);
        await assert.rejects(inspectChipFile(new Uint8Array(128)), /detect voices/);
        await prepareChipRenders(doc.inspection().score, 44100, async path => archive.embeddedFile(path));
        await prepareChipRenders(dmc.inspection().score, 44100, async () => nsf);
        assert.ok(leftChannel(doc, 44100).some(value => Math.abs(value) > 0.01));
        assert.ok(leftChannel(dmc, 44100).some(value => Math.abs(value) > 0.01));
    } finally {
        doc.free();
        dmc.free();
        archive.free();
    }
});
