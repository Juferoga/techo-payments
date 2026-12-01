import type { Receipt } from './receipt';

export interface ReceiptLinks {
  downloadUrl(receipt: Receipt): Promise<string>;
}
