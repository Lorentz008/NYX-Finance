import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { logStructured } from "@/lib/audit";
import { sendOperationalAlert } from "@/lib/monitoring/alerts";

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
    const rl = await enforceRateLimitPolicy("public_contact_ip", ip);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = contactSchema.parse(await req.json());
    const ticketId = `NYX-INQ-${Date.now().toString(36).toUpperCase()}`;

    logStructured("info", "contact_inquiry_received", {
      ticketId,
      company: parsed.company,
      monthlyVolume: parsed.monthlyVolume,
    });

    void sendOperationalAlert({
      event: "public.contact_inquiry",
      severity: "info",
      title: `New Contact Inquiry (${ticketId})`,
      message: `${parsed.name} from ${parsed.company} (${parsed.monthlyVolume || "Volume N/A"})`,
      metadata: {
        ticketId,
        email: parsed.email,
        company: parsed.company,
      },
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
