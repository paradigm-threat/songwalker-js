import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { PresetLoader } from '../dist/preset-loader.js';

test('verified sample falls back after a corrupt primary and caches only the valid bytes', async t => {
    const fixture = Uint8Array.of(1, 2, 3, 4);
    const calls = [];
    const decoded = { length: 1, numberOfChannels: 1 };
    const loader = new PresetLoader('https://catalog.invalid');
    loader.setAudioContext({
        async decodeAudioData(buffer) {
            assert.deepEqual(new Uint8Array(buffer), fixture);
            return decoded;
        },
    });
    t.mock.method(globalThis, 'fetch', async url => {
        calls.push(url.hostname);
        return new Response(url.hostname === 'cdn.invalid' ? Uint8Array.of(0, 2, 3, 4) : fixture);
    });
    const sample = {
        type: 'verified-sample', codec: 'wav', bytes: fixture.length,
        origins: ['https://cdn.invalid/sample.wav', 'https://pages.invalid/sample.wav'],
        sha256: createHash('sha256').update(fixture).digest('hex'),
    };
    assert.equal(await loader.decodeAudio(sample), decoded);
    assert.equal(await loader.decodeAudio(sample), decoded);
    assert.deepEqual(calls, ['cdn.invalid', 'pages.invalid']);
    await assert.rejects(loader.decodeAudio({ ...sample, sha256: '0'.repeat(64) }), /No verified sample origin/);
});
