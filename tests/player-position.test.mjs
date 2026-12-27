import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SongPlayer } from '../dist/player.js';
import { SongStream, initSync } from '../dist/wasm/songwalker_core.js';

initSync({ module: readFileSync(new URL('../dist/wasm/songwalker_core_bg.wasm', import.meta.url)) });

class TestAudioContext {
    static latest;
    currentTime = 0;
    state = 'running';
    destination = {};
    sources = [];

    constructor() { TestAudioContext.latest = this; }
    createAnalyser() { return { connect() {} }; }
    createGain() { return { connect() {} }; }

    createBuffer(channels, length, sampleRate) {
        assert.equal(channels, 2);
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return { duration: length / sampleRate, getChannelData: index => data[index] };
    }

    createBufferSource() {
        const source = {
            onended: null,
            connect() {},
            disconnect() {},
            stop() { this.stopped = true; },
            start(time) { this.time = time; },
        };
        this.sources.push(source);
        return source;
    }
}

globalThis.AudioContext = TestAudioContext;
globalThis.window = { setInterval: () => 1, clearInterval: () => {} };
const song = `
    // track.beatsPerMinute = 11; was an old draft tempo
    track.beatsPerMinute = 120;
    tones();
    track tones() { [C4, E4]*8@4 4 }
`;

test('bounded WASM PCM blocks are identical after seeking', () => {
    const first = new SongStream(song, 44100, '[]');
    const resumed = new SongStream(song, 44100, '[]');
    try {
        assert.equal(first.bpm, 120);
        assert.equal(first.next_stereo(9000).length, 8192);
        const expected = first.next_stereo(128);
        resumed.seek(4096);
        assert.deepEqual(resumed.next_stereo(128), expected);
        resumed.seek(0);
        assert.equal(resumed.position, 0);
        assert.ok(expected.some(value => value !== 0));
    } finally {
        first.free();
        resumed.free();
    }
});

test('paused playback resumes exactly at the audible frame and ignores stale chunk completion', async () => {
    const player = new SongPlayer();
    await player.playSource(song);
    const context = TestAudioContext.latest;
    const played = [...context.sources];
    const first = played[0];
    assert.ok(played.length < 5, 'only a small stream buffer is queued initially');
    assert.equal(player.currentBPM, 120);
    const staleEnded = first.onended;
    context.currentTime = first.time + 0.25;
    player.pause();
    context.currentTime += 2;
    assert.equal(player.positionSeconds, 0.25);
    assert.equal(player.getCurrentBeat(), 0.5);
    assert.ok(played.every(source => source.stopped));

    await player.resume();
    const resumed = context.sources[played.length];
    const check = new SongStream(song, 44100, '[]');
    check.seek(11025);
    const block = check.next_stereo(4096);
    check.free();
    assert.equal(resumed.buffer.getChannelData(0)[17], block[34]);
    staleEnded();
    assert.equal(player.isPlaying, true);
    player.seekToSeconds(0.125);
    assert.equal(player.positionSeconds, 5513 / 44100);
    player.stop();
    assert.equal(player.positionSeconds, 0);
    const count = context.sources.length;
    await player.resume();
    assert.equal(context.sources.length, count);
});

test('a delayed audio resume cannot restart a stopped score', async () => {
    const player = new SongPlayer();
    await player.playSource(song);
    player.pause();
    const context = TestAudioContext.latest;
    const count = context.sources.length;
    context.state = 'suspended';
    let unlock;
    context.resume = () => new Promise(resolve => { unlock = resolve; });
    const pending = player.resume();
    player.stop();
    unlock();
    await pending;
    assert.equal(player.isPlaying, false);
    assert.equal(context.sources.length, count);
});
