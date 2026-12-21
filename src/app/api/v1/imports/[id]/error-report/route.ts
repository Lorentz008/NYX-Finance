import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { toCsv } from "@/lib/csv";

interface StoredRowError {
  rowNumber: number;
  reason: string;
  rawRow: Record<string, string>;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const { id } = await context.params;

    const file = await prisma.importedFile.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!file) {
      throw new HttpError(404, "IMPORT_NOT_FOUND", "Import batch not found.");
    }

    const errors = (Array.isArray(file.errorReport) ? file.errorReport : []) as unknown as StoredRowError[];
    const csv = toCsv(
      ["Row Number", "Error Reason", "Raw Row Data"],
      errors.map((e) => [e.rowNumber, e.reason, JSON.stringify(e.rawRow)])
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="nyx-import-errors-${file.id}.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
