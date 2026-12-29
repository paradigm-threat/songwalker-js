import assert from 'node:assert/strict';
import test from 'node:test';
import { registerSongwalkerLanguage } from '../dist/monaco.js';

test('the editor registers canonical Songwalker completions', () => {
    let language;
    let completionProvider;
    registerSongwalkerLanguage({
        languages: {
            register: config => { language = config; },
            setLanguageConfiguration() {},
            setMonarchTokensProvider() {},
            registerCompletionItemProvider: (_, provider) => { completionProvider = provider; },
        },
        editor: { defineTheme() {} },
    });
    assert.deepEqual(language, { id: 'songwalker', extensions: ['.sw'] });
    const { suggestions } = completionProvider.provideCompletionItems(
        {
            getWordUntilPosition: () => ({ startColumn: 9, endColumn: 13 }),
            getLineContent: () => '  track.note',
        },
        { lineNumber: 2, column: 13 },
    );
    const names = suggestions.map(item => item.label);
    assert.ok(names.includes('track.noteLength'));
    assert.ok(names.includes('for'));
    assert.ok(!names.includes('track.duration'));
    assert.ok(names.includes('track.effects'));
    assert.ok(names.includes('song.beatsPerMinute'));
    assert.ok(!names.includes('song.trackState'));
    assert.ok(!names.includes('rest'));
    assert.deepEqual(suggestions.find(item => item.label === 'track.noteLength').range, {
        startLineNumber: 2, endLineNumber: 2, startColumn: 3, endColumn: 13,
    });
});
