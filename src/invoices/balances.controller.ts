import { Controller, Get, Inject, Param } from '@nestjs/common';
import { CLOCK, TRANSACTIONS } from '../http/tokens';
import type { TransactionRunner } from '../persistence/unit-of-work';
import { toBogotaDate } from '../shared/bogota-time';
import type { Clock } from '../shared/clock';
import { pathValue, userId } from '../shared/validation';

@Controller('balances')
export class BalancesController {
  constructor(
    @Inject(TRANSACTIONS) private readonly transactions: TransactionRunner,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get(':tenantUserId')
  async balance(@Param('tenantUserId') rawTenantUserId: string) {
    const tenantUserId = pathValue('tenantUserId', rawTenantUserId, userId);
    const balance = await this.transactions.run((unit) =>
      unit.invoices.balanceOf(tenantUserId, toBogotaDate(this.clock.now())),
    );
    return { tenantUserId, ...balance };
  }
}
