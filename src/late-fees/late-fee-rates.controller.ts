import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { TRANSACTIONS } from '../http/tokens';
import type { TransactionRunner } from '../persistence/unit-of-work';
import { Check, FieldReader, isoDate, pathValue } from '../shared/validation';

const monthlyRate: Check<number> = (value) =>
  typeof value === 'number' && value >= 0 && value <= 99.9999 && Number(value.toFixed(4)) === value
    ? { value }
    : { problem: 'Debe ser una fracción mensual entre 0 y 99.9999 con máximo 4 decimales.' };

@Controller('late-fee-rates')
export class LateFeeRatesController {
  constructor(@Inject(TRANSACTIONS) private readonly transactions: TransactionRunner) {}

  @Get()
  list() {
    return this.transactions.run((unit) => unit.lateFeeRates.list());
  }

  @Put(':validFrom')
  async save(@Param('validFrom') rawValidFrom: string, @Body() body: unknown) {
    const validFrom = pathValue('validFrom', rawValidFrom, isoDate);
    const reader = new FieldReader(body ?? {});
    const rate = reader.finish({ validFrom, monthlyRate: reader.required('monthlyRate', monthlyRate) });
    await this.transactions.run((unit) => unit.lateFeeRates.save(rate));
    return rate;
  }
}
