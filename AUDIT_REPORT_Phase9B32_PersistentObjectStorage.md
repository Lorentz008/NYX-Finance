# Phase 9B.3.2 — Persistent Object Storage Audit Report

**Date:** 2026-12-22  
**Git Baseline:** `115668a` (feat: add distributed rate limiting with Upstash Redis)  
**Scope:** Read-only audit of file storage implementation — STOP after report, do NOT implement

---

## Executive Summary

The NYX Finance platform currently uses **ephemeral `/tmp/nyx-uploads` filesystem storage** on Vercel for expense receipt attachments only. This is **not production-viable** — Vercel's `/tmp` is cleared on every deployment and function invocation. All other file-like operations (CSV imports, invoice PDFs, reconciliation exports) either store data in the database or generate content on-demand.

**Recommendation:** Replace `/tmp/nyx-uploads` with **tenant-isolated, durable object storage** (Cloudflare R2 / AWS S3 / Supabase Storage) using the existing `.env.example` configuration placeholders.

---

## 1. Current File Storage Implementation Audit

### 1.1 Files Currently Using Filesystem Storage

| Feature | Storage Method | Location | Persistence |
|---------|---------------|----------|-------------|
| **Expense Attachments (Receipts)** | Local filesystem (`/tmp/nyx-uploads`) | `src/app/api/v1/expenses/[id]/attachments/route.ts` | ❌ Ephemeral (lost on deploy/cold start) |
| CSV Imports | Database (`ImportedFile` model + `fileHash`) | `src/app/api/v1/imports/route.ts` | ✅ Persistent (PostgreSQL) |
| Invoice PDFs | Generated on-demand | `src/app/api/v1/invoices/[id]/pdf/route.ts` | ✅ No storage needed |
| Reconciliation Exports | Generated on-demand | `src/app/api/v1/reconciliation/export/route.ts` | ✅ No storage needed |

**Critical Finding:** Only **Expense Attachments** use filesystem storage. All other "file" operations are database-backed or ephemeral-by-design.

### 1.2 Expense Attachment Upload Endpoint (`POST /api/v1/expenses/[id]/attachments`)

**File:** `src/app/api/v1/expenses/[id]/attachments/route.ts`

```typescript
// Current implementation (lines 1-60)
function getUploadRoot(): string {
  if (process.env.VERCEL) return "/tmp/nyx-uploads";
  return path.join(process.cwd(), "uploads");
}

const ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg", 
  "image/webp",
  "application/pdf",
];

const MAX_FILE_SIZE = 2 * 1024 * 1024; // 2MB

// Storage key format: ${orgId}/${expenseId}_${randomHex}.${ext}
// Example: org_abc123/exp_xyz789_a1b2c3d4.pdf
```

**Validation & Security:**
- ✅ MIME type allowlist (PNG, JPEG, WebP, PDF)
- ✅ 2MB file size limit
- ✅ Tenant isolation via `requireTenantContext("uploads_write_org")` → gets `ctx.organization.id`
- ✅ Rate limited via `"uploads_write_org"` policy (distributed rate limiting with Upstash Redis)
- ✅ Audit logging via `recordAuditLog("attachment.uploaded")`
- ⚠️ **Path traversal protection** exists in download endpoint but NOT in upload (though storage key is generated server-side)

### 1.3 Expense Attachment Download Endpoint (`GET /api/v1/expenses/[id]/attachments/[attId]`)

**File:** `src/app/api/v1/expenses/[id]/attachments/[attId]/route.ts`

```typescript
// Path traversal protection (lines 45-55)
const uploadRoot = getUploadRoot();
const requestedPath = path.resolve(uploadRoot, attachment.storageKey);
if (!requestedPath.startsWith(path.resolve(uploadRoot))) {
  return NextResponse.json({ error: { code: "FORBIDDEN", message: "Invalid file path" }}, { status: 403 });
}
```

**Security:**
- ✅ Tenant validation via `requireTenantContext("expenses:read")`
- ✅ Ownership check: `attachment.expense.organizationId === ctx.organization.id`
- ✅ Path traversal protection via `path.resolve() + startsWith`
- ✅ Proper `Content-Type` and `Content-Disposition` headers

