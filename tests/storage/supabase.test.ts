import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { SupabaseStorageProvider } from "@/lib/storage/providers/supabase";

describe("SupabaseStorageProvider", () => {
  let provider: SupabaseStorageProvider;
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch = vi.fn();
    global.fetch = mockFetch as unknown as typeof fetch;

    provider = new SupabaseStorageProvider({
      url: "https://test.supabase.co",
      bucket: "test-bucket",
      accessKey: "test-access-key",
      secretKey: "test-secret-key",
    });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("should upload a file", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: vi.fn().mockResolvedValue("OK"),
    });

    await provider.upload({
      key: "test.txt",
      contentType: "text/plain",
      contentLength: 11,
      body: Buffer.from("Hello World"),
    });

    expect(mockFetch).toHaveBeenCalledWith(
      "https://test.supabase.co/storage/v1/object/test-bucket/test.txt",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: expect.stringContaining("Basic"),
          "Content-Type": "text/plain",
          "x-upsert": "true",
        }),
        body: expect.any(Uint8Array),
      })
    );
  });

  it("should download a file", async () => {
    // Create a proper mock for Node.js stream (what the provider expects)
    const mockNodeStream = {
      on: vi.fn((event, cb) => {
        if (event === "data") cb(Buffer.from("Hello World"));
        if (event === "end") cb();
      }),
    };

    mockFetch
      .mockResolvedValueOnce({ // HEAD request
        ok: true,
        status: 200,
        headers: new Headers({
          "Content-Length": "11",
          "Content-Type": "text/plain",
          "x-meta-custom": "value",
        }),
      })
      .mockResolvedValueOnce({ // GET request
        ok: true,
        status: 200,
        body: mockNodeStream,
      });

    const result = await provider.download("test.txt");

    expect(result).not.toBeNull();
    expect(result?.contentLength).toBe(11);
    expect(result?.contentType).toBe("text/plain");
    expect(result?.metadata?.custom).toBe("value");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("should return null for non-existent file", async () => {
    const error = new Error("Supabase Storage error (404): Not Found");
    mockFetch.mockRejectedValue(error);

    const result = await provider.download("ghost.txt");
    expect(result).toBeNull();
  });

  it("should delete a file", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: vi.fn().mockResolvedValue("OK"),
    });

    await provider.delete("test.txt");

    expect(mockFetch).toHaveBeenCalledWith(
      "https://test.supabase.co/storage/v1/object/test-bucket/test.txt",
      expect.objectContaining({
        method: "DELETE",
        headers: expect.objectContaining({
          Authorization: expect.stringContaining("Basic"),
        }),
      })
    );
  });

  it("should generate presigned upload URL", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ signedURL: "/object/sign/test-bucket/test.txt?token=abc" }),
    });

    const url = await provider.getPresignedUploadUrl({
      key: "test.txt",
      contentType: "text/plain",
      maxSizeBytes: 1024,
      expiresInSeconds: 3600,
    });

    expect(url).toBe("https://test.supabase.co/storage/v1/object/sign/test-bucket/test.txt?token=abc");
    expect(mockFetch).toHaveBeenCalledWith(
      "https://test.supabase.co/storage/v1/object/sign/test-bucket/test.txt",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: expect.stringContaining("Basic"),
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({ expiresIn: 3600 }),
      })
    );
  });

  it("should pass health check when bucket accessible", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
    });

    const result = await provider.healthCheck();
    expect(result).toBe(true);
  });

  it("should fail health check on error", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));

    const result = await provider.healthCheck();
    expect(result).toBe(false);
  });
});