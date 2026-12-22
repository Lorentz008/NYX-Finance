import { StorageProvider, UploadOptions, DownloadResult, PresignedUploadOptions } from "../types";

export interface SupabaseConfig {
  url: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

function toWebStream(nodeStream: NodeJS.ReadableStream): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on("data", (chunk) => controller.enqueue(new Uint8Array(chunk)));
      nodeStream.on("end", () => controller.close());
      nodeStream.on("error", (err) => controller.error(err));
    },
  });
}

export class SupabaseStorageProvider implements StorageProvider {
  readonly name = "supabase";

  private baseUrl: string;
  private bucket: string;
  private accessKey: string;
  private secretKey: string;

  constructor(config: SupabaseConfig) {
    this.baseUrl = config.url.replace(/\/+$/, "");
    this.bucket = config.bucket;
    this.accessKey = config.accessKey;
    this.secretKey = config.secretKey;
  }

  private getAuthHeaders(): Record<string, string> {
    const token = Buffer.from(`${this.accessKey}:${this.secretKey}`).toString("base64");
    return {
      Authorization: `Basic ${token}`,
      "Content-Type": "application/json",
    };
  }

  private async request(
    method: string,
    path: string,
    body?: BodyInit,
    headers?: Record<string, string>
  ): Promise<Response> {
    const url = `${this.baseUrl}/storage/v1${path}`;
    const response = await fetch(url, {
      method,
      headers: {
        ...this.getAuthHeaders(),
        ...headers,
      },
      body,
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Supabase Storage error (${response.status}): ${error}`);
    }

    return response;
  }

  async upload(options: UploadOptions): Promise<string> {
    let body: Buffer;
    if (options.body instanceof Buffer) {
      body = options.body;
    } else if (options.body instanceof Uint8Array) {
      body = Buffer.from(options.body);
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

    const metadataHeaders: Record<string, string> = {
      "Content-Type": options.contentType,
      "x-upsert": "true",
    };

    if (options.metadata) {
      for (const [key, value] of Object.entries(options.metadata)) {
        metadataHeaders[`x-meta-${key}`] = value;
      }
    }

    await this.request("POST", `/object/${this.bucket}/${options.key}`, new Uint8Array(body), metadataHeaders);

    return options.key;
  }

  async download(key: string): Promise<DownloadResult | null> {
    try {
      const headResponse = await this.request("HEAD", `/object/${this.bucket}/${key}`);
      const contentLength = headResponse.headers.get("Content-Length");
      const contentType = headResponse.headers.get("Content-Type") || "application/octet-stream";

      if (!contentLength) {
        return null;
      }

      const getResponse = await this.request("GET", `/object/${this.bucket}/${key}`);

      const stream = toWebStream(getResponse.body as unknown as NodeJS.ReadableStream);

      const metadata: Record<string, string> = {};
      for (const [k, v] of headResponse.headers.entries()) {
        if (k.startsWith("x-meta-")) {
          metadata[k.slice(7)] = v;
        }
      }

      return {
        stream,
        contentType,
        contentLength: parseInt(contentLength, 10),
        metadata,
      };
    } catch (err: unknown) {
      const e = err as { message?: string };
      if (e.message?.includes("404")) {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await this.request("DELETE", `/object/${this.bucket}/${key}`);
  }

  async getPresignedUploadUrl(options: PresignedUploadOptions): Promise<string> {
    const response = await this.request("POST", `/object/sign/${this.bucket}/${options.key}`, JSON.stringify({
      expiresIn: options.expiresInSeconds,
    }));

    const data = await response.json();
    return `${this.baseUrl}/storage/v1${data.signedURL}`;
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.request("GET", `/bucket/${this.bucket}`);
      return true;
    } catch {
      return false;
    }
  }
}