export const ASSET_BYTES = 32 * 1024 * 1024;
export const DESCRIPTOR_BYTES = 2 * 1024 * 1024;

export async function readAsset(response: Response, limit = ASSET_BYTES): Promise<ArrayBuffer> {
    const size = Number(response.headers.get('Content-Length') ?? 0);
    if (size > limit) throw new Error('Songwalker asset exceeds its download budget');
    if (!response.body) throw new Error('Songwalker asset has no readable response body');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > limit) {
                await reader.cancel().catch(() => {});
                throw new Error('Songwalker asset exceeds its download budget');
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const data = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return data.buffer;
}

export type AssetReader = (url: string, limit: number, digest?: string) => Promise<ArrayBuffer>;

export interface SampleLibrary {
    alias: string;
    index: string;
    sha256: string;
    mirrors?: string[];
}

const HEX_DIGEST = /^[0-9a-f]{64}$/i;
const MAX_VERIFIED_CACHE_BYTES = 32 * 1024 * 1024;

export async function digestHex(data: ArrayBuffer): Promise<string> {
    if (!globalThis.crypto?.subtle) throw new Error('Sample verification needs a secure browser context');
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data));
    return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function download(
    url: string, limit: number, timeoutMs: number, signal?: AbortSignal, redirect: RequestRedirect = 'follow',
): Promise<ArrayBuffer> {
    if (signal?.aborted) throw signal.reason;
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
        const response = await fetch(url, { credentials: 'omit', redirect, signal: controller.signal });
        if (!response.ok) throw new Error(`Sample asset returned HTTP ${response.status}`);
        return await readAsset(response, limit);
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', cancel);
    }
}

export function assetReader(signal?: AbortSignal): AssetReader {
    return async (url, limit, digest) => {
        const bytes = await download(url, limit, 10_000, signal);
        if (digest && (!HEX_DIGEST.test(digest) || await digestHex(bytes) !== digest.toLowerCase())) {
            throw new Error('Sample asset does not match its SHA-256 digest');
        }
        return bytes;
    };
}

export const fetchAsset = assetReader();

function indexUrl(value: string, base: string): URL {
    const url = new URL(value, base);
    const sameOriginDev = url.protocol === 'http:' && url.origin === new URL(base).origin
        && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!sameOriginDev && url.protocol !== 'https:') || url.username || url.password || url.hash) {
        throw new Error('Sample indexes require HTTPS URLs');
    }
    return url;
}

/** Verify each fetch against its root index. Matching bytes from any mirror share one cache entry. */
export class SampleAssetCache {
    private readonly cache = new Map<string, ArrayBuffer>();
    private readonly inFlight = new Map<string, Promise<ArrayBuffer>>();
    private bytes = 0;

    async read(locations: URL[], digest: string, limit: number, signal?: AbortSignal): Promise<ArrayBuffer> {
        if (!HEX_DIGEST.test(digest)) throw new Error('Invalid sample SHA-256 digest');
        if (signal?.aborted) throw signal.reason;
        digest = digest.toLowerCase();
        const cached = this.cache.get(digest);
        if (cached && cached.byteLength <= limit) {
            this.cache.delete(digest);
            this.cache.set(digest, cached);
            return cached.slice(0);
        }
        // Keep failures from a particular origin list isolated from other declared mirrors.
        const key = JSON.stringify([digest, limit, locations.map(url => url.href)]);
        if (signal) return (await this.fetchFromMirrors(locations, digest, limit, signal)).slice(0);
        let pending = this.inFlight.get(key);
        if (!pending) {
            pending = this.fetchFromMirrors(locations, digest, limit).finally(() => this.inFlight.delete(key));
            this.inFlight.set(key, pending);
        }
        return (await pending).slice(0);
    }

    private async fetchFromMirrors(locations: URL[], digest: string, limit: number, signal?: AbortSignal): Promise<ArrayBuffer> {
        for (const url of locations) {
            if (signal?.aborted) throw signal.reason;
            try {
                const bytes = await download(url.href, limit, 5000, signal, 'error');
                if (await digestHex(bytes) !== digest) continue;
                if (signal?.aborted) throw signal.reason;
                if (bytes.byteLength <= MAX_VERIFIED_CACHE_BYTES && !this.cache.has(digest)) {
                    for (const [oldDigest, old] of this.cache) {
                        if (this.bytes + bytes.byteLength <= MAX_VERIFIED_CACHE_BYTES) break;
                        this.cache.delete(oldDigest);
                        this.bytes -= old.byteLength;
                    }
                    this.cache.set(digest, bytes);
                    this.bytes += bytes.byteLength;
                }
                return bytes;
            } catch (error) {
                if (signal?.aborted) throw error;
            }
        }
        throw new Error('No source could supply the verified sample asset');
    }
}

/** The root index authenticates all subordinate indexes, descriptors, and external sample bytes. */
export function pinnedAssets(
    library: SampleLibrary, base: string, cache: SampleAssetCache, signal?: AbortSignal, readAsset?: AssetReader,
) {
    const root = indexUrl(library.index, base);
    const indexes = [root, ...(library.mirrors ?? []).map(value => indexUrl(value, base))];
    const directories = indexes.map(url => new URL('.', url));
    const [directory] = directories;
    let indexBytes: Promise<ArrayBuffer> | undefined;
    let assets: Record<string, string> | undefined;

    const readVerified = (locations: URL[], digest: string, limit: number) =>
        readAsset ? readAsset(locations[0].href, limit, digest) : cache.read(locations, digest, limit, signal);

    const loadIndex = () => {
        indexBytes ??= readVerified(indexes, library.sha256, DESCRIPTOR_BYTES).then(bytes => {
            const index: unknown = JSON.parse(new TextDecoder().decode(bytes));
            if (!index || typeof index !== 'object' || !('integrity' in index)
                || !index.integrity || typeof index.integrity !== 'object' || Array.isArray(index.integrity)) {
                throw new Error('A pinned library index requires an integrity map');
            }
            assets = index.integrity as Record<string, string>;
            return bytes;
        }).catch(error => {
            indexBytes = undefined;
            throw error;
        });
        return indexBytes;
    };

    const read: AssetReader = async (value, limit, claimedDigest) => {
        const url = new URL(value);
        if (url.href === root.href) return (await loadIndex()).slice(0);
        await loadIndex();
        if (!url.href.startsWith(directory.href) || url.search || url.hash) {
            throw new Error('A pinned sample asset must be within the library directory');
        }
        const path = url.href.slice(directory.href.length);
        const digest = assets && Object.prototype.hasOwnProperty.call(assets, path) ? assets[path] : undefined;
        if (typeof digest !== 'string' || !HEX_DIGEST.test(digest)
            || (claimedDigest && claimedDigest.toLowerCase() !== digest.toLowerCase())) {
            throw new Error(`Sample library has no matching digest for ${path}`);
        }
        return readVerified(directories.map(dir => new URL(path, dir)), digest, limit);
    };
    return { root: root.href, directory: directory.href, read };
}
