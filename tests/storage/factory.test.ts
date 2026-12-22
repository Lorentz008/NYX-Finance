import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { getStorageProvider, resetStorageProvider } from "@/lib/storage";
import { LocalStorageProvider } from "@/lib/storage/providers/local";
import { R2StorageProvider } from "@/lib/storage/providers/r2";
import { S3StorageProvider } from "@/lib/storage/providers/s3";
import { SupabaseStorageProvider } from "@/lib/storage/providers/supabase";

describe("Storage Factory", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    resetStorageProvider();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("should return LocalStorageProvider in dev when no env vars are set", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("OBJECT_STORAGE_ENDPOINT", "");

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(LocalStorageProvider);
  });

  it("should return R2StorageProvider when R2 endpoint is set", () => {
    vi.stubEnv("OBJECT_STORAGE_ENDPOINT", "https://abc.r2.cloudflarestorage.com");
    vi.stubEnv("OBJECT_STORAGE_BUCKET", "test-bucket");
    vi.stubEnv("OBJECT_STORAGE_ACCESS_KEY", "ak");
    vi.stubEnv("OBJECT_STORAGE_SECRET_KEY", "sk");

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(R2StorageProvider);
  });

  it("should return S3StorageProvider when S3 endpoint is set", () => {
    vi.stubEnv("OBJECT_STORAGE_ENDPOINT", "https://s3.us-east-1.amazonaws.com");
    vi.stubEnv("OBJECT_STORAGE_BUCKET", "test-bucket");
    vi.stubEnv("OBJECT_STORAGE_ACCESS_KEY", "ak");
    vi.stubEnv("OBJECT_STORAGE_SECRET_KEY", "sk");

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(S3StorageProvider);
  });

  it("should return SupabaseStorageProvider when Supabase endpoint is set", () => {
    vi.stubEnv("OBJECT_STORAGE_ENDPOINT", "https://project.supabase.co");
    vi.stubEnv("OBJECT_STORAGE_BUCKET", "test-bucket");
    vi.stubEnv("OBJECT_STORAGE_ACCESS_KEY", "ak");
    vi.stubEnv("OBJECT_STORAGE_SECRET_KEY", "sk");

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(SupabaseStorageProvider);
  });

  it("should throw in production if env vars are missing", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OBJECT_STORAGE_ENDPOINT", "");

    expect(() => getStorageProvider()).toThrow("OBJECT_STORAGE_* environment variables are required in production");
  });
});