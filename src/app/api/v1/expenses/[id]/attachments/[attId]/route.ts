import fs from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

function getUploadRoot(): string {
  return process.env.VERCEL
    ? "/tmp/nyx-uploads"
    : path.join(process.cwd(), ".nyx-uploads");
}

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

    const root = getUploadRoot();
    const resolved = path.resolve(root, attachment.storageKey);
    if (!resolved.startsWith(path.resolve(root))) {
      throw new HttpError(403, "INVALID_STORAGE_PATH", "Access denied.");
    }

    const data = await fs.readFile(resolved);
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": attachment.mimeType,
        "Content-Disposition": `inline; filename="${attachment.fileName.replace(/"/g, "")}"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
