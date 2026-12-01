import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { CLOCK, TRANSACTIONS } from '../http/tokens';
import { paymentView } from '../payments/payment';
import type { TransactionRunner } from '../persistence/unit-of-work';
import { addDays, toBogotaDate } from '../shared/bogota-time';
import type { Clock } from '../shared/clock';
import { NotFoundError } from '../shared/errors';
import { readPageRequest, toPage } from '../shared/paging';
import { FieldReader, integerText, isoDate, oneOf, pathValue, period, userId, uuid } from '../shared/validation';
import { INVOICE_STATUSES } from './invoice';
import { InvoiceGenerationService } from './invoice-generation.service';
import type { InvoiceFilter } from './invoice-repository';
import { invoiceView } from './invoice-views';
import { OverdueEvaluationService } from './overdue-evaluation.service';

@Controller('invoices')
export class InvoicesController {
  constructor(
    @Inject(TRANSACTIONS) private readonly transactions: TransactionRunner,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(InvoiceGenerationService) private readonly generation: InvoiceGenerationService,
    @Inject(OverdueEvaluationService) private readonly evaluation: OverdueEvaluationService,
  ) {}

  @Post('generation')
  @HttpCode(200)
  generate(@Body() body: unknown) {
    const reader = new FieldReader(body ?? {});
    const input = reader.finish({ period: reader.required('period', period) });
    return this.generation.generate(input.period);
  }

  @Post('overdue-evaluation')
  @HttpCode(200)
  evaluateOverdue(@Body() body: unknown) {
    const reader = new FieldReader(body ?? {});
    const input = reader.finish({ asOf: reader.optional('asOf', isoDate) });
    return this.evaluation.evaluate(input.asOf);
  }

  @Get()
  async list(@Query() query: unknown) {
    const reader = new FieldReader(query);
    const dueWithinDays = reader.optional('dueWithinDays', integerText(0, 3_650));
    const today = toBogotaDate(this.clock.now());
    const { filter, page } = reader.finish({
      filter: {
        tenantUserId: reader.optional('tenantUserId', userId),
        ownerUserId: reader.optional('ownerUserId', userId),
        leaseId: reader.optional('leaseId', uuid),
        status: reader.optional('status', oneOf(INVOICE_STATUSES)),
        period: reader.optional('period', period),
        dueWindow:
          dueWithinDays === undefined ? undefined : { from: today, to: addDays(today, dueWithinDays) },
      } satisfies InvoiceFilter,
      page: readPageRequest(reader),
    });
    const slice = await this.transactions.run((unit) => unit.invoices.search(filter, page));
    return toPage(slice, page, invoiceView);
  }

  @Get(':id')
  async detail(@Param('id') rawId: string) {
    const id = pathValue('id', rawId, uuid);
    return this.transactions.run(async (unit) => {
      const invoice = await unit.invoices.findById(id);
      if (!invoice) {
        throw new NotFoundError('No encontramos la cuenta de cobro.', 'INVOICE_NOT_FOUND');
      }
      const payments = await unit.payments.listByInvoice(id);
      return {
        ...invoiceView(invoice),
        items: invoice.items.map(({ concept, description, amount }) => ({ concept, description, amount })),
        payments: payments.map(paymentView),
      };
    });
  }
}
