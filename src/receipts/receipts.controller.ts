import { Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { pathValue, uuid } from '../shared/validation';
import { ReceiptService } from './receipt.service';

@Controller('receipts')
export class ReceiptsController {
  constructor(@Inject(ReceiptService) private readonly receipts: ReceiptService) {}

  @Get(':paymentId')
  find(@Param('paymentId') paymentId: string) {
    return this.receipts.findByPayment(pathValue('paymentId', paymentId, uuid));
  }

  @Post(':paymentId/retry')
  @HttpCode(202)
  retry(@Param('paymentId') paymentId: string) {
    return this.receipts.retry(pathValue('paymentId', paymentId, uuid));
  }
}
