import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { PUBLISHED_EVENT_TYPES } from '../messaging/domain-event';

export class Metrics {
  private readonly registry = new Registry();
  private readonly httpRequests: Histogram;
  private readonly published: Counter;
  private readonly unpublished: Counter;
  private readonly consumed: Counter;
  private readonly circuit: Gauge;

  constructor() {
    this.registry.setDefaultLabels({ service: 'payments' });
    collectDefaultMetrics({ register: this.registry });
    const registers = [this.registry];
    this.httpRequests = new Histogram({
      name: 'http_server_requests_seconds',
      help: 'Duración de las peticiones HTTP',
      labelNames: ['method', 'route', 'status'],
      registers,
    });
    this.published = new Counter({
      name: 'outbox_published_total',
      help: 'Eventos del outbox publicados',
      labelNames: ['event_type'],
      registers,
    });
    this.unpublished = new Counter({
      name: 'outbox_failed_total',
      help: 'Intentos fallidos de publicar eventos del outbox',
      labelNames: ['event_type'],
      registers,
    });
    for (const eventType of PUBLISHED_EVENT_TYPES) {
      this.published.inc({ event_type: eventType }, 0);
      this.unpublished.inc({ event_type: eventType }, 0);
    }
    this.consumed = new Counter({
      name: 'consumed_messages_total',
      help: 'Mensajes consumidos',
      labelNames: ['event_type', 'outcome'],
      registers,
    });
    this.circuit = new Gauge({
      name: 'contracts_circuit_breaker_state',
      help: 'Estado del circuito hacia contracts: 0 cerrado, 1 abierto, 2 semiabierto, 3 aislado',
      registers,
    });
  }

  get contentType(): string {
    return this.registry.contentType;
  }

  render(): Promise<string> {
    return this.registry.metrics();
  }

  httpRequest(method: string, route: string, status: number, seconds: number): void {
    this.httpRequests.observe({ method, route, status }, seconds);
  }

  outboxPublished(eventType: string): void {
    this.published.inc({ event_type: eventType });
  }

  outboxFailed(eventType: string): void {
    this.unpublished.inc({ event_type: eventType });
  }

  consumption(eventType: string, outcome: string): void {
    this.consumed.inc({ event_type: eventType, outcome });
  }

  circuitState(state: number): void {
    this.circuit.set(state);
  }
}
