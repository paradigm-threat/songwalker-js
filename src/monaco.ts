/**
 * SongWalker language definition for Monaco Editor.
 * Provides syntax highlighting and basic auto-complete.
 */
import type * as monaco from 'monaco-editor';

export const LANGUAGE_ID = 'songwalker';

export const languageConfig: monaco.languages.LanguageConfiguration = {
    comments: {
        lineComment: '//',
    },
    brackets: [
        ['{', '}'],
        ['[', ']'],
        ['(', ')'],
    ],
    autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
    ],
    surroundingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
    ],
};

export const monarchTokens: monaco.languages.IMonarchLanguage = {
    defaultToken: '',
    ignoreCase: false,

    tokenizer: {
        root: [
            // Comments
            [/\/\/.*$/, 'comment'],

            // Note names: C3, Eb4, F#5, etc.
            [/\b[A-G][b#]?-?\d+\b/, 'variable.note'],

            // Property access must match before the standalone track keyword.
            [/\b(track)(\.)([\w.]+)/, ['keyword', 'delimiter', 'variable.property']],
            [/\b(song)(\.)([\w.]+)/, ['identifier', 'delimiter', 'variable.property']],

            // Keywords
            [/\b(track|const|let|for)\b/, 'keyword'],

            // Function/track calls: identifier followed by (
            [/[a-zA-Z_]\w*(?=\s*[\(*])/, 'entity.name.function'],

            // Identifiers
            [/[a-zA-Z_]\w*/, 'identifier'],

            // Numbers
            [/\d+(\.\d+)?/, 'number'],

            // Strings
            [/"([^"\\]|\\.)*"/, 'string'],
            [/'([^'\\]|\\.)*'/, 'string'],

            // Regex literals
            [/\/(?![\/\*])([^\/\\]|\\.)*\/[gimsuy]*/, 'regexp'],

            // Modifiers
            [/\*/, 'operator.velocity'],
            [/@/, 'operator.duration'],
            [/\^/, 'operator.transpose'],
            [/\//, 'operator.slash'],
            [/\.\.?/, 'operator.dot'],

            // Punctuation
            [/[{}()\[\]]/, '@brackets'],
            [/[;,]/, 'delimiter'],
        ],
    },
};

// Catppuccin Mocha-inspired theme for SongWalker
export const editorTheme: monaco.editor.IStandaloneThemeData = {
    base: 'vs-dark',
    inherit: true,
    rules: [
        { token: 'comment', foreground: '6c7086', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'cba6f7', fontStyle: 'bold' },
        { token: 'variable.note', foreground: '89b4fa', fontStyle: 'bold' },
        { token: 'variable.property', foreground: '94e2d5' },
        { token: 'entity.name.function', foreground: '89dceb' },
        { token: 'number', foreground: 'fab387' },
        { token: 'string', foreground: 'a6e3a1' },
        { token: 'regexp', foreground: 'f5c2e7' },
        { token: 'operator.velocity', foreground: 'f9e2af' },
        { token: 'operator.duration', foreground: 'f9e2af' },
        { token: 'operator.transpose', foreground: 'f9e2af' },
        { token: 'operator.slash', foreground: '6c7086' },
        { token: 'operator.dot', foreground: 'f9e2af' },
        { token: 'identifier', foreground: 'cdd6f4' },
        { token: 'delimiter', foreground: '6c7086' },
    ],
    colors: {
        'editor.background': '#181825',
        'editor.foreground': '#cdd6f4',
        'editor.lineHighlightBackground': '#1e1e2e',
        'editor.selectionBackground': '#45475a',
        'editorCursor.foreground': '#f5e0dc',
        'editorLineNumber.foreground': '#585b70',
        'editorLineNumber.activeForeground': '#a6adc8',
        'editor.inactiveSelectionBackground': '#313244',
    },
};

export const completionItems: Omit<monaco.languages.CompletionItem, 'range'>[] = [
    {
        label: 'track',
        kind: 17, // Keyword
        insertText: 'track ${1:name}(${2:params}) {\n\t$0\n}',
        insertTextRules: 4, // InsertAsSnippet
        detail: 'Define a new track',
        documentation: 'Defines a track that is scheduled when called.',
    },
    {
        label: 'const',
        kind: 17,
        insertText: 'const ${1:name} = ${0};',
        insertTextRules: 4,
        detail: 'Declare a constant',
    },
    {
        label: 'for',
        kind: 17,
        insertText: 'for (let ${1:i} = 0; ${1:i} < ${2:count}; ${1:i}++) {\n\t$0\n}',
        insertTextRules: 4,
        detail: 'For loop',
    },
    {
        label: 'track.root',
        kind: 9,
        insertText: 'track.root = ${1:A4};',
        insertTextRules: 4,
        detail: 'Set the track’s written pitch',
    },
    {
        label: 'track.transpose',
        kind: 9,
        insertText: 'track.transpose = ${1:target};',
        insertTextRules: 4,
        detail: 'Move the written root to a target pitch',
    },
    {
        label: 'library',
        kind: 1, // Function
        insertText: 'library("${1:Alias}", "${2:https://samples.example/index.json}", "${3:sha256}");',
        insertTextRules: 4,
        detail: 'Declare a pinned sample library',
    },
    {
        label: 'loadPreset',
        kind: 1,
        insertText: 'loadPreset("${0}")',
        insertTextRules: 4,
        detail: 'Load an instrument preset by name',
        documentation: 'Loads a preset from the catalog. Preset assets are prepared before playback.',
    },
    {
        label: 'Muted',
        kind: 1,
        insertText: 'Muted(${1:Oscillator()})',
        insertTextRules: 4,
        detail: 'Keep an instrument definition but render its binding silently',
        documentation: 'Song playback skips sound assets used only by this binding. The focused rack row can still audition the original definition.',
    },
    {
        label: 'Voice',
        kind: 1,
        insertText: "Voice({preset: '${1|soft,bright,robot|}'})",
        insertTextRules: 4,
        detail: 'Speak quoted English cues or sing them with ^pitch',
        documentation: 'Soft, bright, and robot are built-in starter voices. You can switch them, and their sound may change in future updates.',
    },
    {
        label: 'Chip',
        kind: 1,
        insertText: "Chip({file: '${1:music/theme.spc}', mode: '${2|song,sample|}'})",
        insertTextRules: 4,
        detail: 'Play an SPC or NSF chip render',
        documentation: 'Song mode plays the cached chip render. Sample mode plays one detected sample or voice at the written pitch.',
    },
    {
        label: 'Bass compressor',
        kind: 1,
        insertText: 'Compressor({threshold: ${1:-20}, ratio: 2.5, knee: 6, attack: 0.015, release: 0.12})',
        insertTextRules: 4,
        detail: 'Track compressor that preserves the bass attack',
    },
    {
        label: 'Lead compressor',
        kind: 1,
        insertText: 'Compressor({threshold: ${1:-18}, ratio: 2, knee: 8, attack: 0.01, release: 0.09})',
        insertTextRules: 4,
        detail: 'Gentle compression for a lead instrument',
    },
    {
        label: 'song.masterGainDb',
        kind: 9,
        insertText: 'song.masterGainDb = ${1:0};',
        insertTextRules: 4,
        detail: 'Apply fixed gain after the master compressor',
    },
    {
        label: 'song.peakCeilingDbtp',
        kind: 9,
        insertText: 'song.peakCeilingDbtp = ${1:-1};',
        insertTextRules: 4,
        detail: 'Enable the true-peak limiter on the authored mix',
    },
    {
        label: 'Oscillator',
        kind: 1,
        insertText: "Oscillator({type: '${1|sine,square,sawtooth,triangle|}'})",
        insertTextRules: 4,
        detail: 'Create an oscillator instrument',
        documentation: "Built-in oscillator preset. Options: type (waveform), attack, decay, sustain, release, detune, gain.",
    },
    {
        label: 'song.beatsPerMinute',
        kind: 9,
        insertText: 'song.beatsPerMinute = ${1:120};',
        insertTextRules: 4,
        detail: 'Set the song tempo in BPM',
    },
    {
        label: 'track.beatsPerMinute',
        kind: 9, // Property
        insertText: 'track.beatsPerMinute = ${1:120};',
        insertTextRules: 4,
        detail: 'Override tempo within this track call',
    },
    {
        label: 'song.tuningPitch',
        kind: 9,
        insertText: 'song.tuningPitch = ${1:440};',
        insertTextRules: 4,
        detail: 'Set the default A4 frequency',
    },
    {
        label: 'track.tuningPitch',
        kind: 9,
        insertText: 'track.tuningPitch = ${1:440};',
        insertTextRules: 4,
        detail: 'Override A4 frequency within this track call',
    },
    {
        label: 'track.effects',
        kind: 9,
        insertText: 'track.effects = [${1:echo}];',
        insertTextRules: 4,
        detail: 'Set effects for subsequent notes in this call',
    },
    {
        label: 'track.noteLength',
        kind: 9,
        insertText: 'track.noteLength = ${1:1/4};',
        insertTextRules: 4,
        detail: 'Set the default note length',
    },
    {
        label: 'track.instrument',
        kind: 9,
        insertText: 'track.instrument = ${1:inst};',
        insertTextRules: 4,
        detail: 'Set the track instrument',
    },
    {
        label: 'song.endMode',
        kind: 9,
        insertText: "song.endMode = '${1|gate,release,tail|}';",
        insertTextRules: 4,
        detail: "Set song end mode: 'gate', 'release', or 'tail'",
        documentation: "Controls output length. 'gate' = hard cut at last note-off, 'release' = wait for envelope release, 'tail' = wait for effects tail (default).",
    },
];

/**
 * Register the SongWalker language with Monaco.
 * Call this once after Monaco is loaded.
 */
export function registerSongwalkerLanguage(monacoInstance: typeof monaco): void {
    monacoInstance.languages.register({ id: LANGUAGE_ID, extensions: ['.sw'] });
    monacoInstance.languages.setLanguageConfiguration(LANGUAGE_ID, languageConfig);
    monacoInstance.languages.setMonarchTokensProvider(LANGUAGE_ID, monarchTokens);
    monacoInstance.editor.defineTheme('songwalker-dark', editorTheme);

    monacoInstance.languages.registerCompletionItemProvider(LANGUAGE_ID, {
        provideCompletionItems: (model, position) => {
            const word = model.getWordUntilPosition(position);
            const beforeWord = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
            const qualifier = beforeWord.match(/\b(?:track|song)\.$/)?.[0] ?? '';
            const range = {
                startLineNumber: position.lineNumber,
                endLineNumber: position.lineNumber,
                startColumn: word.startColumn - qualifier.length,
                endColumn: word.endColumn,
            };
            return {
                suggestions: completionItems.map(item => ({ ...item, range })),
            };
        },
    });
}
