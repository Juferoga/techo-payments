import { Body, Controller, Get, Headers, Inject, Param, Post, Query } from '@nestjs/common';
import { TRANSACTIONS } from '../http/tokens';
import type { TransactionRunner } from '../persistence/unit-of-work';
import { NotFoundError } from '../shared/errors';
import { readPageRequest, toPage } from '../shared/paging';
import { FieldReader, oneOf, pathValue, positiveAmount, text, userId, uuid } from '../shared/validation';
import { readIdempotencyKey } from './idempotency';
import { PAYMENT_METHODS, paymentView } from './payment';
import { RegisterPaymentService } from './register-payment.service';

@Controller('payments')
export class PaymentsController {
  constructor(
    @Inject(TRANSACTIONS) private readonly transactions: TransactionRunner,
    @Inject(RegisterPaymentService) private readonly registration: RegisterPaymentService,
  ) {}

  @Post()
  register(@Headers('idempotency-key') header: string | undefined, @Body() body: unknown) {
    const idempotencyKey = readIdempotencyKey(header);
    const reader = new FieldReader(body ?? {});
    return this.registration.register(
      reader.finish({
        idempotencyKey,
        invoiceId: reader.required('invoiceId', uuid),
        amount: reader.required('amount', positiveAmount),
        method: reader.required('method', oneOf(PAYMENT_METHODS)),
        reference: reader.optional('reference', text(100)),
      }),
    );
  }

  @Get()
  async list(@Query() query: unknown) {
    const reader = new FieldReader(query);
    const { filter, page } = reader.finish({
      filter: {
        invoiceId: reader.optional('invoiceId', uuid),
        tenantUserId: reader.optional('tenantUserId', userId),
      },
      page: readPageRequest(reader),
    });
    const slice = await this.transactions.run((unit) => unit.payments.search(filter, page));
    return toPage(slice, page, paymentView);
  }

  @Get(':id')
  async detail(@Param('id') rawId: string) {
    const id = pathValue('id', rawId, uuid);
    const found = await this.transactions.run((unit) => unit.payments.findById(id));
    if (!found) {
      throw new NotFoundError('No encontramos el pago.', 'PAYMENT_NOT_FOUND');
    }
    return { ...paymentView(found.payment), tenantUserId: found.tenantUserId, ownerUserId: found.ownerUserId };
  }
}
