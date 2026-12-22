import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";

const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
]);
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;

function getUploadRoot(): string {
  return process.env.VERCEL
    ? "/tmp/nyx-uploads"
    : path.join(process.cwd(), ".nyx-uploads");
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

    const safeExt =
      file.type === "application/pdf"
        ? "pdf"
        : file.type === "image/png"
          ? "png"
          : file.type === "image/webp"
            ? "webp"
            : "jpg";
    const key = `${ctx.organization.id}/${expense.id}_${crypto.randomBytes(8).toString("hex")}.${safeExt}`;
    const fullPath = path.join(getUploadRoot(), key);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const bytes = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(fullPath, bytes);

    const attachment = await prisma.expenseAttachment.create({
      data: {
        organizationId: ctx.organization.id,
        expenseId: expense.id,
        fileName: file.name.slice(0, 120),
        mimeType: file.type,
        fileSize: file.size,
        storageKey: key,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "expense.receipt_attached",
      resourceType: "ExpenseAttachment",
      resourceId: attachment.id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ attachment }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
