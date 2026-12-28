import type { KitVoice, PresetDescriptor, PresetNode } from './preset-types.js';

export type KitBinding = { preset: string; voice_id: string; midi: number };
export type KitAlias = { note: string; midi: number; voice_id?: string };

export function kitVoices(preset: PresetDescriptor): KitVoice[] {
    const voices = preset.kitVoices ?? [];
    if (!Array.isArray(voices) || voices.length > 128) throw new Error('Invalid kit voice list');
    const ids = new Set<string>();
    const keys = new Set<number>();
    for (const voice of voices) {
        if (!voice || typeof voice.id !== 'string' || !/^[a-zA-Z0-9_.-]{1,96}$/.test(voice.id) ||
            !Number.isInteger(voice.note) || voice.note < 0 || voice.note > 127 ||
            ids.has(voice.id) || keys.has(voice.note)) {
            throw new Error('Kit voices need unique IDs and distinct MIDI triggers');
        }
        if (!voiceSample(preset.node ?? preset.graph, voice.note).length) {
            throw new Error(`Kit voice '${voice.id}' has no sample at MIDI ${voice.note}`);
        }
        ids.add(voice.id);
        keys.add(voice.note);
    }
    return voices;
}

function voiceSample(node: PresetNode | undefined, midi: number): unknown[] {
    if (!node) return [];
    if (node.type === 'composite') return node.children.flatMap(child => voiceSample(child, midi));
    if (node.type !== 'sampler') return [];
    return node.config.zones.filter(zone => midi >= (zone.keyRange?.low ?? 0) && midi <= (zone.keyRange?.high ?? 127))
        .map(zone => {
            const audio = ('sha256' in zone.audio && zone.audio.sha256) || zone.audio;
            return [audio, zone.pitch, zone.sampleRate, zone.loopPoints ?? zone.loop];
        });
}

export function kitPitch(midi: number): string {
    return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][midi % 12] + (Math.floor(midi / 12) - 1);
}

export function suggestKitAliases(preset: PresetDescriptor): Record<string, KitAlias> {
    const aliases: Record<string, KitAlias> = Object.create(null);
    for (const voice of kitVoices(preset)) {
        const slug = voice.alias ?? voice.id;
        let base = slug.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
        if (!/^[a-z]/.test(base) || /^(?:[a-g][0-9]+|for|when|rest|track|const)$/.test(base)) base = 'hit_' + base;
        let alias = base;
        for (let suffix = 2; aliases[alias]; suffix++) alias = base + '_' + suffix;
        aliases[alias] = { note: kitPitch(voice.note), midi: voice.note, voice_id: voice.id };
    }
    return aliases;
}

export function previewKitUpgrade(current: PresetDescriptor, next: PresetDescriptor, aliases: Record<string, KitAlias>) {
    const voices = new Map(kitVoices(next).map(voice => [voice.id, voice]));
    return Object.entries(aliases).map(([alias, old]) => {
        const replacement = old.voice_id ? voices.get(old.voice_id) : undefined;
        const nextSamples = replacement ? voiceSample(next.node ?? next.graph, replacement.note) : [];
        const changedSample = !replacement ||
            JSON.stringify(voiceSample(current.node ?? current.graph, old.midi)) !== JSON.stringify(nextSamples);
        return { alias, old, replacement, changedSample };
    });
}

export function validateKitBindings(preset: PresetDescriptor, bindings: readonly KitBinding[]) {
    if (!bindings.length) return;
    const voices = new Map(kitVoices(preset).map(voice => [voice.id, voice.note]));
    for (const binding of bindings) {
        const found = voices.get(binding.voice_id);
        if (found !== binding.midi) {
            throw new Error(`Kit voice '${binding.voice_id}' is ${found === undefined ? 'missing' : 'now at MIDI ' + found}; review the kit mapping before playing`);
        }
    }
}
