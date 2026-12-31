import assert from 'node:assert/strict';
import test from 'node:test';
import { packPhraseAnalysis, unpackPhraseAnalysis } from '../dist/phrase-analysis.js';

test('compressed pitch points preserve note timing, rests and waveform binding', () => {
    const contour = [0, 10, 20, 30, null, null, null].map((cents, index) => ({
        at: index * 220 / 22050,
        hz: cents === null ? 0 : 440 * 2 ** (cents / 1200),
    }));
    const analysis = {
        notes: [{start: 0, end: 0.045, pitch: 69, strength: 0.9}],
        review: [{start: 0.025, end: 0.045}],
        confidence: 89,
        contour,
    };
    const digest = 'a'.repeat(64);
    const stored = packPhraseAnalysis(analysis, digest, 1540, true);
    assert.ok(stored.points.length < contour.length);
    assert.deepEqual(unpackPhraseAnalysis(stored, digest, 1540), analysis);
    assert.throws(() => unpackPhraseAnalysis(stored, 'b'.repeat(64), 1540), /does not match/);
    assert.throws(() => unpackPhraseAnalysis(stored, digest, 2000), /does not match/);
});
