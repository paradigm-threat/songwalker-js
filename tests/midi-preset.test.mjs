import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { initSync, MidiPreset } from '../dist/wasm/songwalker_core.js';

initSync({ module: readFileSync(new URL('../dist/wasm/songwalker_core_bg.wasm', import.meta.url)) });

test('a reusable prepared composite holds and releases its synth and sampled layers together', () => {
    const rate = 8000;
    const synth = {
        type: 'oscillator', waveform: 'sine', mixer: 0.2,
        attack: 0.01, decay: 0.01, sustain: 1, release: 0.1,
    };
    const sampler = {
        type: 'sampler', envelope: { attack: 0.01, decay: 0.01, sustain: 1, release: 0.14 },
        zones: [{
            keyRangeLow: 48, keyRangeHigh: 84, rootNote: 69, fineTuneCents: 0, sampleRate: rate,
            loopStart: 0, loopEnd: 800,
            samples: Array.from({length: 800}, (_, frame) => 0.2 * Math.cos(2 * Math.PI * 0.055 * frame)),
        }],
    };
    const prepare = children => new MidiPreset('Held', JSON.stringify([
        { name: 'Held', presetType: 'composite', mode: 'layer', children },
    ]));
    const hybrid = prepare([synth, sampler]);
    const pure = prepare([synth]);
    const start = (preset, velocity = 100) => preset.start('A4', velocity, 440, rate, '{"waveform":"sine"}');
    const held = start(hybrid);
    const quiet = start(hybrid, 50);
    const control = start(pure);
    try {
        const block = new Float32Array(256);
        for (let i = 0; i < 40; i++) {
            block.set(held.render(256));
            quiet.render(256);
            control.render(256);
        }
        assert.equal(held.finished, false);
        assert.ok(block.some(value => Math.abs(value) > 0.08));
        assert.notDeepEqual(held.render(256), control.render(256));
        assert.ok(Math.max(...quiet.render(256).map(Math.abs)) < Math.max(...held.render(256).map(Math.abs)));
        held.release();
        assert.equal(held.finished, false);
        for (let i = 0; i < 6; i++) held.render(256);
        assert.equal(held.finished, true);
        assert.equal(quiet.finished, false);
    } finally {
        held.free(); quiet.free(); control.free(); hybrid.free(); pure.free();
    }
});
