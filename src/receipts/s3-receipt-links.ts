import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { StorageSettings } from '../config/configuration';
import type { Receipt } from './receipt';
import type { ReceiptLinks } from './receipt-links';

export const DOWNLOAD_URL_SECONDS = 300;

export class S3ReceiptLinks implements ReceiptLinks {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(region: string, { bucket, publicEndpoint, accessKey, secretKey }: StorageSettings) {
    this.bucket = bucket;
    this.client = new S3Client({
      region,
      endpoint: publicEndpoint,
      forcePathStyle: publicEndpoint !== undefined,
      credentials:
        accessKey && secretKey ? { accessKeyId: accessKey, secretAccessKey: secretKey } : undefined,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  downloadUrl(receipt: Receipt): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: receipt.objectKey,
        ResponseContentType: 'application/pdf',
        ResponseContentDisposition: `attachment; filename="${receipt.number}.pdf"`,
      }),
      { expiresIn: DOWNLOAD_URL_SECONDS },
    );
  }
}
