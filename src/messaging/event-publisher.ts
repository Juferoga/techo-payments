import { PublishCommand } from '@aws-sdk/client-sns';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { EventEnvelope, PUBLISHED_EVENT_TYPES } from './domain-event';

export interface EventPublisher {
  publish(event: EventEnvelope): Promise<void>;
}

export interface CommandSender<C> {
  send(command: C): Promise<unknown>;
}

export type EventRoutes = Record<string, string[]>;

const eventTypeAttribute = (event: EventEnvelope) => ({
  eventType: { DataType: 'String', StringValue: event.eventType },
});

export class SqsRoutesEventPublisher implements EventPublisher {
  private readonly queueUrls: Map<string, string>;

  constructor(
    private readonly client: CommandSender<SendMessageCommand>,
    private readonly routes: EventRoutes,
    queueUrls: string[],
  ) {
    this.queueUrls = new Map(queueUrls.map((url) => [url.slice(url.lastIndexOf('/') + 1), url]));
    for (const eventType of PUBLISHED_EVENT_TYPES) {
      this.destinationsOf(eventType);
    }
  }

  async publish(event: EventEnvelope): Promise<void> {
    for (const queueUrl of this.destinationsOf(event.eventType)) {
      await this.client.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify(event),
          MessageAttributes: eventTypeAttribute(event),
        }),
      );
    }
  }

  private destinationsOf(eventType: string): string[] {
    const queues = this.routes[eventType];
    if (!queues?.length) {
      throw new Error(`No hay ruta para el evento ${eventType}.`);
    }
    return queues.map((queue) => {
      const url = this.queueUrls.get(queue);
      if (!url) {
        throw new Error(`No hay URL configurada para la cola ${queue}.`);
      }
      return url;
    });
  }
}

export class SnsEventPublisher implements EventPublisher {
  constructor(
    private readonly client: CommandSender<PublishCommand>,
    private readonly topicArn: string,
  ) {}

  async publish(event: EventEnvelope): Promise<void> {
    await this.client.send(
      new PublishCommand({
        TopicArn: this.topicArn,
        Message: JSON.stringify(event),
        MessageAttributes: eventTypeAttribute(event),
      }),
    );
  }
}
