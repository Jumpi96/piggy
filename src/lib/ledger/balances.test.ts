import { describe, it, expect } from 'vitest';
import { computeKPIs } from './balances';
import { DEFAULT_ALLOCATION_CONFIG, Decimal, type AccountBalance } from './types';

const balance = (account: string, usd: number): AccountBalance => ({
    account,
    balances: new Map(),
    usdValue: new Decimal(usd),
});

describe('computeKPIs: Ahorro #1 fund', () => {
    const fund = computeKPIs(
        [
            balance('Assets:1_Security:Santander:Checking', 3000),
            balance('Assets:1_Security:IOL:PremierRentaFijaAhorro:PRFAHOB', 3000),
            balance('Assets:1_Security:IOL:USD', 4000),
            balance('Assets:1_Security:IOL:DolarAhorroPlus:IOLDOLD', 5000),
        ],
        DEFAULT_ALLOCATION_CONFIG
    ).funds.get('ahorro_1')!;

    it('puts every instrument on target when the amounts match the goal', () => {
        expect(fund.total.toNumber()).toBe(15000);
        for (const split of fund.splits) {
            expect(split.percentage).toBeCloseTo(split.expected);
        }
    });

    it('splits the fund 80% USD / 20% ARS', () => {
        expect(fund.currencies).toEqual({ usd: 80, ars: 20, expectedArs: 20 });
    });

    it('reports no currency shares for an empty fund', () => {
        const empty = computeKPIs([], DEFAULT_ALLOCATION_CONFIG).funds.get('ahorro_1')!;
        expect(empty.currencies).toEqual({ usd: 0, ars: 0, expectedArs: 20 });
    });
});
