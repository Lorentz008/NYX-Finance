import { describe, expect, it, vi } from "vitest";
import { getStorageProvider, resetStorageProvider } from "@/lib/storage";
import { LocalStorageProvider } from "@/lib/storage/providers/local";
import { R2StorageProvider } from "@/lib/storage/providers/r2";
import { S3StorageProvider } from "@/lib/storage/providers/s3";
import { SupabaseStorageProvider } from "@/lib/storage/providers/supabase";

describe("Storage Factory", () => {
  const env = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...env };
    resetStorageProvider();
  });

  afterEach(() => {
    process.env = env;
  });

  it("should return LocalStorageProvider in dev when no env vars are set", () => {
    process.env.NODE_ENV = "development";
    delete process.env.OBJECT_STORAGE_ENDPOINT;

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(LocalStorageProvider);
  });

  it("should return R2StorageProvider when R2 endpoint is set", () => {
    process.env.OBJECT_STORAGE_ENDPOINT = "https://abc.r2.cloudflarestorage.com";
    process.env.OBJECT_STORAGE_BUCKET = "test-bucket";
    process.env.OBJECT_STORAGE_ACCESS_KEY = "ak";
    process.env.OBJECT_STORAGE_SECRET_KEY = "sk";

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(R2StorageProvider);
  });

  it("should return S3StorageProvider when S3 endpoint is set", () => {
    process.env.OBJECT_STORAGE_ENDPOINT = "https://s3.us-east-1.amazonaws.com";
    process.env.OBJECT_STORAGE_BUCKET = "test-bucket";
    process.env.OBJECT_STORAGE_ACCESS_KEY = "ak";
    process.env.OBJECT_STORAGE_SECRET_KEY = "sk";

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(S3StorageProvider);
  });

  it("should return SupabaseStorageProvider when Supabase endpoint is set", () => {
    process.env.OBJECT_STORAGE_ENDPOINT = "https://project.supabase.co";
    process.env.OBJECT_STORAGE_BUCKET = "test-bucket";
    process.env.OBJECT_STORAGE_ACCESS_KEY = "ak";
    process.env.OBJECT_STORAGE_SECRET_KEY = "sk";

    const provider = getStorageProvider();
    expect(provider).toBeInstanceOf(SupabaseStorageProvider);
  });

  it("should throw in production if env vars are missing", () => {
    process.env.NODE_ENV = "production";
    delete process.env.OBJECT_STORAGE_ENDPOINT;

    expect(() => getStorageProvider()).toThrow("OBJECT_STORAGE_* environment variables are required in production");
  });
});