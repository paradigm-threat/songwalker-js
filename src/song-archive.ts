import { SongArchive, SongArchiveBuilder } from './wasm/songwalker_core.js';
import { SampleAssetCache, type AssetReader } from './sample-assets.js';

export const SONG_ARCHIVE_LIMIT = 5_000_000;
const archiveBase = 'https://songwalker-archive.invalid/';

interface ArchiveAsset {
    path: string;
    reference?: string;
    sha256: string;
    size: number;
    storage: { embedded: { packed_bytes: number } } | { external: { url: string } };
}

export interface SongArchiveManifest {
    entry: string;
    files: ArchiveAsset[];
}

export class OpenSongArchive {
    readonly manifest: SongArchiveManifest;
    private readonly assets = new Map<string, ArchiveAsset>();
    private readonly verifiedAssets = new SampleAssetCache();

    constructor(private readonly archive: SongArchive) {
        this.manifest = JSON.parse(archive.manifest_json()) as SongArchiveManifest;
        try {
            for (const asset of this.manifest.files) {
                if (!asset.reference) continue;
                const url = new URL(asset.reference, archiveBase).href;
                if (this.assets.has(url)) throw new Error('The archive has ambiguous sample references');
                this.assets.set(url, asset);
            }
        } catch (error) {
            archive.free();
            throw error;
        }
    }

    /** Read one verified embedded file, including project assets and source files. */
    embeddedFile(path: string): Uint8Array {
        return this.archive.file(path);
    }

    source(path = this.manifest.entry): string {
        return this.archive.source(path);
    }

    playbackSource(editedSource?: string): string {
        return this.archive.playback_source(editedSource);
    }

    assetOptions(signal?: AbortSignal) {
        const readAsset: AssetReader = async (reference, limit, digest) => {
            const asset = this.assets.get(new URL(reference, archiveBase).href);
            if (signal?.aborted) throw signal.reason;
            if (!asset || asset.size > limit || (digest && asset.sha256 !== digest.toLowerCase())) {
                throw new Error('The archive has no matching sample asset');
            }
            if ('external' in asset.storage) {
                const result = await this.verifiedAssets.read(
                    [new URL(asset.storage.external.url)], asset.sha256, asset.size, signal,
                );
                if (result.byteLength !== asset.size) throw new Error('The linked sample has the wrong size');
                return result;
            }
            return this.archive.file(asset.path).slice().buffer;
        };
        return { baseUrl: archiveBase, readAsset, signal };
    }

    /** Save the loaded project, keeping its assets, links, and included source files. */
    save(editedSource: string): Uint8Array {
        const builder = new SongArchiveBuilder(this.manifest.entry);
        try {
            for (const file of this.manifest.files) {
                if ('external' in file.storage) {
                    builder.link(file.path, file.reference!, file.storage.external.url, file.sha256, file.size);
                    continue;
                }
                const bytes = file.path === this.manifest.entry
                    ? new TextEncoder().encode(editedSource)
                    : this.archive.file(file.path);
                builder.append(file.path, bytes, file.reference);
            }
            return builder.finish();
        } finally {
            builder.free();
        }
    }

    free(): void {
        this.archive.free();
    }
}

export function openSongArchive(bytes: Uint8Array): OpenSongArchive {
    return new OpenSongArchive(new SongArchive(bytes));
}
