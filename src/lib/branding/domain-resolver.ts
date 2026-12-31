import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  extractWhitelabelConfigFromAddress,
  type WhitelabelConfig,
} from "@/lib/branding/whitelabel";

export function normalizeDomainHost(rawHost: string | null | undefined): string | null {
  if (!rawHost) return null;
  const first = rawHost.split(",")[0]?.trim().toLowerCase() || "";
  const withoutPort = first.replace(/:\d+$/, "");
  if (!withoutPort || withoutPort.length < 4 || withoutPort.length > 253) return null;
  return withoutPort;
}

export function isPlatformHost(host: string): boolean {
  const normalized = normalizeDomainHost(host);
  if (!normalized) return true;
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "127.0.0.1" ||
    normalized.endsWith(".vercel.app")
  ) {
    return true;
  }

  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configuredUrl) {
    try {
      const configuredHost = normalizeDomainHost(new URL(configuredUrl).host);
      if (configuredHost && normalized === configuredHost) {
        return true;
      }
    } catch {
      // Ignore malformed NEXT_PUBLIC_APP_URL
    }
  }
  return false;
}

export async function findOrganizationByCustomDomain(rawHost: string | null | undefined): Promise<{
  id: string;
  name: string;
  slug: string;
  supportEmail: string | null;
  branding: WhitelabelConfig;
} | null> {
  const host = normalizeDomainHost(rawHost);
  if (!host || isPlatformHost(host)) return null;

  const org = await prisma.organization.findFirst({
    where: {
      deletedAt: null,
      address: {
        path: ["whitelabelConfig", "customDomain"],
        equals: host,
      } as Prisma.JsonFilter,
    },
    select: {
      id: true,
      name: true,
      slug: true,
      supportEmail: true,
      address: true,
    },
  });

  if (!org) return null;
  const branding = extractWhitelabelConfigFromAddress(org.address);
  if (branding.enabled && branding.customDomain === host) {
    return {
      id: org.id,
      name: branding.brandDisplayName || org.name,
      slug: org.slug,
      supportEmail: org.supportEmail,
      branding,
    };
  }
  return null;
}

export async function resolveBrandingForHostOrSlug(params: {
  slug?: string | null;
  hostHeader?: string | null;
  customDomainHeader?: string | null;
}): Promise<{
  id: string;
  name: string;
  slug: string;
  supportEmail: string | null;
  branding: WhitelabelConfig;
} | null> {
  if (params.slug?.trim()) {
    const org = await prisma.organization.findFirst({
      where: { slug: params.slug.trim().toLowerCase(), deletedAt: null },
      select: { id: true, name: true, slug: true, supportEmail: true, address: true },
    });
    if (!org) return null;
    const branding = extractWhitelabelConfigFromAddress(org.address);
    return {
      id: org.id,
      name: branding.enabled && branding.brandDisplayName ? branding.brandDisplayName : org.name,
      slug: org.slug,
      supportEmail: org.supportEmail,
      branding,
    };
  }

  return findOrganizationByCustomDomain(params.customDomainHeader || params.hostHeader);
}
