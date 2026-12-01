import { readFileSync } from 'node:fs';
import { SNSClient } from '@aws-sdk/client-sns';
import { SQSClient } from '@aws-sdk/client-sqs';
import { createApplication } from './application';
import { Configuration, loadConfiguration } from './config/configuration';
import { DEFAULT_RESILIENCE, HttpLeaseDirectory } from './contracts/http-lease-directory';
import { BackgroundLoop } from './messaging/background-loop';
import { EventPublisher, SnsEventPublisher, SqsRoutesEventPublisher } from './messaging/event-publisher';
import { OutboxRelay } from './messaging/outbox-relay';
import { SqsConsumer } from './messaging/sqs-consumer';
import { createDatabasePool } from './persistence/database';
import { PostgresTransactionRunner } from './persistence/postgres-transaction-runner';
import { ReceiptResultsHandler } from './receipts/receipt-results.handler';
import { S3ReceiptLinks } from './receipts/s3-receipt-links';
import { systemClock } from './shared/clock';
import { describeError } from './shared/errors';
import { createJsonLogger } from './shared/logger';
import { Metrics } from './shared/metrics';

const CONNECTION_TIMEOUT_MS = 2_000;

const sqsClient = ({ awsRegion, sqsEndpoint }: Configuration, requestTimeout: number) =>
  new SQSClient({
    region: awsRegion,
    endpoint: sqsEndpoint,
    requestHandler: {
      connectionTimeout: CONNECTION_TIMEOUT_MS,
      requestTimeout,
      throwOnRequestTimeout: true,
    },
  });

function createPublisher(configuration: Configuration): EventPublisher {
  const { publisher, awsRegion } = configuration;
  if (publisher.kind === 'sns') {
    const client = new SNSClient({
      region: awsRegion,
      requestHandler: {
        connectionTimeout: CONNECTION_TIMEOUT_MS,
        requestTimeout: 5_000,
        throwOnRequestTimeout: true,
      },
    });
    return new SnsEventPublisher(client, publisher.topicArn);
  }
  const routes = JSON.parse(readFileSync(publisher.routesFile, 'utf8'));
  return new SqsRoutesEventPublisher(sqsClient(configuration, 5_000), routes, publisher.queueUrls);
}

async function bootstrap(): Promise<void> {
  const configuration = loadConfiguration(process.env);
  const logger = createJsonLogger();
  const metrics = new Metrics();
  const clock = systemClock;
  const pool = createDatabasePool(configuration.database, (error) =>
    logger.error('Falló una conexión inactiva con la base de datos.', { error: describeError(error) }),
  );
  const transactions = new PostgresTransactionRunner(pool);
  const relay = new OutboxRelay(transactions, createPublisher(configuration), clock, logger, metrics);
  const results = new ReceiptResultsHandler(transactions, clock);
  const consumer = new SqsConsumer(
    sqsClient(configuration, 20_000),
    configuration.receiptResultsQueueUrl,
    (event) => results.handle(event),
    logger,
    metrics,
  );
  const application = await createApplication({
    transactions,
    leases: new HttpLeaseDirectory(configuration.contractsUrl, DEFAULT_RESILIENCE, (state) =>
      metrics.circuitState(state),
    ),
    receiptLinks: new S3ReceiptLinks(configuration.awsRegion, configuration.storage),
    clock,
    logger,
    metrics,
  });
  await application.listen(configuration.port, '0.0.0.0');

  const loops = [
    new BackgroundLoop('relevo del outbox', () => relay.step(), logger),
    new BackgroundLoop('consumo de resultados de recibos', (signal) => consumer.poll(signal), logger),
  ];
  loops.forEach((loop) => loop.start());
  logger.info('Servicio listo.', { port: configuration.port });

  const shutdown = async () => {
    await Promise.all([application.close(), ...loops.map((loop) => loop.stop())]);
    await pool.end();
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => void shutdown().then(() => process.exit(0)));
  }
}

bootstrap().catch((error) => {
  createJsonLogger().error('El servicio no pudo arrancar.', { error: describeError(error) });
  process.exit(1);
});
