import { describe, expect, it } from 'vitest';
import { Receipt } from '../../src/receipts/receipt';
import { S3ReceiptLinks } from '../../src/receipts/s3-receipt-links';

describe('enlace de descarga', () => {
  it('firma contra la dirección pública, con ruta por bucket y vencimiento corto', async () => {
    const links = new S3ReceiptLinks('us-east-1', {
      bucket: 'techo-files',
      publicEndpoint: 'https://files.techo.localhost:8443',
      accessKey: 'techo-local',
      secretKey: 'techo-local-secret',
    });
    const receipt = Receipt.request('7b0c3f0e-0000-4000-8000-000000000001', 'TECHO-2026-000001', new Date());

    const url = new URL(await links.downloadUrl(receipt));

    expect(url.origin).toBe('https://files.techo.localhost:8443');
    expect(url.pathname).toBe(`/techo-files/${receipt.objectKey}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.has('x-amz-checksum-mode')).toBe(false);
  });
});
