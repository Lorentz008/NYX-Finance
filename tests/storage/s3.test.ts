import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { S3StorageProvider } from "@/lib/storage/providers/s3";
import { S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Readable } from "stream";

vi.mock("@aws-sdk/client-s3", async () => {
  const actual = await vi.importActual("@aws-sdk/client-s3");
  return {
    ...actual,
    S3Client: vi.fn(),
  };
});
vi.mock("@aws-sdk/s3-request-presigner");

describe("S3StorageProvider", () => {
  let provider: S3StorageProvider;
  let mockSend: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSend = vi.fn();
    (S3Client as any).mockImplementation(function () {
      return { send: mockSend };
    });

    provider = new S3StorageProvider({
      endpoint: "https://s3.us-east-1.amazonaws.com",
      bucket: "test-bucket",
      accessKey: "test-access-key",
      secretKey: "test-secret-key",
      region: "us-east-1",
    });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("should upload a file", async () => {
    mockSend.mockResolvedValue({});

    await provider.upload({
      key: "test.txt",
      contentType: "text/plain",
      contentLength: 11,
      body: Buffer.from("Hello World"),
    });

    expect(mockSend).toHaveBeenCalled();
    const call = mockSend.mock.calls[0]?.[0];
    expect(call).toBeDefined();
    if (call) {
      expect(call.input.Bucket).toBe("test-bucket");
      expect(call.input.Key).toBe("test.txt");
      expect(call.input.ContentType).toBe("text/plain");
    }
  });

  it("should download a file", async () => {
    const mockBody = Readable.from(Buffer.from("Hello World"));
    mockSend
      .mockResolvedValueOnce({ ContentLength: 11, ContentType: "text/plain" }) // HeadObject
      .mockResolvedValueOnce({ Body: mockBody, ContentType: "text/plain" }); // GetObject

    const result = await provider.download("test.txt");

    expect(result).not.toBeNull();
    expect(result?.contentLength).toBe(11);
    expect(result?.contentType).toBe("text/plain");
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it("should return null for non-existent file", async () => {
    const error = new Error("Not Found") as any;
    error.name = "NotFound";
    error.$metadata = { httpStatusCode: 404 };
    mockSend.mockRejectedValue(error);

    const result = await provider.download("ghost.txt");
    expect(result).toBeNull();
  });

  it("should delete a file", async () => {
    mockSend.mockResolvedValue({});

    await provider.delete("test.txt");

    expect(mockSend).toHaveBeenCalled();
    const call = mockSend.mock.calls[0]?.[0];
    expect(call).toBeDefined();
    if (call) {
      expect(call.input.Bucket).toBe("test-bucket");
      expect(call.input.Key).toBe("test.txt");
    }
  });

  it("should generate presigned upload URL", async () => {
    (getSignedUrl as any).mockResolvedValue("https://signed-url.example.com");

    const url = await provider.getPresignedUploadUrl({
      key: "test.txt",
      contentType: "text/plain",
      maxSizeBytes: 1024,
      expiresInSeconds: 3600,
    });

    expect(url).toBe("https://signed-url.example.com");
    expect(getSignedUrl).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Object),
      { expiresIn: 3600 }
    );
  });

  it("should pass health check when bucket accessible", async () => {
    mockSend.mockResolvedValue({});

    const result = await provider.healthCheck();
    expect(result).toBe(true);
  });

  it("should pass health check when .health-check not found (404)", async () => {
    const error = new Error("Not Found") as any;
    error.name = "NotFound";
    error.$metadata = { httpStatusCode: 404 };
    mockSend.mockRejectedValue(error);

    const result = await provider.healthCheck();
    expect(result).toBe(true);
  });

  it("should fail health check on other errors", async () => {
    const error = new Error("Forbidden") as any;
    error.name = "Forbidden";
    error.$metadata = { httpStatusCode: 403 };
    mockSend.mockRejectedValue(error);

    const result = await provider.healthCheck();
    expect(result).toBe(false);
  });
});