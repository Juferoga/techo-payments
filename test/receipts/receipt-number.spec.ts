import { describe, expect, it } from 'vitest';
import { nextReceiptNumber } from '../../src/receipts/receipt-number';

describe('consecutivo del recibo', () => {
  it('sigue al último del año con seis dígitos y no se desborda en silencio', () => {
    expect(nextReceiptNumber(2026, undefined)).toBe('TECHO-2026-000001');
    expect(nextReceiptNumber(2026, 'TECHO-2026-000999')).toBe('TECHO-2026-001000');
    expect(() => nextReceiptNumber(2026, 'TECHO-2026-999999')).toThrow('consecutivos');
  });
});
