import { describe, expect, it } from 'vitest';
import { selectLateFeeStrategy } from '../../src/late-fees/late-fee-strategy';

describe('estrategia de mora', () => {
  it.each([
    [900_000, 0.02, 15, 9_000],
    [1_000_000, 0.02, 1, 667],
    [100, 0.015, 10, 1],
    [1, 0.0001, 1, 0],
    [987_654_321_000, 0.0213, 3_650, 2_559_506_172_872],
  ])('saldo %i a la tasa %f por %i días da %i pesos', (balance, monthlyRate, days, expected) => {
    const strategy = selectLateFeeStrategy({ validFrom: '2026-01-01', monthlyRate });

    expect(strategy.interestFor([{ rentBalance: balance, days }])).toBe(expected);
  });

  it('suma saldo por días de todos los tramos y redondea una sola vez', () => {
    const strategy = selectLateFeeStrategy({ validFrom: '2026-01-01', monthlyRate: 0.015 });
    const periods = [
      { rentBalance: 100, days: 6 },
      { rentBalance: 99, days: 6 },
    ];

    expect(periods.map((period) => strategy.interestFor([period]))).toEqual([0, 0]);
    expect(strategy.interestFor(periods)).toBe(1);
  });

  it('no cobra interés cuando no hay tasa vigente', () => {
    expect(selectLateFeeStrategy(undefined).interestFor([{ rentBalance: 900_000, days: 40 }])).toBe(0);
  });
});
