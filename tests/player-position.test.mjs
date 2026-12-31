import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SongPlayer } from '../dist/player.js';
import { SongDocument, SongStream, initSync } from '../dist/wasm/songwalker_core.js';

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
    // song.beatsPerMinute = 11; was an old draft tempo
    song.beatsPerMinute = 120;
    tones();
    track tones() { [C4, E4]*8@4 4 }
`;

const routedSong = `
    const shared = Oscillator({type: 'sine'});
    const separate = Oscillator({type: 'sine'});
    song.beatsPerMinute = 120;
    verse(shared) 2;
    verse(shared) 2;
    chorus(separate) 2;
    track verse(inst) { lead(inst) }
    track chorus(inst) { lead(inst) }
    track lead(inst) { track.instrument = inst; A4@1.5 2 }
`;

test('the song renderer carries shared instrument identity through nested calls', () => {
    const doc = new SongDocument(routedSong);
    const full = doc.stream(44100, '[]');
    const muted = doc.stream(44100, '[]');
    const audition = doc.stream(44100, '[]');
    try {
        const { origins, score, instruments } = doc.inspection();
        const notes = origins.filter((_, index) => score.events[index].kind.Note);
        assert.deepEqual(notes.map(note => instruments[note.instrument].name), ['shared', 'shared', 'separate']);
        assert.deepEqual(notes.map(note => note.placement), [1, 3, 5]);
        muted.set_monitor_mix(false, new Uint32Array(), Uint32Array.of(notes[0].instrument), 0);
        audition.set_monitor_mix(true, Uint32Array.of(1, 3), new Uint32Array(), 0);
        for (const frame of [0, 44100, 97020]) {
            full.seek(frame); muted.seek(frame); audition.seek(frame);
            const unfiltered = full.next_stereo(512);
            assert.ok(unfiltered.some(value => value !== 0));
            if (frame < 88200) {
                assert.ok(muted.next_stereo(512).every(value => value === 0));
                assert.deepEqual(audition.next_stereo(512), unfiltered);
            } else {
                assert.deepEqual(muted.next_stereo(512), unfiltered);
                assert.ok(audition.next_stereo(512).every(value => value === 0));
            }
        }
    } finally { full.free(); muted.free(); audition.free(); doc.free(); }
});

test('Play Once drains the selected call tail without advancing into later notes', async () => {
    const phrase = `
        const tone = Oscillator({type: 'sine', gain: 0.3, release: 0.01});
        song.beatsPerMinute = 120;
        song.return = { bus: 'echo', gain: 0.4, effects: [Delay({ beats: 1, mix: 1 })] };
        1
        ping() 0.25;
        track ping() { track.instrument = tone; track.send = 'echo'; A3@0.15 0.25 }
    `;
    const later = `answer(); track answer() { track.instrument = tone; E6@3 3 }`;
    const document = new SongDocument(phrase + later);
    const reference = new SongDocument(phrase);
    const player = new SongPlayer();
    const tail = document.stream_with_tail(44100, '[]', 1.25);
    const expected = reference.stream_with_tail(44100, '[]', 1.25);
    try {
        assert.equal(tail.frames, expected.frames);
        tail.seek(22050);
        expected.seek(22050);
        while (tail.position < tail.frames) assert.deepEqual(tail.next_stereo(2048), expected.next_stereo(2048));
        await player.playDocument(document, '[]', { range: { start: 1, end: 1.25, ringOut: true } });
        const context = TestAudioContext.latest;
        const frameLength = context.sources[0].buffer.getChannelData(0).length;
        assert.ok(frameLength > 0);
        for (let i = 1; i <= 36; i++) {
            context.currentTime = i / 8;
            player.queueBlocks();
            for (const node of context.sources) {
                if (node.time + node.buffer.duration <= context.currentTime) node.onended?.();
            }
        }
        const audio = context.sources.flatMap(node => Array.from(node.buffer.getChannelData(0)));
        assert.equal(audio.length, tail.frames - 22050);
        assert.ok(audio.slice(5513).some(sample => Math.abs(sample) > 0.01), 'the tail should contain the audible delay');
        assert.ok(Math.abs(player.getCurrentBeat() - 1.25) < 1e-4);
        assert.equal(player.isPlaying, false);

        const next = context.sources.length;
        await player.playDocument(document, '[]', { range: { start: 1, end: 1.25, ringOut: true } });
        context.currentTime = context.sources[next].time + 0.2;
        player.pause();
        assert.ok(Math.abs(player.getCurrentBeat() - 1.25) < 1e-4, 'the playhead stays on the boundary during a tail');
        const resumed = context.sources.length;
        await player.resume();
        expected.seek(22050 + 8820);
        const continuation = expected.next_stereo(512).filter((_, index) => index % 2 === 0);
        assert.deepEqual(context.sources[resumed].buffer.getChannelData(0).slice(0, 512), continuation);
    } finally {
        player.stop();
        tail.free();
        expected.free();
        document.free();
        reference.free();
    }
});

test('a call loop wraps at the exact sample and the edited score is heard at its song position', async () => {
    const player = new SongPlayer();
    const doc = new SongDocument(routedSong);
    const revised = new SongDocument(routedSong.replace('A4@1.5', 'C5@1.5'));
    const expected = doc.stream(44100, '[]');
    const range = { start: 2, end: 2.0625, repeat: true };
    const frames = Math.floor(range.end * 22050) - 44100;
    const options = { range, mix: { placements: [1, 3] } };
    try {
        await player.playDocument(doc, '[]', options);
        const context = TestAudioContext.latest;
        const first = context.sources[0];
        expected.set_monitor_mix(true, Uint32Array.of(1, 3), new Uint32Array(), 0);
        expected.seek(44100);
        const reference = expected.next_stereo(frames);
        const buffer = first.buffer.getChannelData(0);
        assert.equal(buffer.length, 4096);
        assert.ok(reference.some(value => value !== 0));
        for (let i = 0; i < buffer.length; i++) assert.equal(buffer[i], reference[(i % frames) * 2]);
        context.currentTime = first.time + (frames + 30) / 44100;
        assert.ok(Math.abs(player.positionSeconds - (44100 + 30) / 44100) < 1e-9);

        const count = context.sources.length;
        await player.replaceDocument(revised, options);
        assert.ok(context.sources.length > count);
        const note = revised.stream(44100, '[]');
        try {
            note.set_monitor_mix(true, Uint32Array.of(1, 3), new Uint32Array(), 0);
            note.seek(44130);
            const referenceEdited = note.next_stereo(128);
            const latest = context.sources[count].buffer.getChannelData(0);
            for (let i = 0; i < 128; i++) assert.equal(latest[i], referenceEdited[i * 2]);
        } finally { note.free(); }
    } finally { player.stop(); expected.free(); doc.free(); revised.free(); }
});

test('an edit beyond the queued audio keeps existing buffers and uses the new score on schedule', async () => {
    const player = new SongPlayer();
    const original = new SongDocument(routedSong);
    const revised = new SongDocument(routedSong.replace('chorus(separate)', 'chorus(shared)'));
    try {
        await player.playDocument(original);
        const context = TestAudioContext.latest;
        const queued = [...context.sources];
        context.currentTime = queued[0].time + 0.05;
        const before = player.positionSeconds;
        await player.replaceDocument(revised, {});
        assert.equal(player.positionSeconds, before);
        assert.ok(queued.every(node => !node.stopped));
        assert.equal(context.sources.length, queued.length);
    } finally { player.stop(); original.free(); revised.free(); }
});

test('changing the mix in a running loop keeps queued audio contiguous', async () => {
    const doc = new SongDocument(routedSong);
    const player = new SongPlayer();
    const setInterval = window.setInterval;
    let tick;
    window.setInterval = callback => { tick = callback; return 1; };
    try {
        await player.playDocument(doc, '[]', { range: { start: 2, end: 2.125, repeat: true } });
        const context = TestAudioContext.latest;
        const queued = [...context.sources];
        const muted = doc.inspection().instruments.findIndex(instrument => instrument.name === 'shared');
        await player.setMonitorMix({ mutedInstruments: [muted] });
        context.currentTime = queued[0].time + 0.22;
        tick();
        const last = queued.at(-1);
        const next = context.sources[queued.length];
        assert.equal(next.time, last.time + last.buffer.duration);
        assert.ok(queued.every(source => !source.stopped));
        assert.ok(context.sources.at(-1).buffer.getChannelData(0).every(sample => sample === 0));
    } finally { window.setInterval = setInterval; player.stop(); doc.free(); }
});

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

test('repeated seeks schedule only the last requested position and Stop cancels a pending seek', async () => {
    const player = new SongPlayer();
    await player.playSource(song);
    const context = TestAudioContext.latest;
    const queued = context.sources.length;
    const first = player.seekToSeconds(0.75);
    const latest = player.seekToSeconds(0.25);
    await Promise.all([first, latest]);
    assert.equal(player.positionSeconds, 0.25);
    assert.ok(context.sources.length > queued);
    const reference = new SongStream(song, 44100, '[]');
    try {
        reference.seek(11025);
        const expected = reference.next_stereo(64);
        const actual = context.sources[queued].buffer.getChannelData(0);
        for (let i = 0; i < 64; i++) assert.equal(actual[i], expected[i * 2]);
    } finally { reference.free(); }

    const beforeStop = context.sources.length;
    const pending = player.seekToSeconds(0.5);
    player.stop();
    await pending;
    assert.equal(player.isPlaying, false);
    assert.equal(context.sources.length, beforeStop);
});

test('an edit during a pending seek plays the revised score at the requested position', async () => {
    const player = new SongPlayer();
    const original = new SongDocument(routedSong);
    const revised = new SongDocument(routedSong.replace('A4@1.5', 'C5@1.5'));
    const reference = revised.stream(44100, '[]');
    try {
        await player.playDocument(original);
        const context = TestAudioContext.latest;
        const queued = context.sources.length;
        const seek = player.seekToSeconds(1.25);
        await Promise.all([seek, player.replaceDocument(revised, {})]);
        assert.equal(player.isPlaying, true);
        assert.equal(player.positionSeconds, 1.25);
        reference.seek(55125);
        const expected = reference.next_stereo(64);
        const actual = context.sources[queued].buffer.getChannelData(0);
        for (let i = 0; i < 64; i++) assert.equal(actual[i], expected[i * 2]);
    } finally { player.stop(); original.free(); revised.free(); reference.free(); }
});