### 1.4 Missing: DELETE Endpoint

No `DELETE /api/v1/expenses/[id]/attachments/[attId]` endpoint exists. This will be needed for object storage lifecycle management.

### 1.5 Code Duplication

The `getUploadRoot()` helper is **duplicated** in both:
- `src/app/api/v1/expenses/[id]/attachments/route.ts` (line 7)
- `src/app/api/v1/expenses/[id]/attachments/[attId]/route.ts` (line 7)

Should be extracted to a shared utility.

### 1.6 Database Schema (Prisma)

**File:** `prisma/schema.prisma` (lines 1395-1409)

```prisma
model ExpenseAttachment {
  id          String   @id @default(cuid())
  expenseId   String
  expense     Expense  @relation(fields: [expenseId], references: [id], onDelete: Cascade)
  fileName    String
  mimeType    String
  fileSize    Int
  storageKey  String   // Currently: "orgId/expenseId_randomHex.ext"
  createdAt   DateTime @default(now())

  @@index([expenseId])
}
```

**Current `storageKey` format:** `${orgId}/${expenseId}_${randomHex}.${ext}`

This format is **compatible with object storage** — just needs to become the object key in the bucket.

---

## 2. Frontend Upload Component

### 2.1 Web Dashboard

**File:** `src/app/dashboard/expenses/page.tsx` (lines 126-141, 294-302)

```tsx
async function handleReceiptUpload(expenseId: string, file: File | undefined) {
  if (!file) return;
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/v1/expenses/${expenseId}/attachments`, {
    method: "POST",
    body: form,
  });
  // ...
}

// Input accept attribute (line 299)
accept="image/png,image/jpeg,image/webp,application/pdf"
```

- ✅ Uses standard `FormData` + `fetch` — compatible with any backend storage
- ✅ File type validation matches backend allowlist
- ✅ No direct filesystem access — fully decoupled

### 2.2 Mobile App

**Finding:** No mobile application exists in the codebase. The `phase6-mobile-workflows.test.ts` tests mobile *API endpoints* (auth, push tokens), not a native app. Frontend is Next.js web only.

---

## 3. Environment Configuration

**File:** `.env.example` (lines 62-66)

```bash
# Object Storage (R2 / S3 / Supabase Storage)
OBJECT_STORAGE_ENDPOINT=
OBJECT_STORAGE_BUCKET=
OBJECT_STORAGE_ACCESS_KEY=
OBJECT_STORAGE_SECRET_KEY=
OBJECT_STORAGE_PUBLIC_URL=
```

✅ Placeholders already exist for all major S3-compatible providers.

---

## 4. Related File Operations (No Changes Needed)

| Feature | Current Implementation | Assessment |
|---------|----------------------|------------|
| **CSV Imports** | Raw CSV in request body → `ImportedFile` record with `fileHash` (SHA-256) | ✅ Database-backed, no filesystem |
| **Invoice PDFs** | Generated on-demand via `generateInvoicePdfBuffer()` | ✅ No persistent storage |
| **Reconciliation Exports** | Generated on-demand CSV stream | ✅ No persistent storage |
| **Error Reports** | Stored as JSON in `ImportedFile.errorReport` | ✅ Database-backed |

---

## 5. Proposed Architecture

### 5.1 Storage Provider Abstraction

Create a **provider-agnostic storage interface** at `src/lib/storage/`:

```
src/lib/storage/
├── index.ts              # Exports: getStorageProvider(), StorageProvider interface
├── types.ts              # StorageProvider interface, UploadOptions, DownloadResult
├── providers/
│   ├── r2.ts             # Cloudflare R2 implementation
│   ├── s3.ts             # AWS S3 implementation  
│   └── supabase.ts       # Supabase Storage implementation
└── local.ts              # Local filesystem (dev only, uses /tmp or ./uploads)
```

### 5.2 StorageProvider Interface

```typescript
// src/lib/storage/types.ts
export interface StorageProvider {
  readonly name: string;
  
