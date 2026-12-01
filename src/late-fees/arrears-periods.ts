import { daysBetween, toBogotaDate } from '../shared/bogota-time';

export interface ArrearsPeriod {
  rentBalance: number;
  days: number;
}

export interface Installment {
  amount: number;
  paidAt: Date;
}

export function arrearsPeriods(
  rentAmount: number,
  dueDate: string,
  asOf: string,
  installments: readonly Installment[],
): ArrearsPeriod[] {
  const periods: ArrearsPeriod[] = [];
  let rentBalance = rentAmount;
  let periodStart = dueDate;
  const closePeriod = (end: string) => {
    const days = daysBetween(periodStart, end);
    if (days > 0 && rentBalance > 0) {
      periods.push({ rentBalance, days });
    }
  };
  for (const { amount, paidAt } of [...installments].sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime())) {
    const paidOn = toBogotaDate(paidAt);
    if (paidOn >= asOf) {
      break;
    }
    if (paidOn > periodStart) {
      closePeriod(paidOn);
      periodStart = paidOn;
    }
    rentBalance = Math.max(0, rentBalance - amount);
  }
  closePeriod(asOf);
  return periods;
}
