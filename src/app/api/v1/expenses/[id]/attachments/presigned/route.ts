import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { getStorageProvider, generateStorageKey } from "@/lib/storage";

const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
]);
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;

function getSafeExt(mimeType: string): string {
  switch (mimeType) {
    case "application/pdf":
      return "pdf";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "jpg";
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "expenses:write");
    const rl = await enforceRateLimitPolicy("uploads_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;

    const expense = await prisma.expense.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!expense) {
      throw new HttpError(404, "EXPENSE_NOT_FOUND", "Expense record not found.");
    }

    const body = await req.json();
    const { mimeType, fileSize, fileName } = body;

    if (!mimeType || !ALLOWED_MIME.has(mimeType)) {
      throw new HttpError(
        400,
        "UNSUPPORTED_MIME",
        "Receipt must be PNG, JPEG, WEBP, or PDF."
      );
    }
    if (!fileSize || fileSize <= 0 || fileSize > MAX_RECEIPT_BYTES) {
      throw new HttpError(400, "INVALID_FILE_SIZE", "Receipt must be between 1 byte and 2 MB.");
    }

    const safeExt = getSafeExt(mimeType);
    const storageProvider = getStorageProvider();

    // Verify provider supports presigned URLs before inserting an attachment row
    if (!storageProvider.getPresignedUploadUrl) {
      throw new HttpError(
        501,
        "PRESIGNED_UPLOAD_NOT_SUPPORTED",
        "Current storage provider does not support presigned upload URLs."
      );
    }

    // Create attachment record first to get the ID for storage key
    const attachment = await prisma.expenseAttachment.create({
      data: {
        organizationId: ctx.organization.id,
        expenseId: expense.id,
        fileName: fileName?.slice(0, 120) || `receipt.${safeExt}`,
        mimeType,
        fileSize,
        storageKey: "", // Will be updated after upload
      },
    });

    const storageKey = generateStorageKey(ctx.organization.id, expense.id, attachment.id, safeExt);

    // Generate presigned URL (valid for 1 hour by default)
    const presignedUrl = await storageProvider.getPresignedUploadUrl({
      key: storageKey,
      contentType: mimeType,
      maxSizeBytes: MAX_RECEIPT_BYTES,
      expiresInSeconds: 3600,
    });

    // Update attachment with the actual storage key
    await prisma.expenseAttachment.update({
      where: { id: attachment.id },
      data: { storageKey },
    });

    return NextResponse.json({
      presignedUrl,
      storageKey,
      attachmentId: attachment.id,
      expiresIn: 3600,
    });
  } catch (err) {
    return handleApiError(err);
  }
}