import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Readable } from "stream";
import { StorageProvider, UploadOptions, DownloadResult, PresignedUploadOptions } from "../types";

export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region?: string;
}

export class R2StorageProvider implements StorageProvider {
  readonly name = "r2";

  private client: S3Client;
  private bucket: string;

  constructor(config: R2Config) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: config.region || "auto",
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
    });
  }

  async upload(options: UploadOptions): Promise<string> {
    let body: Buffer | Readable | Uint8Array;
    if (options.body instanceof Buffer) {
      body = options.body;
    } else if (options.body instanceof Uint8Array) {
      body = options.body;
    } else if (options.body instanceof Blob) {
      body = Buffer.from(await options.body.arrayBuffer());
    } else if (options.body instanceof ReadableStream) {
      const chunks: Uint8Array[] = [];
      const reader = options.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      body = Buffer.concat(chunks);
    } else {
      throw new Error("Unsupported body type");
    }

    if (body.length !== options.contentLength) {
      throw new Error(`Content length mismatch: expected ${options.contentLength}, got ${body.length}`);
    }

    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: options.key,
      Body: body,
      ContentType: options.contentType,
      ContentLength: options.contentLength,
      Metadata: options.metadata,
    }));

    return options.key;
  }

  async download(key: string): Promise<DownloadResult | null> {
    try {
      const headResponse = await this.client.send(new HeadObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }));

      if (!headResponse.ContentLength) {
        return null;
      }

      const getResponse = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }));

      if (!getResponse.Body) {
        return null;
      }

      const stream = Readable.toWeb(getResponse.Body as Readable) as ReadableStream<Uint8Array>;

      return {
        stream,
        contentType: getResponse.ContentType || "application/octet-stream",
        contentLength: headResponse.ContentLength,
        metadata: getResponse.Metadata,
      };
    } catch (err: unknown) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === "NotFound" || e.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: key,
    }));
  }

  async getPresignedUploadUrl(options: PresignedUploadOptions): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: options.key,
      ContentType: options.contentType,
    });

    return getSignedUrl(this.client, command, { expiresIn: options.expiresInSeconds });
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({
        Bucket: this.bucket,
        Key: ".health-check",
      }));
      return true;
    } catch (err: unknown) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === "NotFound" || e.$metadata?.httpStatusCode === 404) {
        return true;
      }
      return false;
    }
  }
}