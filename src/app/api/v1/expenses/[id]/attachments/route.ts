import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";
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

    const formData = await req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      throw new HttpError(400, "FILE_REQUIRED", "Receipt file is required.");
    }
    if (!ALLOWED_MIME.has(file.type)) {
      throw new HttpError(
        400,
        "UNSUPPORTED_MIME",
        "Receipt must be PNG, JPEG, WEBP, or PDF."
      );
    }
    if (file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
      throw new HttpError(400, "INVALID_FILE_SIZE", "Receipt must be between 1 byte and 2 MB.");
    }

    const safeExt = getSafeExt(file.type);
    const storageProvider = getStorageProvider();

    // Create attachment record first to get the ID for storage key
    const attachment = await prisma.expenseAttachment.create({
      data: {
        organizationId: ctx.organization.id,
        expenseId: expense.id,
        fileName: file.name.slice(0, 120),
        mimeType: file.type,
        fileSize: file.size,
        storageKey: "", // Will be updated after upload
      },
    });

    const storageKey = generateStorageKey(ctx.organization.id, expense.id, attachment.id, safeExt);
    const bytes = Buffer.from(await file.arrayBuffer());

    await storageProvider.upload({
      key: storageKey,
      contentType: file.type,
      contentLength: bytes.length,
      body: bytes,
    });

    // Update attachment with the actual storage key
    const updatedAttachment = await prisma.expenseAttachment.update({
      where: { id: attachment.id },
      data: { storageKey },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "expense.receipt_attached",
      resourceType: "ExpenseAttachment",
      resourceId: updatedAttachment.id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ attachment: updatedAttachment }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
