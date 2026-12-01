import { isIsoDate } from './bogota-time';
import { FieldError, ValidationError } from './errors';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const USER_ID_PATTERN = /^[\x21-\x2b\x2d-\x7e]{1,128}$/;

export type Check<T> = (value: unknown) => { value: T } | { problem: string };

const invalid = (problem: string) => ({ problem });
const valid = <T>(value: T) => ({ value });

export const uuid: Check<string> = (value) =>
  typeof value === 'string' && UUID_PATTERN.test(value) ? valid(value.toLowerCase()) : invalid('Debe ser un UUID.');

export const period: Check<string> = (value) =>
  typeof value === 'string' && PERIOD_PATTERN.test(value)
    ? valid(value)
    : invalid('Debe tener la forma AAAA-MM.');

export const isoDate: Check<string> = (value) =>
  typeof value === 'string' && isIsoDate(value) ? valid(value) : invalid('Debe ser una fecha AAAA-MM-DD.');

export const userId: Check<string> = (value) =>
  typeof value === 'string' && USER_ID_PATTERN.test(value)
    ? valid(value)
    : invalid('Debe ser un identificador de usuario válido.');

export const text =
  (maxLength: number): Check<string> =>
  (value) =>
    typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
      ? valid(value)
      : invalid(`Debe ser un texto de 1 a ${maxLength} caracteres.`);

export const positiveAmount: Check<number> = (value) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? valid(value)
    : invalid('Debe ser un número entero de pesos mayor que cero.');

export const oneOf =
  <T extends string>(options: readonly T[]): Check<T> =>
  (value) =>
    options.includes(value as T) ? valid(value as T) : invalid(`Debe ser uno de: ${options.join(', ')}.`);

export const integerText =
  (minimum: number, maximum: number): Check<number> =>
  (value) => {
    const parsed = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : Number.NaN;
    return parsed >= minimum && parsed <= maximum
      ? valid(parsed)
      : invalid(`Debe ser un entero entre ${minimum} y ${maximum}.`);
  };

export class FieldReader {
  private readonly errors: FieldError[] = [];
  private readonly source: Record<string, unknown>;

  constructor(source: unknown) {
    if (typeof source !== 'object' || source === null || Array.isArray(source)) {
      throw new ValidationError([{ field: 'body', message: 'Debe ser un objeto JSON.' }]);
    }
    this.source = source as Record<string, unknown>;
  }

  required<T>(field: string, check: Check<T>): T {
    if (this.source[field] === undefined || this.source[field] === null) {
      this.errors.push({ field, message: 'Es obligatorio.' });
      return undefined as T;
    }
    return this.read(field, check) as T;
  }

  optional<T>(field: string, check: Check<T>): T | undefined {
    return this.source[field] === undefined || this.source[field] === null ? undefined : this.read(field, check);
  }

  finish<T>(result: T): T {
    if (this.errors.length > 0) {
      throw new ValidationError(this.errors);
    }
    return result;
  }

  private read<T>(field: string, check: Check<T>): T | undefined {
    const outcome = check(this.source[field]);
    if ('problem' in outcome) {
      this.errors.push({ field, message: outcome.problem });
      return undefined;
    }
    return outcome.value;
  }
}

export function pathValue<T>(field: string, value: unknown, check: Check<T>): T {
  const reader = new FieldReader({ [field]: value });
  return reader.finish(reader.required(field, check));
}
