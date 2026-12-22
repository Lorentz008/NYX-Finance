import { promises as fs } from "fs";
import path from "path";
import { StorageProvider, UploadOptions, DownloadResult, PresignedUploadOptions } from "../types";

export class LocalStorageProvider implements StorageProvider {
  readonly name = "local";

  private root: string;

  constructor(root?: string) {
    this.root = root || (process.env.VERCEL ? "/tmp/nyx-uploads" : path.join(process.cwd(), "uploads"));
  }

  private getFullPath(key: string): string {
    const fullPath = path.resolve(this.root, key);
    const resolvedRoot = path.resolve(this.root);
    if (!fullPath.startsWith(resolvedRoot)) {
      throw new Error("Invalid key: path traversal attempt");
    }
    return fullPath;
  }

  async upload(options: UploadOptions): Promise<string> {
    const fullPath = this.getFullPath(options.key);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });

    let buffer: Buffer;
    if (options.body instanceof Buffer) {
      buffer = options.body;
    } else if (options.body instanceof Uint8Array) {
      buffer = Buffer.from(options.body);
    } else if (options.body instanceof Blob) {
      buffer = Buffer.from(await options.body.arrayBuffer());
    } else if (options.body instanceof ReadableStream) {
      const chunks: Uint8Array[] = [];
      const reader = options.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      buffer = Buffer.concat(chunks);
    } else {
      throw new Error("Unsupported body type");
    }

    if (buffer.length !== options.contentLength) {
      throw new Error(`Content length mismatch: expected ${options.contentLength}, got ${buffer.length}`);
    }

    await fs.writeFile(fullPath, buffer);
    return options.key;
  }

  async download(key: string): Promise<DownloadResult | null> {
    const fullPath = this.getFullPath(key);
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) return null;

      const fileHandle = await fs.open(fullPath, "r");
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const buffer = Buffer.alloc(64 * 1024);
          try {
            let result: { bytesRead: number; buffer: Buffer };
            while ((result = await fileHandle.read(buffer, 0, buffer.length, null)).bytesRead > 0) {
              controller.enqueue(new Uint8Array(buffer.subarray(0, result.bytesRead)));
            }
            controller.close();
          } catch (err) {
            controller.error(err);
          } finally {
            await fileHandle.close();
          }
        },
      });

      return {
        stream,
        contentType: "application/octet-stream",
        contentLength: stat.size,
      };
    } catch (err: unknown) {
      if (err instanceof Error && "code" in err && err.code === "ENOENT") return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    const fullPath = this.getFullPath(key);
    try {
      await fs.unlink(fullPath);
      await this.cleanupEmptyDirs(path.dirname(fullPath));
    } catch (err: unknown) {
      if (err instanceof Error && "code" in err && err.code !== "ENOENT") throw err;
    }
  }

  private async cleanupEmptyDirs(dir: string): Promise<void> {
    const resolvedRoot = path.resolve(this.root);
    const resolvedDir = path.resolve(dir);
    if (!resolvedDir.startsWith(resolvedRoot) || resolvedDir === resolvedRoot) return;

    try {
      const entries = await fs.readdir(resolvedDir);
      if (entries.length === 0) {
        await fs.rmdir(resolvedDir);
        await this.cleanupEmptyDirs(path.dirname(resolvedDir));
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      await fs.mkdir(this.root, { recursive: true });
      const testFile = path.join(this.root, ".health-check");
      await fs.writeFile(testFile, "ok");
      await fs.unlink(testFile);
      return true;
    } catch {
      return false;
    }
  }

  async getPresignedUploadUrl(options: PresignedUploadOptions): Promise<string> {
    // Local storage provider returns a mock URL for development/testing
    return `http://localhost/api/v1/uploads/local?key=${encodeURIComponent(options.key)}`;
  }
}