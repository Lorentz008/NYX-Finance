import { NextRequest, NextResponse } from "next/server";
import type { ExpenseCategory, Prisma } from "@prisma/client";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const createExpenseSchema = z.object({
  vendor: z.string().trim().min(2).max(120),
  category: z.enum([
    "SALARIES",
    "MARKETING",
    "SOFTWARE",
    "RENT",
    "UTILITIES",
    "TRAVEL",
    "EQUIPMENT",
    "OPERATIONS",
    "OTHER",
  ]),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  taxMinor: z.number().int().nonnegative().max(1_000_000_000).optional().default(0),
  currency: currencyCodeSchema.optional(),
  expenseDate: z.string().optional(),
  paymentMethod: z.string().trim().max(60).optional(),
  description: z.string().trim().max(400).optional(),
  isRecurring: z.boolean().optional().default(false),
  recurringInterval: z.enum(["MONTHLY", "QUARTERLY", "ANNUAL"]).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "expenses:read");
    const url = new URL(req.url);
    const category = url.searchParams.get("category") || "ALL";
    const search = url.searchParams.get("search")?.trim() || "";
    const month = url.searchParams.get("month") || ""; // YYYY-MM

    const where: Prisma.ExpenseWhereInput = {
      organizationId: ctx.organization.id,
      ...(category !== "ALL" ? { category: category as ExpenseCategory } : {}),
      ...(search
        ? {
            OR: [
              { vendor: { contains: search, mode: "insensitive" } },
              { description: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    if (/^\d{4}-\d{2}$/.test(month)) {
      const start = new Date(`${month}-01T00:00:00.000Z`);
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      where.expenseDate = { gte: start, lt: end };
    }

    const expenses = await prisma.expense.findMany({
      where,
      include: {
        attachments: {
          select: { id: true, fileName: true, mimeType: true, fileSize: true, createdAt: true },
        },
      },
      orderBy: { expenseDate: "desc" },
      take: 250,
    });

    // Server-side breakdown grouped by currency & category (never mixing currencies)
    const totalsByCurrency: Record<string, number> = {};
    const byCategory: Record<string, Record<string, number>> = {};

    for (const exp of expenses) {
      totalsByCurrency[exp.currency] =
        (totalsByCurrency[exp.currency] ?? 0) + exp.amountMinor;
      if (!byCategory[exp.category]) byCategory[exp.category] = {};
      byCategory[exp.category]![exp.currency] =
        (byCategory[exp.category]![exp.currency] ?? 0) + exp.amountMinor;
    }

    return NextResponse.json({
      expenses,
      summary: {
        count: expenses.length,
        totalsByCurrency,
        byCategory,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "expenses:write");
    const parsed = createExpenseSchema.parse(await req.json());
    const currency = parsed.currency || ctx.organization.currency;
    const expenseDate = parsed.expenseDate ? new Date(parsed.expenseDate) : new Date();

    let nextOccurrenceAt: Date | null = null;
    if (parsed.isRecurring && parsed.recurringInterval) {
      nextOccurrenceAt = new Date(expenseDate);
      if (parsed.recurringInterval === "MONTHLY") {
        nextOccurrenceAt.setUTCMonth(nextOccurrenceAt.getUTCMonth() + 1);
      } else if (parsed.recurringInterval === "QUARTERLY") {
        nextOccurrenceAt.setUTCMonth(nextOccurrenceAt.getUTCMonth() + 3);
      } else {
        nextOccurrenceAt.setUTCFullYear(nextOccurrenceAt.getUTCFullYear() + 1);
      }
    }

    const expense = await prisma.expense.create({
      data: {
        organizationId: ctx.organization.id,
        vendor: parsed.vendor,
        category: parsed.category,
        amountMinor: parsed.amountMinor,
        taxMinor: parsed.taxMinor,
        currency,
        expenseDate,
        paymentMethod: parsed.paymentMethod || "Manual Entry",
        description: parsed.description || null,
        sourceType: "MANUAL",
        isRecurring: parsed.isRecurring,
        recurringInterval: parsed.isRecurring ? parsed.recurringInterval ?? "MONTHLY" : null,
        nextOccurrenceAt,
        createdById: ctx.userId,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "expense.created",
      resourceType: "Expense",
      resourceId: expense.id,
      metadata: {
        vendor: expense.vendor,
        category: expense.category,
        amountMinor: expense.amountMinor,
        currency: expense.currency,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ expense }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
