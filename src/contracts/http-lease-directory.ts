import {
  BrokenCircuitError,
  circuitBreaker,
  CircuitState,
  ConsecutiveBreaker,
  ExponentialBackoff,
  handleType,
  IPolicy,
  retry,
  wrap,
} from 'cockatiel';
import { currentContext, outboundHeaders } from '../context/request-context';
import { describeError, UpstreamError } from '../shared/errors';
import { Check, FieldReader, isoDate, positiveAmount, text, userId, uuid } from '../shared/validation';
import type { Lease, LeaseDirectory } from './lease-directory';

const PAGE_SIZE = 100;
const MAX_PAGES = 1_000;

export interface ResilienceSettings {
  timeoutMs: number;
  maxRetries: number;
  initialDelayMs: number;
  maxDelayMs: number;
  failuresToOpen: number;
  halfOpenAfterMs: number;
}

export const DEFAULT_RESILIENCE: ResilienceSettings = {
  timeoutMs: 3_000,
  maxRetries: 2,
  initialDelayMs: 200,
  maxDelayMs: 2_000,
  failuresToOpen: 5,
  halfOpenAfterMs: 10_000,
};

class TransientFailure extends Error {
  constructor(
    readonly status: 502 | 503,
    reason: string,
  ) {
    super(reason);
    this.name = 'TransientFailure';
  }
}

const paymentDay: Check<number> = (value) =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 28
    ? { value: value as number }
    : { problem: 'Debe estar entre 1 y 28.' };

const invalidAnswer = (cause?: unknown) =>
  new UpstreamError(502, 'El servicio de contratos respondió algo que no podemos usar.', { cause });

function toLease(candidate: unknown): Lease {
  const reader = new FieldReader(candidate);
  return reader.finish({
    id: reader.required('id', uuid),
    unitId: reader.required('unitId', uuid),
    unitCode: reader.required('unitCode', text(200)),
    buildingName: reader.required('buildingName', text(500)),
    tenantUserId: reader.required('tenantUserId', userId),
    ownerUserId: reader.required('ownerUserId', userId),
    rentAmount: reader.required('rentAmount', positiveAmount),
    paymentDay: reader.required('paymentDay', paymentDay),
    startDate: reader.required('startDate', isoDate),
    endDate: reader.required('endDate', isoDate),
  });
}

export class HttpLeaseDirectory implements LeaseDirectory {
  private readonly policy: IPolicy<{ signal: AbortSignal }>;

  constructor(
    private readonly baseUrl: string,
    private readonly settings: ResilienceSettings = DEFAULT_RESILIENCE,
    onCircuitChange: (state: CircuitState) => void = () => undefined,
  ) {
    const transientFailures = handleType(TransientFailure);
    const breaker = circuitBreaker(transientFailures, {
      breaker: new ConsecutiveBreaker(settings.failuresToOpen),
      halfOpenAfter: settings.halfOpenAfterMs,
    });
    breaker.onStateChange(onCircuitChange);
    const retries = retry(transientFailures, {
      maxAttempts: settings.maxRetries,
      backoff: new ExponentialBackoff({
        initialDelay: settings.initialDelayMs,
        maxDelay: settings.maxDelayMs,
      }),
    });
    this.policy = wrap(retries, breaker);
  }

  async listActiveLeases(): Promise<Lease[]> {
    const leases: Lease[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = await this.get(`/leases?status=ACTIVE&page=${page}&size=${PAGE_SIZE}`);
      const { items, total } = (body ?? {}) as { items?: unknown; total?: unknown };
      if (!Array.isArray(items) || typeof total !== 'number') {
        throw invalidAnswer();
      }
      try {
        leases.push(...items.map(toLease));
      } catch (error) {
        throw invalidAnswer(error);
      }
      if (items.length === 0 || leases.length >= total) {
        return leases;
      }
    }
    throw invalidAnswer();
  }

  private async get(path: string): Promise<unknown> {
    try {
      return await this.policy.execute(() => this.attempt(path));
    } catch (error) {
      if (error instanceof BrokenCircuitError) {
        throw new UpstreamError(
          503,
          'El servicio de contratos no está disponible. Intenta de nuevo en unos segundos.',
          { cause: error },
        );
      }
      if (error instanceof TransientFailure) {
        throw new UpstreamError(error.status, 'No pudimos consultar el servicio de contratos.', {
          cause: error,
        });
      }
      throw error;
    }
  }

  private async attempt(path: string): Promise<unknown> {
    let status: number;
    let raw: string;
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        headers: { Accept: 'application/json', ...outboundHeaders(currentContext()) },
        signal: AbortSignal.timeout(this.settings.timeoutMs),
      });
      status = response.status;
      raw = await response.text();
    } catch (error) {
      throw new TransientFailure(503, describeError(error));
    }
    if (status >= 500 || status === 429) {
      throw new TransientFailure(502, `contracts respondió ${status}`);
    }
    if (status !== 200) {
      throw invalidAnswer(`contracts respondió ${status}`);
    }
    try {
      return JSON.parse(raw);
    } catch (error) {
      throw invalidAnswer(error);
    }
  }
}
