export interface StorageProvider {
  readonly name: string;

  upload(options: UploadOptions): Promise<string>;

  download(key: string): Promise<DownloadResult | null>;

  delete(key: string): Promise<void>;

  getPresignedUploadUrl?(options: PresignedUploadOptions): Promise<string>;

  healthCheck(): Promise<boolean>;
}

export interface UploadOptions {
  key: string;
  contentType: string;
  contentLength: number;
  body: ReadableStream<Uint8Array> | Buffer | Blob | Uint8Array;
  metadata?: Record<string, string>;
}

export interface DownloadResult {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength: number;
  metadata?: Record<string, string>;
}

export interface PresignedUploadOptions {
  key: string;
  contentType: string;
  maxSizeBytes: number;
  expiresInSeconds: number;
}

export function generateStorageKey(orgId: string, expenseId: string, attachmentId: string, ext: string): string {
  return `org_${orgId}/expenses/${expenseId}/${attachmentId}.${ext}`;
}