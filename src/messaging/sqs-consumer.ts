import {
  DeleteMessageCommand,
  Message,
  ReceiveMessageCommand,
  ReceiveMessageCommandOutput,
} from '@aws-sdk/client-sqs';
import { backgroundContext, runInContext } from '../context/request-context';
import { describeError } from '../shared/errors';
import type { Logger } from '../shared/logger';
import type { Metrics } from '../shared/metrics';
import { EventEnvelope, parseEnvelope } from './domain-event';

export interface QueueClient {
  send(command: ReceiveMessageCommand | DeleteMessageCommand, options?: { abortSignal?: AbortSignal }): Promise<any>;
}

export const LONG_POLL_SECONDS = 10;

export class SqsConsumer {
  constructor(
    private readonly client: QueueClient,
    private readonly queueUrl: string,
    private readonly handle: (event: EventEnvelope) => Promise<string>,
    private readonly logger: Logger,
    private readonly metrics: Metrics,
  ) {}

  async poll(signal?: AbortSignal): Promise<number> {
    const { Messages = [] }: ReceiveMessageCommandOutput = await this.client.send(
      new ReceiveMessageCommand({
        QueueUrl: this.queueUrl,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: LONG_POLL_SECONDS,
      }),
      { abortSignal: signal },
    );
    for (const message of Messages) {
      await this.consume(message);
    }
    return 0;
  }

  private async consume(message: Message): Promise<void> {
    try {
      const event = parseEnvelope(message.Body);
      await runInContext(backgroundContext(event.requestId, event.traceparent), async () => {
        const outcome = await this.handle(event);
        this.metrics.consumption(event.eventType, outcome);
        this.logger.info('Mensaje procesado.', {
          eventId: event.eventId,
          eventType: event.eventType,
          outcome,
        });
      });
      await this.client.send(
        new DeleteMessageCommand({ QueueUrl: this.queueUrl, ReceiptHandle: message.ReceiptHandle }),
      );
    } catch (error) {
      this.metrics.consumption('unknown', 'failed');
      this.logger.error('No se pudo procesar un mensaje; volverá a la cola.', {
        messageId: message.MessageId,
        error: describeError(error),
      });
    }
  }
}