  // Upload returns the object key (storageKey) used for retrieval
  upload(options: UploadOptions): Promise<string>;
  
  // Returns readable stream + metadata for download
  download(key: string): Promise<DownloadResult | null>;
  
  // Delete object by key
  delete(key: string): Promise<void>;
  
  // Generate presigned URL for direct browser upload (optional, phase 2)
  getPresignedUploadUrl?(options: PresignedUploadOptions): Promise<string>;
  
  // Health check
  healthCheck(): Promise<boolean>;
}

export interface UploadOptions {
  key: string;                    // Object key (tenant-scoped)
  contentType: string;
  contentLength: number;
  body: ReadableStream | Buffer | Blob;
  metadata?: Record<string, string>;
}

export interface DownloadResult {
  stream: ReadableStream;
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
```

### 5.3 Provider Selection Logic

```typescript
// src/lib/storage/index.ts
import { StorageProvider } from "./types";
import { LocalStorageProvider } from "./providers/local";
import { R2StorageProvider } from "./providers/r2";
import { S3StorageProvider } from "./providers/s3";
import { SupabaseStorageProvider } from "./providers/supabase";

let _provider: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (_provider) return _provider;
  
  const endpoint = process.env.OBJECT_STORAGE_ENDPOINT;
  const bucket = process.env.OBJECT_STORAGE_BUCKET;
  const accessKey = process.env.OBJECT_STORAGE_ACCESS_KEY;
  const secretKey = process.env.OBJECT_STORAGE_SECRET_KEY;
  
  // Production: require object storage configuration
  if (process.env.NODE_ENV === "production") {
    if (!endpoint || !bucket || !accessKey || !secretKey) {
      throw new Error(
        "OBJECT_STORAGE_* environment variables are required in production. " +
        "Configure R2, S3, or Supabase Storage."
      );
    }
  }
  
  // Detect provider from endpoint
  if (endpoint?.includes("r2.cloudflarestorage.com")) {
    _provider = new R2StorageProvider({ endpoint, bucket, accessKey, secretKey });
  } else if (endpoint?.includes("s3.") || endpoint?.includes("amazonaws.com")) {
    _provider = new S3StorageProvider({ endpoint, bucket, accessKey, secretKey });
  } else if (endpoint?.includes("supabase.co")) {
    _provider = new SupabaseStorageProvider({ endpoint, bucket, accessKey, secretKey });
  } else if (process.env.NODE_ENV === "development") {
    // Dev fallback: local filesystem
    _provider = new LocalStorageProvider();
  } else {
    throw new Error(
      `Unknown object storage provider. Configure OBJECT_STORAGE_ENDPOINT for R2, S3, or Supabase.`
    );
  }
  
  return _provider;
}

