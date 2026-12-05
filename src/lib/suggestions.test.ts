import { describe, it, expect } from 'vitest';
import {
    amountBucket, isGenericDescription, merchantKey, merchantName, merchantTokens,
    suggestCategoryTag, suggestionReason, type SuggestionHistoryItem, type SuggestionQuery,
} from './suggestions';

const query: SuggestionQuery = {
    description: 'DLO*PedidosYa Compra', kind: 'mp_outflow', direction: 'expense',
    amount_cents: 2_000_000, currency_code: 'ARS', date: '2026-12-01',
};

function item(tag: string, overrides: Partial<SuggestionHistoryItem> = {}): SuggestionHistoryItem {
    return {
        description: 'Something else', kind: 'card_purchase', direction: 'expense',
        amount_cents: 100, date: '2026-10-01', category: 'Living', tag, ...overrides,
    };
}

describe('merchant helpers', () => {
    it('builds a key without accents, digits or punctuation', () => {
        expect(merchantKey('APPYPF 02680  Café-Combust.')).toBe('appypf cafe combust');
        expect(merchantKey(null)).toBe('');
    });

    it('keeps identifying words only', () => {
        expect(merchantTokens('DLO*PedidosYa Compra de la Y')).toEqual(['dlo', 'pedidosya']);
    });

    it('flags generic descriptions', () => {
        expect(isGenericDescription('Transferencia enviada')).toBe(true);
        expect(isGenericDescription('123 456')).toBe(true);
        expect(isGenericDescription('Farmacia')).toBe(false);
    });

    it('buckets amounts in currency units', () => {
        expect(amountBucket(99_999)).toBe(0);
        expect(amountBucket(100_000)).toBe(1);
        expect(amountBucket(24_999_999)).toBe(7);
        expect(amountBucket(25_000_000)).toBe(9);
    });

    it('cleans a merchant name for display', () => {
        expect(merchantName('DLO*PedidosYa Compra')).toBe('PedidosYa');
        expect(merchantName('FARMACIA SAN MARTIN 00123')).toBe('Farmacia San Martin');
    });
});

describe('suggestCategoryTag', () => {
    it('returns nothing without history', () => {
        expect(suggestCategoryTag(query, [])).toEqual([]);
    });

    it('ranks exact text over shared words over a similar amount', () => {
        const result = suggestCategoryTag(query, [
            item('amount', { kind: 'mp_outflow', amount_cents: 2_000_000, description: 'Kiosco' }),
            item('words', { description: 'PedidosYa Market' }),
            item('exact', { description: 'DLO*PedidosYa Compra' }),
            // Unrelated income entries: they only make the shared word rarer.
            ...Array.from({ length: 12 }, () => item('noise', { description: 'Verduleria', direction: 'income' })),
        ], { limit: 3 });

        expect(result.map(r => r.tag)).toEqual(['exact', 'words', 'amount']);
        expect(result.map(r => r.reason)).toEqual(['exact', 'words', 'amount']);
        expect(result[0].weak).toBe(false);
        expect(suggestionReason(result[0], query)).toBe('Picked 1 of 1 time for this exact text');
        expect(suggestionReason(result[1], query)).toBe('Words match 1 earlier PedidosYa entry');
        expect(suggestionReason(result[2], query)).toBe('Usual for Mercado Pago payments of ARS 12–25k');
    });

    it('ignores history in the other direction', () => {
        const history = [item('refund', { description: query.description, direction: 'income' })];
        expect(suggestCategoryTag(query, history)).toEqual([]);
    });

    it('weighs newer entries more', () => {
        const result = suggestCategoryTag(query, [
            item('old', { description: query.description, date: '2026-01-01' }),
            item('new', { description: query.description, date: '2026-11-01' }),
        ]);
        expect(result.map(r => r.tag)).toEqual(['new', 'old']);
        expect(result[0].share + result[1].share).toBeCloseTo(1);
        expect(result[0].total).toBe(2);
    });

    it('merges tags ignoring case and accents, keeping the latest spelling', () => {
        const result = suggestCategoryTag(query, [
            item('Súper', { description: query.description, date: '2026-11-02' }),
            item('super', { description: query.description, date: '2026-10-02' }),
        ]);
        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({ tag: 'Súper', count: 2, total: 2 });
    });

    it('marks guesses without text evidence as weak', () => {
        const generic = { ...query, description: 'Transferencia enviada', date: '2026-12-04' };
        const result = suggestCategoryTag(generic, [
            item('súper', { description: 'Farmacia', date: '2026-12-03' }),
            item('súper', { description: 'Kiosco', date: '2026-12-04' }),
        ]);
        expect(result[0]).toMatchObject({ reason: 'sameDays', count: 2, weak: true });
        expect(suggestionReason(result[0], generic)).toBe('Used on 2 entries from Dec 3–4');
    });
});
