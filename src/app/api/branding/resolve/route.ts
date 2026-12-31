import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-utils";
import { resolveBrandingForHostOrSlug } from "@/lib/branding/domain-resolver";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const slug = url.searchParams.get("org");
    const resolved = await resolveBrandingForHostOrSlug({
      slug,
      customDomainHeader: req.headers.get("x-nyx-custom-domain"),
      hostHeader: req.headers.get("x-forwarded-host") || req.headers.get("host"),
    });

    if (!resolved) {
      return NextResponse.json({ resolved: null });
    }

    return NextResponse.json({
      resolved: {
        name: resolved.name,
        slug: resolved.slug,
        supportEmail: resolved.supportEmail,
        branding: {
          enabled: resolved.branding.enabled,
          brandDisplayName: resolved.branding.brandDisplayName || resolved.name,
          primaryColorHex: resolved.branding.primaryColorHex,
          logoUrl: resolved.branding.logoUrl,
          receiptFooterNote: resolved.branding.receiptFooterNote,
        },
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