// For testing
export function setStorageProviderForTests(provider: StorageProvider) {
  _provider = provider;
}
```

### 5.4 Tenant-Isolated Key Format

**Current:** `${orgId}/${expenseId}_${randomHex}.${ext}`

**Proposed (unchanged format, now as object key):**
```
org_{orgId}/expenses/{expenseId}/{attachmentId}.{ext}
```

**Rationale:**
- `org_{orgId}` prefix ensures tenant isolation at bucket level
- `expenses/` prefix allows future expansion (e.g., `invoices/`, `reports/`)
- `{attachmentId}` (cuid) as filename prevents collisions, enables direct lookup
- Extension preserved for MIME type detection

**Migration:** Existing keys in DB (`orgId/expenseId_randomHex.ext`) can be migrated by:
1. Reading existing file from `/tmp` (if still available)
2. Re-uploading to object storage with new key format
3. Updating `ExpenseAttachment.storageKey` in database

### 5.5 Updated Upload Endpoint

```typescript
// src/app/api/v1/expenses/[id]/attachments/route.ts (refactored)
import { getStorageProvider } from "@/lib/storage";
import { requireTenantContext } from "@/lib/rbac";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext(req, "uploads_write_org");
  const { id: expenseId } = await params;
  
  // Validate expense belongs to tenant
  const expense = await prisma.expense.findFirst({
    where: { id: expenseId, organizationId: ctx.organization.id },
    select: { id: true },
  });
  if (!expense) return notFound();
  
  const formData = await req.formData();
  const file = formData.get("file") as File;
  
  // Validate file
  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    return NextResponse.json({ error: { code: "INVALID_FILE_TYPE" }}, { status: 400 });
  }
  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: { code: "FILE_TOO_LARGE" }}, { status: 400 });
  }
  
  // Generate storage key: org_{orgId}/expenses/{expenseId}/{attachmentId}.{ext}
  const attachmentId = `att_${randomBytes(8).toString("hex")}`;
  const ext = file.type === "application/pdf" ? "pdf" : file.type.split("/")[1];
  const storageKey = `org_${ctx.organization.id}/expenses/${expenseId}/${attachmentId}.${ext}`;
  
  // Upload to object storage
  const provider = getStorageProvider();
  await provider.upload({
    key: storageKey,
    contentType: file.type,
    contentLength: file.size,
    body: Buffer.from(await file.arrayBuffer()),
    metadata: {
      organizationId: ctx.organization.id,
      expenseId,
      originalFileName: file.name,
      uploadedBy: ctx.userId,
    },
  });
  
  // Create database record
  const attachment = await prisma.expenseAttachment.create({
    data: {
      expenseId,
      fileName: file.name,
      mimeType: file.type,
      fileSize: file.size,
      storageKey, // Now an object storage key
    },
  });
  
  await recordAuditLog({ ... });
  
  return NextResponse.json({ attachment }, { status: 201 });
}
```

### 5.6 Updated Download Endpoint

```typescript
// src/app/api/v1/expenses/[id]/attachments/[attId]/route.ts (refactored)
import { getStorageProvider } from "@/lib/storage";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; attId: string }> }) {
  const ctx = await requireTenantContext(req, "expenses:read");
  const { id: expenseId, attId } = await params;
  
  const attachment = await prisma.expenseAttachment.findFirst({
    where: { 
      id: attId, 
      expenseId,
      expense: { organizationId: ctx.organization.id },
    },
  });
  
  if (!attachment) return notFound();
  
  const provider = getStorageProvider();
  const result = await provider.download(attachment.storageKey);
  
  if (!result) {
    return NextResponse.json({ error: { code: "FILE_NOT_FOUND" }}, { status: 404 });
  }
  
  return new Response(result.stream, {
    headers: {
      "Content-Type": result.contentType || attachment.mimeType,
      "Content-Length": String(result.contentLength || attachment.fileSize),
      "Content-Disposition": `attachment; filename="${encodeURIComponent(attachment.fileName)}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
```

### 5.7 New DELETE Endpoint

```typescript
// src/app/api/v1/expenses/[id]/attachments/[attId]/route.ts (add DELETE)
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; attId: string }> }) {
  const ctx = await requireTenantContext(req, "uploads_write_org");
  const { id: expenseId, attId } = await params;
  
  const attachment = await prisma.expenseAttachment.findFirst({
    where: { 
      id: attId, 
      expenseId,
      expense: { organizationId: ctx.organization.id },
    },
  });
  
  if (!attachment) return notFound();
  
  // Delete from object storage
  const provider = getStorageProvider();
  await provider.delete(attachment.storageKey);
  
  // Delete database record
  await prisma.expenseAttachment.delete({ where: { id: attId } });
  
  await recordAuditLog({
    action: "attachment.deleted",
    resourceType: "ExpenseAttachment",
    resourceId: attId,
    ...
  });
  
  return NextResponse.json({ success: true });
}
```

---

## 6. Schema Changes

### 6.1 Prisma Schema (No Breaking Changes)

The `ExpenseAttachment.storageKey` field remains a `String` — only the **format** changes from filesystem path to object storage key. No migration needed for the column itself.

**Optional enhancement:** Add `provider` field for multi-provider support:

```prisma
model ExpenseAttachment {
  id          String   @id @default(cuid())
  expenseId   String
  expense     Expense  @relation(fields: [expenseId], references: [id], onDelete: Cascade)
  fileName    String
  mimeType    String
  fileSize    Int
  storageKey  String   // Object storage key: org_{orgId}/expenses/{expenseId}/{attachmentId}.{ext}
  provider    String   @default("r2")  // "r2" | "s3" | "supabase" | "local"
  createdAt   DateTime @default(now())

  @@index([expenseId])
}
```

### 6.2 Migration Strategy for Existing Data

```sql
-- 1. Add provider column (default 'local' for existing)
ALTER TABLE "ExpenseAttachment" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'local';

-- 2. For each existing attachment with local storageKey:
--    a. Read file from /tmp/nyx-uploads/{storageKey}
--    b. Upload to object storage with new key format
--    c. Update storageKey and provider in database
--    (Run as one-time migration script)
```

---

## 7. Implementation Plan

### Phase 1: Core Infrastructure (Week 1)
- [ ] Create `src/lib/storage/types.ts` — StorageProvider interface
- [ ] Create `src/lib/storage/providers/local.ts` — Dev/local implementation
- [ ] Create `src/lib/storage/providers/r2.ts` — Cloudflare R2 implementation
- [ ] Create `src/lib/storage/providers/s3.ts` — AWS S3 implementation
- [ ] Create `src/lib/storage/providers/supabase.ts` — Supabase Storage implementation
- [ ] Create `src/lib/storage/index.ts` — Provider factory with env detection
- [ ] Extract `getUploadRoot()` to shared utility (remove duplication)
- [ ] Unit tests for each provider (mock S3/R2 clients)

### Phase 2: API Integration (Week 1-2)
- [ ] Refactor `POST /api/v1/expenses/[id]/attachments` to use `getStorageProvider()`
- [ ] Refactor `GET /api/v1/expenses/[id]/attachments/[attId]` to use `getStorageProvider()`
- [ ] Add `DELETE /api/v1/expenses/[id]/attachments/[attId]` endpoint
- [ ] Update `storageKey` format to `org_{orgId}/expenses/{expenseId}/{attachmentId}.{ext}`
- [ ] Integration tests for upload/download/delete flow

### Phase 3: Migration & Hardening (Week 2)
- [ ] Write migration script for existing `/tmp` files → object storage
- [ ] Add `provider` column to `ExpenseAttachment` (optional)
- [ ] Add health check endpoint for storage provider
- [ ] Configure bucket policies: private, tenant-prefix isolation
- [ ] Set up lifecycle rules (optional: expire orphaned uploads after 24h)

### Phase 4: Testing & Documentation (Week 2-3)
- [ ] E2E tests: upload → download → delete cycle
- [ ] Multi-tenant isolation tests (org A cannot access org B files)
- [ ] Large file handling (streaming, not buffering)
- [ ] Provider failover tests (R2 → S3 fallback)
- [ ] Documentation: `docs/object-storage-setup.md`

---

## 8. Testing Plan

### 8.1 Unit Tests (Storage Providers)

```typescript
// tests/storage/providers.test.ts
describe("StorageProvider implementations", () => {
  const testCases = [
    { name: "R2", factory: () => new R2StorageProvider(testConfig) },
    { name: "S3", factory: () => new S3StorageProvider(testConfig) },
    { name: "Supabase", factory: () => new SupabaseStorageProvider(testConfig) },
    { name: "Local (dev)", factory: () => new LocalStorageProvider() },
  ];
  
  for (const { name, factory } of testCases) {
    describe(name, () => {
      let provider: StorageProvider;
      
      beforeEach(() => { provider = factory(); });
      afterEach(async () => { await provider.delete(testKey); });
      
      it("uploads and downloads bytes identically", async () => {
        const key = `test/${randomUUID()}.bin`;
        const data = Buffer.from("hello world");
        await provider.upload({ key, contentType: "application/octet-stream", contentLength: data.length, body: data });
        const result = await provider.download(key);
        expect(Buffer.from(await result.stream.arrayBuffer())).toEqual(data);
      });
      
      it("returns null for missing keys", async () => {
        const result = await provider.download("nonexistent/key.txt");
        expect(result).toBeNull();
      });
      
      it("deletes objects", async () => {
        const key = `test/${randomUUID()}.txt`;
        await provider.upload({ key, contentType: "text/plain", contentLength: 5, body: "hello" });
        await provider.delete(key);
        const result = await provider.download(key);
        expect(result).toBeNull();
      });
      
      it("enforces tenant key prefix isolation", async () => {
        // Provider should not allow keys without org_ prefix in production
        // (implementation detail per provider)
      });
    });
  }
});
```

### 8.2 Integration Tests (API Endpoints)

```typescript
// tests/phase9b32-object-storage.test.ts
describe("Phase 9B.3.2 — Persistent Object Storage", () => {
  let orgId: string, expenseId: string, attachmentId: string;
  const testFile = Buffer.from("fake pdf content");
  
  beforeAll(async () => {
    // Setup: create org, expense via test helpers
    const org = await createTestOrg();
    orgId = org.id;
    const expense = await createTestExpense(orgId);
    expenseId = expense.id;
  });
  
  it("uploads receipt to object storage and returns attachment record", async () => {
    const form = new FormData();
    form.append("file", new Blob([testFile], { type: "application/pdf" }), "receipt.pdf");
    
    const res = await fetch(`/api/v1/expenses/${expenseId}/attachments`, {
      method: "POST",
      headers: { authorization: `Bearer ${testToken}` },
      body: form,
    });
    
    expect(res.status).toBe(201);
    const { attachment } = await res.json();
    attachmentId = attachment.id;
    
    // Verify storageKey format
    expect(attachment.storageKey).toMatch(/^org_[^/]+\/expenses\/[^/]+\/att_[a-f0-9]+\.pdf$/);
    expect(attachment.mimeType).toBe("application/pdf");
    expect(attachment.fileSize).toBe(testFile.length);
  });
  
  it("downloads receipt from object storage with correct headers", async () => {
    const res = await fetch(`/api/v1/expenses/${expenseId}/attachments/${attachmentId}`, {
      headers: { authorization: `Bearer ${testToken}` },
    });
    
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toContain("receipt.pdf");
    const data = await res.arrayBuffer();
    expect(Buffer.from(data)).toEqual(testFile);
  });
  
  it("enforces tenant isolation — org B cannot access org A's attachments", async () => {
    const orgB = await createTestOrg({ slug: "tenant-b" });
    const tokenB = await createTestToken(orgB.id);
    
    const res = await fetch(`/api/v1/expenses/${expenseId}/attachments/${attachmentId}`, {
      headers: { authorization: `Bearer ${tokenB}` },
    });
    
    expect(res.status).toBe(404); // Not found (not 403 to avoid enumeration)
  });
  
  it("deletes attachment from object storage and database", async () => {
    const res = await fetch(`/api/v1/expenses/${expenseId}/attachments/${attachmentId}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${testToken}` },
    });
    
    expect(res.status).toBe(200);
    
    // Verify deleted from database
    const getRes = await fetch(`/api/v1/expenses/${expenseId}/attachments/${attachmentId}`, {
      headers: { authorization: `Bearer ${testToken}` },
    });
    expect(getRes.status).toBe(404);
    
    // Verify deleted from object storage (provider-specific check)
  });
  
  it("rejects invalid MIME types", async () => {
    const form = new FormData();
    form.append("file", new Blob(["<?php echo 'hi'; ?>"], { type: "application/x-php" }), "shell.php");
    
    const res = await fetch(`/api/v1/expenses/${expenseId}/attachments`, {
      method: "POST",
      headers: { authorization: `Bearer ${testToken}` },
      body: form,
    });
    
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_FILE_TYPE");
  });
  
  it("rejects files over 2MB", async () => {
    const largeFile = Buffer.alloc(3 * 1024 * 1024, "x");
    const form = new FormData();
    form.append("file", new Blob([largeFile], { type: "application/pdf" }), "large.pdf");
    
    const res = await fetch(`/api/v1/expenses/${expenseId}/attachments`, {
      method: "POST",
      headers: { authorization: `Bearer ${testToken}` },
      body: form,
    });
    
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("FILE_TOO_LARGE");
  });
});
```

### 8.3 Multi-Provider Configuration Tests

```typescript
// tests/storage/provider-selection.test.ts
describe("Provider selection from environment", () => {
  const originalEnv = { ...process.env };
  
  afterEach(() => { process.env = { ...originalEnv }; });
  
  it("selects R2 when endpoint contains r2.cloudflarestorage.com", () => {
    process.env.OBJECT_STORAGE_ENDPOINT = "https://account.r2.cloudflarestorage.com";
    process.env.OBJECT_STORAGE_BUCKET = "nyx-uploads";
    process.env.OBJECT_STORAGE_ACCESS_KEY = "key";
    process.env.OBJECT_STORAGE_SECRET_KEY = "secret";
    
    const provider = getStorageProvider();
    expect(provider.name).toBe("r2");
  });
  
  it("selects S3 when endpoint contains s3.amazonaws.com", () => {
    process.env.OBJECT_STORAGE_ENDPOINT = "https://s3.us-east-1.amazonaws.com";
    // ...
    const provider = getStorageProvider();
    expect(provider.name).toBe("s3");
  });
  
  it("throws in production without configuration", () => {
    process.env.NODE_ENV = "production";
    delete process.env.OBJECT_STORAGE_ENDPOINT;
    expect(() => getStorageProvider()).toThrow("required in production");
  });
  
  it("uses local provider in development without configuration", () => {
    process.env.NODE_ENV = "development";
    delete process.env.OBJECT_STORAGE_ENDPOINT;
    const provider = getStorageProvider();
    expect(provider.name).toBe("local");
  });
});
```

---

## 9. Security Considerations

| Threat | Mitigation |
|--------|------------|
| **Path traversal** | Object keys are server-generated; no user-controlled path components |
| **Tenant data leakage** | Keys prefixed with `org_{orgId}/`; download validates `expense.organizationId` |
| **Unauthorized upload** | Requires `uploads_write_org` permission + rate limiting |
| **Unauthorized download** | Requires `expenses:read` permission + ownership check |
| **Malicious file upload** | MIME type allowlist (PNG, JPEG, WebP, PDF only); 2MB limit |
| **Object enumeration** | Keys use cuid (`att_` prefix) — not sequential; 404 not 403 for missing |
| **Storage credentials exposure** | Never logged; health checks sanitize errors; fail-closed in production |
| **Orphaned objects** | DELETE endpoint cleans both DB + object storage; lifecycle rules as backup |

---

## 10. Cost Estimation (Cloudflare R2 Example)

| Metric | Estimate |
|--------|----------|
| **Storage** | $0.015/GB/month |
| **Class A Operations (upload)** | $4.50/million |
| **Class B Operations (download)** | $0.36/million |
| **Egress** | Free (R2) |

**Typical NYX tenant:** ~100 receipts/month × 500KB = 50MB/month → **<$0.01/month per tenant**

---

## 11. Rollback Plan

If issues arise post-deployment:
1. **Immediate:** Set `OBJECT_STORAGE_ENDPOINT=""` → falls back to local provider (dev only)
2. **Production:** Revert API routes to use `/tmp` (code change + deploy)
3. **Data:** Objects remain in bucket; `storageKey` in DB still valid for re-hydration

---

## 12. Conclusion

The audit confirms **only expense attachments** require persistent object storage. The existing codebase is well-structured for this migration:
- ✅ Tenant context (`organizationId`) available in all endpoints
- ✅ Rate limiting (`uploads_write_org`) already configured
- ✅ Audit logging already integrated
- ✅ Environment placeholders for R2/S3/Supabase exist
- ✅ Frontend uses standard `FormData` — no changes needed
- ✅ Database schema compatible (only key format changes)

**Next Steps:** Proceed with Phase 1 implementation per the plan above. The architecture is provider-agnostic, tenant-isolated, and production-ready.

---

**Report Status:** READ-ONLY AUDIT COMPLETE — Implementation NOT started per instructions.