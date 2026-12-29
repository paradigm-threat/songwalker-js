import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    initSync, openSongArchive, SongArchiveBuilder, SongDocument, SongStream, supports_vocal_instrument,
} from '../dist/index.js';

initSync({ module: readFileSync(new URL('../dist/wasm/songwalker_core_bg.wasm', import.meta.url)) });

const song = `
    const speaker = Voice({ preset: "robot", formantScale: 1.2, overlap: "hold", breath: 0.4 });
    phrase(); track phrase() {
        track.instrument = speaker;
        "Night is here." 2
        "Hel-"^E4@2 1
        "lo"^G4@2 2
    }
`;

test('voice archives reopen offline and receivers match the host at a seek into the bend', () => {
    assert.equal(supports_vocal_instrument(), true);
    const archive = new SongArchiveBuilder('voice.sw');
    archive.append('voice.sw', new TextEncoder().encode(song));
    const reopened = openSongArchive(archive.finish());
    const doc = new SongDocument(reopened.playbackSource());
    const host = doc.stream(24000, '[]');
    const receiver = SongStream.from_package(doc.package_bytes(), 24000, '[]');
    try {
        assert.equal(reopened.source(), song);
        const voice = doc.inspection().score.events.find(event => event.kind.Note?.instrument.voice_cue).kind.Note;
        assert.equal(voice.instrument.voice.preset, 'robot');
        assert.equal(voice.instrument.voice.formant_scale, 1.2);
        assert.deepEqual(doc.inspection().required_presets, []);
        const pcm = [];
        for (let offset = 0; offset < 42000; offset += 1024) pcm.push(...host.next_stereo(1024));
        for (const offset of [1200, 25321, 38000]) {
            receiver.seek(offset);
            const output = [...receiver.next_stereo(512)];
            assert.deepEqual(output, pcm.slice(offset * 2, (offset + 512) * 2));
            assert.ok(output.some(sample => Math.abs(sample) > 0.003));
        }
    } finally {
        receiver.free();
        host.free();
        doc.free();
        reopened.free();
        archive.free();
    }
});
