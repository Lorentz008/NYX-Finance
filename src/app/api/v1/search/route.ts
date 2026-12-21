import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const url = new URL(req.url);
    const q = url.searchParams.get("q")?.trim() || "";
    const orgId = ctx.organization.id;

    if (!q || q.length < 2) {
      return NextResponse.json({
        payments: [],
        customers: [],
        paymentLinks: [],
        orders: [],
      });
    }

    const [payments, customers, paymentLinks, orders] = await Promise.all([
      prisma.payment.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { id: { contains: q, mode: "insensitive" } },
            { providerPaymentId: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
            { customer: { email: { contains: q, mode: "insensitive" } } },
          ],
        },
        select: {
          id: true,
          amountMinor: true,
          currency: true,
          status: true,
          method: true,
          customer: { select: { name: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.customer.findMany({
        where: {
          organizationId: orgId,
          deletedAt: null,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
            { phone: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, name: true, email: true, segment: true },
        take: 5,
      }),
      prisma.paymentLink.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { title: { contains: q, mode: "insensitive" } },
            { shortCode: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, title: true, shortCode: true, amountMinor: true, currency: true, status: true },
        take: 4,
      }),
      prisma.order.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { receipt: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, receipt: true, amountMinor: true, currency: true, status: true },
        take: 4,
      }),
    ]);

    return NextResponse.json({ payments, customers, paymentLinks, orders });
  } catch (err) {
    return handleApiError(err);
  }
}
