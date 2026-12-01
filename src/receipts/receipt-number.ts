const LAST_SEQUENCE = 999_999;

export const receiptNumberPrefix = (year: number) => `TECHO-${year}-`;

export function nextReceiptNumber(year: number, lastNumber: string | undefined): string {
  const sequence = lastNumber ? Number(lastNumber.slice(receiptNumberPrefix(year).length)) + 1 : 1;
  if (!(sequence <= LAST_SEQUENCE)) {
    throw new Error(`No quedan consecutivos de recibo para ${year}.`);
  }
  return `${receiptNumberPrefix(year)}${String(sequence).padStart(6, '0')}`;
}
