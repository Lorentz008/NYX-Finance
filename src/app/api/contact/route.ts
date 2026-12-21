import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { logStructured } from "@/lib/audit";

const contactSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().max(160),
  company: z.string().min(2).max(120),
  monthlyVolume: z.string().max(60).optional(),
  message: z.string().min(10).max(2000),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`contact:${ip}`, 8, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl.resetAt);

    const parsed = contactSchema.parse(await req.json());
    const ticketId = `NYX-INQ-${Date.now().toString(36).toUpperCase()}`;

    logStructured("info", "contact_inquiry_received", {
      ticketId,
      company: parsed.company,
      monthlyVolume: parsed.monthlyVolume,
    });

    return NextResponse.json(
      {
        received: true,
        ticketId,
        message: "Thank you for contacting NYX. Our solutions team will respond shortly.",
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
