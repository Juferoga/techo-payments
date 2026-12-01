import 'reflect-metadata';
import { DynamicModule, LoggerService, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { LeaseDirectory } from './contracts/lease-directory';
import { configureHttp } from './http/http-pipeline';
import { OperationsController } from './http/operations.controller';
import { CLOCK, TRANSACTIONS } from './http/tokens';
import { BalancesController } from './invoices/balances.controller';
import { InvoiceGenerationService } from './invoices/invoice-generation.service';
import { InvoicesController } from './invoices/invoices.controller';
import { OverdueEvaluationService } from './invoices/overdue-evaluation.service';
import { LateFeeRatesController } from './late-fees/late-fee-rates.controller';
import { PaymentsController } from './payments/payments.controller';
import { RegisterPaymentService } from './payments/register-payment.service';
import type { TransactionRunner } from './persistence/unit-of-work';
import type { ReceiptLinks } from './receipts/receipt-links';
import { ReceiptService } from './receipts/receipt.service';
import { ReceiptsController } from './receipts/receipts.controller';
import type { Clock } from './shared/clock';
import type { Logger } from './shared/logger';
import { Metrics } from './shared/metrics';

export interface ApplicationDependencies {
  transactions: TransactionRunner;
  leases: LeaseDirectory;
  receiptLinks: ReceiptLinks;
  clock: Clock;
  logger: Logger;
  metrics: Metrics;
}

@Module({})
class PaymentsModule {
  static register({
    transactions,
    leases,
    receiptLinks,
    clock,
    metrics,
  }: ApplicationDependencies): DynamicModule {
    const values: [string | symbol | Function, unknown][] = [
      [TRANSACTIONS, transactions],
      [CLOCK, clock],
      [Metrics, metrics],
      [InvoiceGenerationService, new InvoiceGenerationService(transactions, leases, clock)],
      [OverdueEvaluationService, new OverdueEvaluationService(transactions, clock)],
      [RegisterPaymentService, new RegisterPaymentService(transactions, clock)],
      [ReceiptService, new ReceiptService(transactions, receiptLinks, clock)],
    ];
    return {
      module: PaymentsModule,
      controllers: CONTROLLERS,
      providers: values.map(([provide, useValue]) => ({ provide, useValue })),
    };
  }
}

export const CONTROLLERS = [
  OperationsController,
  InvoicesController,
  PaymentsController,
  BalancesController,
  ReceiptsController,
  LateFeeRatesController,
];

const frameworkLogger = (logger: Logger): LoggerService => ({
  log: () => undefined,
  warn: (message: unknown) => logger.warn(String(message)),
  error: (message: unknown, trace?: unknown) => logger.error(String(message), { trace }),
});

export async function createApplication(
  dependencies: ApplicationDependencies,
): Promise<NestExpressApplication> {
  const application = await NestFactory.create<NestExpressApplication>(
    PaymentsModule.register(dependencies),
    { bodyParser: false, logger: frameworkLogger(dependencies.logger), abortOnError: false },
  );
  configureHttp(application, dependencies.logger, dependencies.metrics);
  await application.init();
  return application;
}
