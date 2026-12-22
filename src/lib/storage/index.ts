import { StorageProvider } from "./types";
import { LocalStorageProvider } from "./providers/local";
import { R2StorageProvider, type R2Config } from "./providers/r2";
import { S3StorageProvider, type S3Config } from "./providers/s3";
import { SupabaseStorageProvider, type SupabaseConfig } from "./providers/supabase";

let _provider: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (_provider) return _provider;

  const endpoint = process.env.OBJECT_STORAGE_ENDPOINT;
  const bucket = process.env.OBJECT_STORAGE_BUCKET;
  const accessKey = process.env.OBJECT_STORAGE_ACCESS_KEY;
  const secretKey = process.env.OBJECT_STORAGE_SECRET_KEY;
  const region = process.env.OBJECT_STORAGE_REGION || "auto";

  const isProduction = process.env.NODE_ENV === "production";

  if (isProduction) {
    if (!endpoint || !bucket || !accessKey || !secretKey) {
      throw new Error(
        "OBJECT_STORAGE_* environment variables are required in production. " +
        "Configure R2, S3, or Supabase Storage."
      );
    }
  }

  if (endpoint?.includes("r2.cloudflarestorage.com")) {
    _provider = new R2StorageProvider({ endpoint: endpoint!, bucket: bucket!, accessKey: accessKey!, secretKey: secretKey!, region });
  } else if (endpoint?.includes("s3.") || endpoint?.includes("amazonaws.com")) {
    _provider = new S3StorageProvider({ endpoint: endpoint!, bucket: bucket!, accessKey: accessKey!, secretKey: secretKey!, region });
  } else if (endpoint?.includes("supabase.co") || endpoint?.includes("supabase.in")) {
    _provider = new SupabaseStorageProvider({ url: endpoint!, bucket: bucket!, accessKey: accessKey!, secretKey: secretKey! });
  } else if (!isProduction) {
    _provider = new LocalStorageProvider();
  } else {
    throw new Error(
      `Unknown object storage provider. Configure OBJECT_STORAGE_ENDPOINT for R2, S3, or Supabase.`
    );
  }

  return _provider;
}

export function setStorageProviderForTests(provider: StorageProvider) {
  _provider = provider;
}

export function resetStorageProvider() {
  _provider = null;
}

export type { StorageProvider, UploadOptions, DownloadResult, PresignedUploadOptions } from "./types";
export { LocalStorageProvider } from "./providers/local";
export { R2StorageProvider, type R2Config } from "./providers/r2";
export { S3StorageProvider, type S3Config } from "./providers/s3";
export { SupabaseStorageProvider, type SupabaseConfig } from "./providers/supabase";
export { generateStorageKey } from "./types";