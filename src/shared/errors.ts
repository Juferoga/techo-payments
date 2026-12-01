export interface FieldError {
  field: string;
  message: string;
}

export class DomainError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly errors: FieldError[] = [],
  ) {
    super(detail);
    this.name = new.target.name;
  }
}

export class ValidationError extends DomainError {
  constructor(errors: FieldError[], detail = 'La petición tiene datos que no son válidos.', code = 'VALIDATION_ERROR') {
    super(400, code, detail, errors);
  }
}

export class NotFoundError extends DomainError {
  constructor(detail: string, code = 'NOT_FOUND') {
    super(404, code, detail);
  }
}

export class ConflictError extends DomainError {
  constructor(detail: string, code = 'CONFLICT') {
    super(409, code, detail);
  }
}

export class ConcurrencyConflictError extends ConflictError {
  constructor() {
    super('El registro cambió mientras lo procesábamos. Intenta de nuevo.', 'CONCURRENT_UPDATE');
  }
}

export class RuleViolationError extends DomainError {
  constructor(detail: string, code = 'RULE_VIOLATION') {
    super(422, code, detail);
  }
}

export class UpstreamError extends DomainError {
  constructor(status: 502 | 503, detail: string, options?: ErrorOptions) {
    super(status, 'UPSTREAM_ERROR', detail);
    this.cause = options?.cause;
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
