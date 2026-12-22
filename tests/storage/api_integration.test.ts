import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { POST as uploadPost } from "@/app/api/v1/expenses/[id]/attachments/route";
import { GET as downloadGet, DELETE as deleteAttachment } from "@/app/api/v1/expenses/[id]/attachments/[attId]/route";
import { POST as presignedPost } from "@/app/api/v1/expenses/[id]/attachments/presigned/route";
import { resetStorageProvider, setStorageProviderForTests } from "@/lib/storage";
import { LocalStorageProvider } from "@/lib/storage/providers/local";
import fs from "fs/promises";
import path from "path";
import os from "os";

// Mock dependencies
vi.mock("@/lib/rbac", () => ({
  requireTenantContext: vi.fn(),
  HttpError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));

vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimitPolicy: vi.fn(() => Promise.resolve({ allowed: true })),
  rateLimitExceededResponse: vi.fn(),
}));

vi.mock("@/lib/audit", () => ({
  recordAuditLog: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/lib/api-utils", () => ({
  getClientIp: vi.fn(() => "127.0.0.1"),
  handleApiError: vi.fn((err) => {
    return new Response(JSON.stringify({ error: err.message, code: err.code }), {
      status: err.status || 500,
    });
  }),
}));

describe("Attachments API Integration", () => {
  let tmpDir: string;
  let provider: LocalStorageProvider;
  let orgId: string;
  let userId: string;
  let expenseId: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "nyx-api-test-"));
    provider = new LocalStorageProvider(tmpDir);
    setStorageProviderForTests(provider);

    // Setup DB state
    const org = await prisma.organization.create({
      data: { name: "Test Org", slug: `test-org-${Math.random()}` },
    });
    orgId = org.id;

    const user = await prisma.user.create({
      data: { email: `test-${Math.random()}@example.com`, name: "Test User" },
    });
    userId = user.id;

    const expense = await prisma.expense.create({
      data: {
        organizationId: orgId,
        vendor: "Test Vendor",
        currency: "USD",
        expenseDate: new Date(),
        category: "TRAVEL",
        description: "Test Expense",
        amountMinor: 10000,
        taxMinor: 0,
        paymentMethod: "CARD",
        sourceType: "MANUAL",
      },
    });
    expenseId = expense.id;

    // Mock RBAC
    const { requireTenantContext } = await import("@/lib/rbac");
    (requireTenantContext as any).mockResolvedValue({
      organization: org,
      userId: user.id,
      userEmail: user.email,
    });
  });

  afterEach(async () => {
    resetStorageProvider();
    await fs.rm(tmpDir, { recursive: true, force: true });
    // Cleanup DB (optional, but good for isolation)
    await prisma.expenseAttachment.deleteMany({ where: { organizationId: orgId } });
    await prisma.expense.deleteMany({ where: { organizationId: orgId } });
    await prisma.organization.delete({ where: { id: orgId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("should handle full upload/download/delete lifecycle", async () => {
    // 1. Upload
    const fileName = "receipt.pdf";
    const fileContent = "PDF CONTENT";
    const formData = new FormData();
    formData.append("file", new Blob([fileContent], { type: "application/pdf" }), fileName);

    const uploadReq = new NextRequest("http://localhost/api/v1/expenses/" + expenseId + "/attachments", {
      method: "POST",
      body: formData,
    });

    const uploadRes = await uploadPost(uploadReq, { params: Promise.resolve({ id: expenseId }) });
    expect(uploadRes.status).toBe(201);
    const { attachment } = await uploadRes.json();
    expect(attachment.fileName).toBe(fileName);
    expect(attachment.storageKey).toContain(`org_${orgId}/expenses/${expenseId}/`);

    // 2. Download
    const downloadReq = new NextRequest("http://localhost/api/v1/expenses/" + expenseId + "/attachments/" + attachment.id);
    const downloadRes = await downloadGet(downloadReq, { params: Promise.resolve({ id: expenseId, attId: attachment.id }) });
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("Content-Type")).toBe("application/pdf");

    const downloadedContent = await downloadRes.text();
    expect(downloadedContent).toBe(fileContent);

    // 3. Delete
    const deleteReq = new NextRequest("http://localhost/api/v1/expenses/" + expenseId + "/attachments/" + attachment.id, {
      method: "DELETE",
    });
    const deleteRes = await deleteAttachment(deleteReq, { params: Promise.resolve({ id: expenseId, attId: attachment.id }) });
    expect(deleteRes.status).toBe(200);

    // 4. Verify gone from DB and Storage
    const dbCheck = await prisma.expenseAttachment.findUnique({ where: { id: attachment.id } });
    expect(dbCheck).toBeNull();

    const storageCheck = await provider.download(attachment.storageKey);
    expect(storageCheck).toBeNull();
  });

  it("should generate presigned upload URL", async () => {
    const presignedReq = new NextRequest("http://localhost/api/v1/expenses/" + expenseId + "/attachments/presigned", {
      method: "POST",
      body: JSON.stringify({
        mimeType: "application/pdf",
        fileSize: 1024,
        fileName: "receipt.pdf",
      }),
      headers: { "Content-Type": "application/json" },
    });

    const presignedRes = await presignedPost(presignedReq, { params: Promise.resolve({ id: expenseId }) });
    expect(presignedRes.status).toBe(200);
    const { presignedUrl, storageKey, attachmentId, expiresIn } = await presignedRes.json();
    expect(presignedUrl).toBeTruthy();
    expect(storageKey).toContain(`org_${orgId}/expenses/${expenseId}/`);
    expect(attachmentId).toBeTruthy();
    expect(expiresIn).toBe(3600);

    // Verify attachment was created in DB
    const attachment = await prisma.expenseAttachment.findUnique({ where: { id: attachmentId } });
    expect(attachment).toBeTruthy();
    expect(attachment!.storageKey).toBe(storageKey);
    expect(attachment!.mimeType).toBe("application/pdf");
    expect(attachment!.fileSize).toBe(1024);
  });

  it("should reject unsupported mime type for presigned URL", async () => {
    const presignedReq = new NextRequest("http://localhost/api/v1/expenses/" + expenseId + "/attachments/presigned", {
      method: "POST",
      body: JSON.stringify({
        mimeType: "image/gif",
        fileSize: 1024,
      }),
      headers: { "Content-Type": "application/json" },
    });

    const presignedRes = await presignedPost(presignedReq, { params: Promise.resolve({ id: expenseId }) });
    expect(presignedRes.status).toBe(400);
    const error = await presignedRes.json();
    expect(error.code).toBe("UNSUPPORTED_MIME");
  });

  it("should reject invalid file size for presigned URL", async () => {
    const presignedReq = new NextRequest("http://localhost/api/v1/expenses/" + expenseId + "/attachments/presigned", {
      method: "POST",
      body: JSON.stringify({
        mimeType: "application/pdf",
        fileSize: 0,
      }),
      headers: { "Content-Type": "application/json" },
    });

    const presignedRes = await presignedPost(presignedReq, { params: Promise.resolve({ id: expenseId }) });
    expect(presignedRes.status).toBe(400);
    const error = await presignedRes.json();
    expect(error.code).toBe("INVALID_FILE_SIZE");
  });

  it("should reject oversized file for presigned URL", async () => {
    const presignedReq = new NextRequest("http://localhost/api/v1/expenses/" + expenseId + "/attachments/presigned", {
      method: "POST",
      body: JSON.stringify({
        mimeType: "application/pdf",
        fileSize: 3 * 1024 * 1024, // 3MB > 2MB limit
      }),
      headers: { "Content-Type": "application/json" },
    });

    const presignedRes = await presignedPost(presignedReq, { params: Promise.resolve({ id: expenseId }) });
    expect(presignedRes.status).toBe(400);
    const error = await presignedRes.json();
    expect(error.code).toBe("INVALID_FILE_SIZE");
  });
});