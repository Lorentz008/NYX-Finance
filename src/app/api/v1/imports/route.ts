import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { executeCsvImport, previewCsvImport } from "@/lib/integrations/csv/importer";
import { recordAuditLog } from "@/lib/audit";

const importRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(160).default("import.csv"),
  rawCsv: z.string().min(1),
  importDomain: z.enum([
    "TRANSACTIONS",
    "SETTLEMENTS",
    "PAYOUTS",
    "REFUNDS",
    "EXPENSES",
    "BANK_STATEMENTS",
  ]),
  providerConnectionId: z.string().optional().nullable(),
  columnMapping: z.record(z.string(), z.string()).optional(),
  preview: z.boolean().optional().default(false),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const imports = await prisma.importedFile.findMany({
      where: { organizationId: ctx.organization.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return NextResponse.json({ imports });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const rl = await enforceRateLimitPolicy("imports_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = importRequestSchema.parse(await req.json());

    if (parsed.preview) {
      const previewResult = previewCsvImport({
        rawCsv: parsed.rawCsv,
        importDomain: parsed.importDomain,
        columnMapping: parsed.columnMapping,
        currencyFallback: ctx.organization.currency,
      });
      return NextResponse.json({ preview: previewResult });
    }

    const result = await executeCsvImport({
      organizationId: ctx.organization.id,
      providerConnectionId: parsed.providerConnectionId,
      fileName: parsed.fileName,
      rawCsv: parsed.rawCsv,
      importDomain: parsed.importDomain,
      columnMapping: parsed.columnMapping,
      uploadedById: ctx.userId,
      currencyFallback: ctx.organization.currency,
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "csv_import.executed",
      resourceType: "ImportedFile",
      resourceId: result.importedFile.id,
      metadata: {
        domain: result.importedFile.importDomain,
        status: result.importedFile.importStatus,
        successfulRows: result.importedFile.successfulRows,
        duplicateRows: result.importedFile.duplicateRows,
        failedRows: result.importedFile.failedRows,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
