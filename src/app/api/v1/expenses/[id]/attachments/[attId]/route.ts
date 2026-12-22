import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";
import { getStorageProvider } from "@/lib/storage";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string; attId: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "expenses:read");
    const { id, attId } = await context.params;

    const attachment = await prisma.expenseAttachment.findFirst({
      where: {
        id: attId,
        expenseId: id,
        organizationId: ctx.organization.id,
      },
    });
    if (!attachment) {
      throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Receipt attachment not found.");
    }

    const storageProvider = getStorageProvider();
    const downloadResult = await storageProvider.download(attachment.storageKey);

    if (!downloadResult) {
      throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Receipt attachment not found in storage.");
    }

    return new NextResponse(downloadResult.stream, {
      status: 200,
      headers: {
        "Content-Type": attachment.mimeType,
        "Content-Disposition": `inline; filename="${attachment.fileName.replace(/"/g, "")}"`,
        "Content-Length": downloadResult.contentLength.toString(),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string; attId: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "expenses:write");
    const { id, attId } = await context.params;

    const attachment = await prisma.expenseAttachment.findFirst({
      where: {
        id: attId,
        expenseId: id,
        organizationId: ctx.organization.id,
      },
    });
    if (!attachment) {
      throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Receipt attachment not found.");
    }

    const storageProvider = getStorageProvider();
    await storageProvider.delete(attachment.storageKey);

    await prisma.expenseAttachment.delete({
      where: { id: attachment.id },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "expense.receipt_detached",
      resourceType: "ExpenseAttachment",
      resourceId: attachment.id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    return handleApiError(err);
  }
}