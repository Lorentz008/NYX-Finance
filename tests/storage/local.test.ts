import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { LocalStorageProvider } from "@/lib/storage/providers/local";
import fs from "fs/promises";
import path from "path";
import os from "os";

describe("LocalStorageProvider", () => {
  let tmpDir: string;
  let provider: LocalStorageProvider;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "nyx-storage-test-"));
    provider = new LocalStorageProvider(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("should upload and download a file", async () => {
    const key = "test.txt";
    const content = "Hello World";
    const body = Buffer.from(content);

    await provider.upload({
      key,
      contentType: "text/plain",
      contentLength: body.length,
      body,
    });

    const result = await provider.download(key);
    expect(result).not.toBeNull();
    expect(result?.contentLength).toBe(body.length);

    const reader = result!.stream.getReader();
    let downloadedContent = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      downloadedContent += Buffer.from(value).toString();
    }
    expect(downloadedContent).toBe(content);
  });

  it("should prevent path traversal", async () => {
    await expect(provider.upload({
      key: "../traversal.txt",
      contentType: "text/plain",
      contentLength: 5,
      body: Buffer.from("hello"),
    })).rejects.toThrow("path traversal attempt");
  });

  it("should return null for non-existent files", async () => {
    const result = await provider.download("ghost.txt");
    expect(result).toBeNull();
  });

  it("should delete a file", async () => {
    const key = "to-delete.txt";
    await provider.upload({
      key,
      contentType: "text/plain",
      contentLength: 4,
      body: Buffer.from("data"),
    });

    await provider.delete(key);
    const result = await provider.download(key);
    expect(result).toBeNull();
  });

  it("should pass health check", async () => {
    const ok = await provider.healthCheck();
    expect(ok).toBe(true);
  });
});