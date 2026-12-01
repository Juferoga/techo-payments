import type { LateFeeRate } from './late-fee-rate';

export interface LateFeeRateRepository {
  list(): Promise<LateFeeRate[]>;
  findEffective(date: string): Promise<LateFeeRate | undefined>;
  save(rate: LateFeeRate): Promise<void>;
}
