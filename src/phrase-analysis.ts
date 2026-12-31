import type { PhrasePlayback } from './preset-types.js';

export type DetectedNote = { start: number; end: number; pitch: number; strength: number; bend_start?: number };
export type PhraseAnalysis = {
    confidence: number;
    contour: PhrasePlayback['contour'];
    notes: DetectedNote[];
    review: Array<{ start: number; end: number }>;
};
export type PhraseAnalysisRef = { path: string; sha256: string };
type Point = [frame: number, cents: number | null, reference?: number];
export type StoredPhraseAnalysis = Omit<PhraseAnalysis, 'contour'> & {
    version: 1;
    analyzer: 'songwalker-melody-v1';
    sourceSha256: string;
    frames: number;
    rate: 22050;
    points: Point[];
};

export const NOTE_CONFIDENCE_THRESHOLD = 65;
const RATE = 22050;
const HOP = 220;
const MAX_FRAMES = RATE * 30;
const cents = (hz: number) => Math.round(1200 * Math.log2(hz / 440));
const frequency = (pitch: number) => 440 * 2 ** (pitch / 1200);

export function packPhraseAnalysis(analysis: PhraseAnalysis, sourceSha256: string, frames: number, simplify: boolean): StoredPhraseAnalysis {
    const points = analysis.contour.map(({ at, hz, referenceHz }): Point => {
        const frame = Math.round(at * RATE);
        const pitch = hz > 0 ? cents(hz) : null;
        return referenceHz ? [frame, pitch, cents(referenceHz)] : [frame, pitch];
    });
    // Remove only exact linear runs. With integer cents this introduces no extra
    // contour error, and preserves extrema, rests, and reference boundaries.
    const kept: Point[] = [];
    for (const point of points) {
        const a = kept.at(-2);
        const b = kept.at(-1);
        if (simplify && a && b && a[2] === b[2] && b[2] === point[2] &&
            ((a[1] === null && b[1] === null && point[1] === null) ||
            (a[1] !== null && b[1] !== null && point[1] !== null &&
                (b[1] - a[1]) * (point[0] - b[0]) === (point[1] - b[1]) * (b[0] - a[0]))) &&
            (b[0] - a[0]) % HOP === 0 && (point[0] - b[0]) % HOP === 0) {
            kept.pop();
        }
        kept.push(point);
    }
    return { version: 1, analyzer: 'songwalker-melody-v1', rate: RATE, sourceSha256, frames,
        points: kept, confidence: analysis.confidence, notes: analysis.notes, review: analysis.review };
}

export function unpackPhraseAnalysis(value: StoredPhraseAnalysis, digest: string, frames: number): PhraseAnalysis {
    const inRange = (value: number, low: number, high: number) => Number.isFinite(value) && value >= low && value <= high;
    const span = (start: number, end: number) => inRange(start, 0, frames / RATE) && inRange(end, start, frames / RATE);
    if (!value || value.version !== 1 || value.analyzer !== 'songwalker-melody-v1' ||
        value.sourceSha256 !== digest || value.rate !== RATE ||
        !Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES || value.frames !== frames ||
        !inRange(value.confidence, 0, 100) || !Array.isArray(value.points) ||
        value.points.length > Math.ceil(frames / HOP) || !Array.isArray(value.notes) || value.notes.length > 2048 ||
        !Array.isArray(value.review) || value.review.length > 2048 ||
        !value.notes.every(n => n && span(n.start, n.end) && n.start < n.end && Number.isInteger(n.pitch) &&
            inRange(n.pitch, 0, 127) && inRange(n.strength, 0, 1) &&
            (n.bend_start === undefined || inRange(n.bend_start, 0, n.start))) ||
        !value.review.every(n => n && span(n.start, n.end))) {
        throw Error('The analysis does not match this sample.');
    }
    const contour: PhrasePlayback['contour'] = [];
    let previous: Point | undefined;
    for (const point of value.points) {
        if (!Array.isArray(point) || !Number.isInteger(point[0]) || point[0] % HOP !== 0 ||
            !inRange(point[0], (previous?.[0] ?? -HOP) + HOP, frames - 1) ||
            (point[1] !== null && !inRange(point[1], -12000, 12000)) ||
            (point[2] !== undefined && !inRange(point[2], -12000, 12000))) {
            throw Error('The saved pitch contour is invalid.');
        }
        const [frame, pitch, reference] = point;
        if (previous) {
            for (let at = previous[0] + HOP; at < frame; at += HOP) {
                const ratio = (at - previous[0]) / (frame - previous[0]);
                const hz = previous[1] === null ? 0 : frequency(previous[1] + (pitch === null ? 0 : (pitch - previous[1]) * ratio));
                contour.push({ at: at / RATE, hz, ...(reference === undefined ? {} : { referenceHz: frequency(reference) }) });
            }
        }
        contour.push({ at: frame / RATE, hz: pitch === null ? 0 : frequency(pitch),
            ...(reference === undefined ? {} : { referenceHz: frequency(reference) }) });
        previous = point;
    }
    return { contour, notes: value.notes, review: value.review, confidence: value.confidence };
}
