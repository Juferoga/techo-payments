import { createHash } from 'node:crypto';
import { ValidationError } from '../shared/errors';

const KEY_PATTERN = /^[\x20-\x7e]{1,255}$/;

export function readIdempotencyKey(header: string | undefined): string {
  const trimmed = header?.trim() ?? '';
  const unquoted =
    trimmed.length > 1 && trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
  if (!unquoted) {
    throw new ValidationError(
      [{ field: 'Idempotency-Key', message: 'Es obligatoria.' }],
      'Envía la cabecera Idempotency-Key para registrar un pago.',
      'IDEMPOTENCY_KEY_REQUIRED',
    );
  }
  if (!KEY_PATTERN.test(unquoted)) {
    throw new ValidationError([
      { field: 'Idempotency-Key', message: 'Debe tener de 1 a 255 caracteres ASCII imprimibles.' },
    ]);
  }
  return unquoted;
}

export function hashRequest(parts: readonly (string | number | null)[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
