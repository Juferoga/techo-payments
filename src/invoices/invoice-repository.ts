import type { PageRequest, Slice } from '../shared/paging';
import type { Invoice, InvoiceStatus } from './invoice';

export interface InvoiceFilter {
  tenantUserId?: string;
  ownerUserId?: string;
  leaseId?: string;
  status?: InvoiceStatus;
  period?: string;
  dueWindow?: { from: string; to: string };
}

export interface Balance {
  pendingAmount: number;
  overdueAmount: number;
  openInvoices: number;
  nextDueDate?: string;
}

export interface InvoiceRepository {
  findById(id: string): Promise<Invoice | undefined>;
  search(filter: InvoiceFilter, page: PageRequest): Promise<Slice<Invoice>>;
  listOpenIds(): Promise<string[]>;
  balanceOf(tenantUserId: string, today: string): Promise<Balance>;
  insertIfAbsent(invoice: Invoice): Promise<boolean>;
  update(invoice: Invoice): void;
}
