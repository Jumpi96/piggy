// Category/tag suggestions for confirming an Inbox entry: a deterministic lookup over the
// user's own confirmed entries (no model). Pure functions; nothing here is applied
// automatically, the user taps a suggestion or picks by hand.
import type { Direction, ImportKind } from '../types';
import { normalizeForComparison } from './utils';
import { parseLocalDate } from './dates';

/** What suggestions are computed for. */
export interface SuggestionQuery {
    description: string | null;
    kind: ImportKind;
    direction: Direction;
    amount_cents: number | null;
    currency_code?: string | null;
    date: string; // YYYY-MM-DD
}

/** A confirmed Inbox entry, with the category and tag the user chose. */
export interface SuggestionHistoryItem {
    description: string | null;
    kind: ImportKind;
    direction: Direction;
    amount_cents: number | null;
    date: string;
    category: string;
    tag: string;
}

export type SuggestionReason = 'exact' | 'words' | 'amount' | 'sameDays';

export interface Suggestion {
    category: string;
    tag: string;
    score: number;
    /** Part of all the votes this pair got, 0..1. */
    share: number;
    /** The signal that contributed most to the score. */
    reason: SuggestionReason;
    /** Past entries of this pair behind the reason. */
    count: number;
    /** exact only: past entries with this text, whatever their pair. */
    total?: number;
    /** words only: the shared word, as written in the entry. */
    word?: string;
    /** sameDays only: first and last date of those entries. */
    dates?: [string, string];
    /** The top pick has no text evidence (set on every returned suggestion). */
    weak: boolean;
}

const STOP = new Set(
    ('de del la el los las san sa s a y en srl sas the com www ar transferencia producto productos ' +
        'compra pago enviada online seleccionados unidades').split(' ')
);
const GENERIC_KEYS = new Set(['transferencia enviada', 'pago', 'compra', 'pago online']);
const BUCKET_BOUNDS = [1000, 3000, 6000, 12000, 25000, 50000, 100000, 250000];
const OVERFLOW_BUCKET = 9;

const WEIGHTS = { exact: 10, words: 0.5, sameBucket: 0.6, otherBucket: 0.1, sameDays: 1, halfLifeDays: 90 };

/** The description reduced to its words: no accents, digits or punctuation. */
export function merchantKey(description: string | null): string {
    return normalizeForComparison(description ?? '')
        .replace(/\d+/g, '')
        .replace(/[^a-z]+/g, ' ')
        .trim();
}

/** The words of a description that can identify a merchant. */
export function merchantTokens(description: string | null): string[] {
    return [...new Set(merchantKey(description).split(' '))].filter(t => t.length >= 3 && !STOP.has(t));
}

/** Descriptions like "Transferencia enviada" say nothing about the merchant. */
export function isGenericDescription(description: string | null): boolean {
    return GENERIC_KEYS.has(merchantKey(description)) || merchantTokens(description).length === 0;
}

export function amountBucket(cents: number | null): number {
    const value = (cents ?? 0) / 100;
    const index = BUCKET_BOUNDS.findIndex(bound => value < bound);
    return index === -1 ? OVERFLOW_BUCKET : index;
}

function daysBetween(a: string, b: string): number {
    return Math.round((parseLocalDate(a).getTime() - parseLocalDate(b).getTime()) / 86_400_000);
}

interface Candidate {
    category: string;
    tag: string;
    tagDate: string;
    score: number;
    reasons: Record<SuggestionReason, number>;
    exact: number;
    words: number;
    amount: number;
    sameDates: string[];
    sharedWords: Set<string>;
}

