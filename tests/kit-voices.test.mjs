import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestKitAliases, previewKitUpgrade, validateKitBindings } from '../dist/index.js';

const kit = (id, note, label, sample = 'original.wav') => ({
    format: 'songwalker-preset', version: 1, name: 'Fixture Kit', category: 'sampler', tags: ['drums'],
    kitVoices: [{ id, note, label, alias: 'kick' }],
    node: { type: 'sampler', config: { oneShot: true, zones: [{
        keyRange: { low: note, high: note }, pitch: { rootNote: 36 }, sampleRate: 48000,
        audio: { type: 'external', path: sample },
    }] } },
});

test('kit upgrades compare stable voices and key or sample changes without replacing authors’ aliases', () => {
    const original = kit('kick.main',36,'Kick');
    const renamed = kit('kick.main',36,'Deep Kick');
    const custom = { k: suggestKitAliases(original).kick };
    const [rename] = previewKitUpgrade(original,renamed,custom);
    assert.equal(rename.alias,'k');
    assert.equal(rename.replacement.note,36);
    assert.equal(rename.changedSample,false);
    const [moved] = previewKitUpgrade(original,kit('kick.main',38,'Deep Kick'),custom);
    assert.equal(moved.replacement.note,38);
    const [newSample] = previewKitUpgrade(original,kit('kick.main',36,'Deep Kick','new.wav'),custom);
    assert.equal(newSample.changedSample,true);
    const [removed] = previewKitUpgrade(original,kit('kick.other',36,'Kick'),custom);
    assert.equal(removed.replacement,undefined);
    assert.doesNotThrow(() => validateKitBindings(renamed,[{preset:'Fixture Kit',voice_id:'kick.main',midi:36}]));
    assert.throws(() => validateKitBindings(kit('kick.main',38,'Kick'),[{preset:'Fixture Kit',voice_id:'kick.main',midi:36}]), /review the kit mapping/i);
});
