# songwalker-js

SongWalker music programming library for the browser. Provides audio playback and preset loading via WebAssembly.

## Installation

```bash
npm install songwalker-js
```

## Usage

### Basic Playback

```typescript
import { SongPlayer, initWasm } from 'songwalker-js';

// Initialize WASM (required before playback)
await initWasm();

// Create player and play a song
const player = new SongPlayer();
await player.playSource(`
  song.timing = "explicit";
  const tone = Oscillator({ type: 'square' });
  track.beatsPerMinute = 120;

  melody();

  track melody() {
    track.instrument = tone;
    C4 1
    D4 1
    E4 1
    F4 1
    G4
  }
`);
```

Declare instruments as named song-level constants and assign them at the start of
the track that plays them. Pass an instrument as an argument when the same track
function needs different sounds at different calls.

Explicit timing advances only on a wait or step. Independent notes written
side by side sound together. A whitespace chord such as [C4 E4 G4]@1 shares a
one-beat length. Use convert_song_timing or convert_archive_timing to make an
explicit-timing copy of an older song. The original keeps its legacy timing.

Kit descriptors can publish kitVoices with stable IDs, display labels, and MIDI
triggers. suggestKitAliases creates an editable source mapping. previewKitUpgrade
compares the existing and proposed presets by voice ID and reports changed samples
or missing voices. The source mapping is saved with the pinned kit revision.

### Preset Loading

```typescript
import { PresetLoader, initWasm } from 'songwalker-js';

await initWasm();

// Create loader pointing to a preset library
const loader = new PresetLoader('https://example.com/presets');

// Load the root index and enable a library
await loader.loadRootIndex();
await loader.enableLibrary('FluidR3_GM');

// Search for presets
const pianos = loader.search({ tags: ['piano'] });

// Load a specific preset
const preset = await loader.loadPreset('FluidR3_GM/Acoustic Grand Piano');
```

### Monaco Editor Integration

```typescript
import * as monaco from 'monaco-editor';
import { registerSongwalkerLanguage } from 'songwalker-js/monaco';

// Register the SongWalker language with Monaco
registerSongwalkerLanguage(monaco);

// Create an editor with the SongWalker language
monaco.editor.create(container, {
  language: 'songwalker',
  theme: 'songwalker-dark',
});
```

## Exports

### Main (`songwalker-js`)

- `SongPlayer` — Audio player class
- `PresetLoader` — Preset fetching and caching
- `initWasm` / `initSync` — WASM initialization
- `compile_song` — Compile .sw source to events
- `render_song_samples` / `render_song_wav` — Render to audio
- All preset types (`PresetDescriptor`, `PresetIndex`, etc.)

### Track playback

`SongDocument.inspection()` lists the placed calls and instrument bindings.
Pass their indexes to `SongPlayer.playDocument` as monitoring options. A range
uses song beats and may play once or repeat. The renderer retains the song
clock and processes all voices through its normal mixer.

```ts
await player.playDocument(document, preparedPresets, {
    range: { start: call.beat, end: call.end_beat, repeat: true },
    mix: { placements: selectedLaneCalls, mutedInstruments: [], backing: 0 },
});
```

Use `setMonitorMix()` to change the mix and `replaceDocument()` to apply a
committed edit to the playing song. Prepare new assets first if its referenced
presets or libraries have changed.

### Monaco (`songwalker-js/monaco`)

- `registerSongwalkerLanguage()` — Register language with Monaco
- `LANGUAGE_ID` — Language identifier (`'songwalker'`)
- `languageConfig` — Monaco language configuration
- `monarchTokens` — Syntax highlighting tokens
- `editorTheme` — Catppuccin Mocha theme
- `completionItems` — Auto-complete items

## License

MIT

---

> *"Perfection is achieved, not when there is nothing more to add,*
> *but when there is nothing left to take away."*
>
> — Antoine de Saint-Exupéry

## Play a Songwalker archive

After initializing the WASM engine, use `openSongArchive(bytes)` with a `Uint8Array` from a `.swa` download or file. Create a `SongDocument` from `archive.playbackSource()`, inspect its presets and libraries, and pass `archive.assetOptions(signal)` to `SongPresetPreparation.prepare()` together with those libraries. Then play the document with the prepared presets. The archive resolves embedded assets locally and verifies every linked asset against the manifest.

Use `archive.source()` to retrieve the editable entry and `archive.save(editedSource)` to keep the archive's files and links while editing that entry. Free the archive and document when finished.