export function suggestCategoryTag(
    entry: SuggestionQuery,
    history: SuggestionHistoryItem[],
    { limit = 2 }: { limit?: number } = {}
): Suggestion[] {
    const key = merchantKey(entry.description);
    const tokens = merchantTokens(entry.description);
    const generic = isGenericDescription(entry.description);
    const bucket = amountBucket(entry.amount_cents);

    const historyTokens = history.map(item => new Set(merchantTokens(item.description)));
    const frequency = new Map<string, number>();
    for (const set of historyTokens) {
        for (const token of set) frequency.set(token, (frequency.get(token) ?? 0) + 1);
    }

    const candidates = new Map<string, Candidate>();
    let exactTotal = 0;

    history.forEach((item, index) => {
        if (item.direction !== entry.direction) return;

        const age = daysBetween(entry.date, item.date);
        const recency = 0.5 ** (Math.max(age, 0) / WEIGHTS.halfLifeDays);
        const pair = `${item.category}\u0000${normalizeForComparison(item.tag)}`;
        let candidate = candidates.get(pair);
        const add = (reason: SuggestionReason, value: number) => {
            if (value <= 0) return;
            if (!candidate) {
                candidate = {
                    category: item.category, tag: item.tag.trim(), tagDate: item.date, score: 0,
                    reasons: { exact: 0, words: 0, amount: 0, sameDays: 0 },
                    exact: 0, words: 0, amount: 0, sameDates: [], sharedWords: new Set(),
                };
                candidates.set(pair, candidate);
            }
            candidate.score += value;
            candidate.reasons[reason] += value;
        };

        if (!generic && merchantKey(item.description) === key) {
            add('exact', WEIGHTS.exact * recency);
            candidate!.exact++;
            exactTotal++;
        } else if (!generic) {
            const shared = tokens.filter(t => historyTokens[index].has(t));
            const rarity = shared.reduce((sum, t) => sum + Math.log(history.length / frequency.get(t)!), 0);
            add('words', WEIGHTS.words * rarity * recency);
            if (candidate && rarity > 0) {
                candidate.words++;
                shared.forEach(t => candidate!.sharedWords.add(t));
            }
        }

        if (item.kind === entry.kind && generic === isGenericDescription(item.description)) {
            const sameBucket = amountBucket(item.amount_cents) === bucket;
            add('amount', (sameBucket ? WEIGHTS.sameBucket : WEIGHTS.otherBucket) * recency);
            if (sameBucket) candidate!.amount++;
        }

        if (Math.abs(age) <= 1) {
            add('sameDays', WEIGHTS.sameDays);
            candidate!.sameDates.push(item.date);
        }

        // Tags merge case/accent-insensitively: show the most recent spelling.
        if (candidate && item.date >= candidate.tagDate) {
            candidate.tag = item.tag.trim();
            candidate.tagDate = item.date;
        }
    });

    const all = [...candidates.values()];
    const totalScore = all.reduce((sum, c) => sum + c.score, 0);
    const top = all.sort((a, b) => b.score - a.score).slice(0, limit);
    const weak = top.length > 0 && top[0].exact === 0 && top[0].words === 0;

    return top.map(c => {
        const reason = (Object.keys(c.reasons) as SuggestionReason[])
            .reduce((best, r) => (c.reasons[r] > c.reasons[best] ? r : best));
        const suggestion: Suggestion = {
            category: c.category,
            tag: c.tag,
            score: c.score,
            share: c.score / totalScore,
            reason,
            count: reason === 'sameDays' ? c.sameDates.length : c[reason],
            weak,
        };
        if (reason === 'exact') suggestion.total = exactTotal;
        if (reason === 'words') {
            const word = [...c.sharedWords].sort((a, b) => b.length - a.length)[0];
            suggestion.word = asWritten(entry.description ?? '', word);
        }
        if (reason === 'sameDays') {
            const dates = [...c.sameDates].sort();
            suggestion.dates = [dates[0], dates[dates.length - 1]];
        }
        return suggestion;
    });
}

/** The word as it appears in the description ("pedidosya" -> "PedidosYa"). */
function asWritten(description: string, word: string): string {
    return description.split(/[^\p{L}]+/u).find(part => normalizeForComparison(part) === word) ?? word;
}

/** A readable merchant name for the entry header, e.g. "DLO*PedidosYa Compra" -> "PedidosYa". */
export function merchantName(description: string | null): string {
    const raw = (description ?? '').trim();
    const cleaned = raw
        .replace(/^[A-Za-z]{2,10}\s*\*\s*/, '') // payment processor prefix: DLO*, MERPAGO*
        .replace(/\b\d{3,}\b/g, ' ')
        .replace(/\s+compra$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleaned) return raw;
    if (cleaned !== cleaned.toUpperCase()) return cleaned;
    return cleaned.toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase());
}

const KIND_PHRASES: Record<ImportKind, string> = {
    card_purchase: 'card buys',
    debit_purchase: 'debit buys',
    transfer_out: 'transfers',
    transfer_in: 'incoming transfers',
    mp_outflow: 'Mercado Pago payments',
    mp_interest: 'interest',
    unknown: 'entries',
};

function bucketLabel(cents: number | null, currency: string): string {
    const index = amountBucket(cents);
    const thousands = (value: number) => value / 1000;
    if (index === 0) return `under ${currency} ${thousands(BUCKET_BOUNDS[0])}k`;
    if (index === OVERFLOW_BUCKET) return `of ${currency} ${thousands(BUCKET_BOUNDS[BUCKET_BOUNDS.length - 1])}k+`;
    return `of ${currency} ${thousands(BUCKET_BOUNDS[index - 1])}–${thousands(BUCKET_BOUNDS[index])}k`;
}

function dateRangeLabel([from, to]: [string, string]): string {
    const format = (date: string) => parseLocalDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (from === to) return format(from);
    if (from.slice(0, 7) === to.slice(0, 7)) return `${format(from)}–${parseLocalDate(to).getDate()}`;
    return `${format(from)} – ${format(to)}`;
}

const plural = (count: number) => (count === 1 ? 'entry' : 'entries');

/** One short line saying why a pair is suggested. */
export function suggestionReason(s: Suggestion, entry: SuggestionQuery): string {
    switch (s.reason) {
        case 'exact':
            return `Picked ${s.count} of ${s.total} ${s.total === 1 ? 'time' : 'times'} for this exact text`;
        case 'words':
            return `Words match ${s.count} earlier ${s.word} ${plural(s.count)}`;
        case 'amount': {
            const kind = KIND_PHRASES[entry.kind];
            // No past entry in the same range: only the kind of movement speaks.
            return s.count === 0
                ? `Seen on other ${kind}`
                : `Usual for ${kind} ${bucketLabel(entry.amount_cents, entry.currency_code ?? 'ARS')}`;
        }
        case 'sameDays':
            return `Used on ${s.count} ${plural(s.count)} from ${dateRangeLabel(s.dates!)}`;
    }
}
