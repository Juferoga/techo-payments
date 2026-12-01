import type { ArrearsPeriod } from './arrears-periods';
import type { LateFeeRate } from './late-fee-rate';

export interface LateFeeStrategy {
  interestFor(periods: readonly ArrearsPeriod[]): number;
}

const RATE_SCALE = 10_000n;
const DAYS_PER_MONTH = 30n;

export class ProratedMonthlyRateStrategy implements LateFeeStrategy {
  private readonly scaledRate: bigint;

  constructor(monthlyRate: number) {
    this.scaledRate = BigInt(Math.round(monthlyRate * Number(RATE_SCALE)));
  }

  interestFor(periods: readonly ArrearsPeriod[]): number {
    const balanceDays = periods.reduce(
      (sum, { rentBalance, days }) => sum + BigInt(rentBalance) * BigInt(days),
      0n,
    );
    const numerator = balanceDays * this.scaledRate;
    const denominator = RATE_SCALE * DAYS_PER_MONTH;
    return Number((numerator * 2n + denominator) / (denominator * 2n));
  }
}

export class NoLateFeeStrategy implements LateFeeStrategy {
  interestFor(): number {
    return 0;
  }
}

export function selectLateFeeStrategy(rate: LateFeeRate | undefined): LateFeeStrategy {
  return rate ? new ProratedMonthlyRateStrategy(rate.monthlyRate) : new NoLateFeeStrategy();
}
