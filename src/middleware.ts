import { NextRequest, NextResponse } from "next/server";

function normalizeHost(raw: string | null): string {
  if (!raw) return "";
  return raw.split(",")[0]?.trim().toLowerCase().replace(/:\d+$/, "") || "";
}

function isDefaultPlatformHost(host: string): boolean {
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host.endsWith(".vercel.app")
  ) {
    return true;
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (appUrl) {
    try {
      const configuredHost = new URL(appUrl).host.toLowerCase().replace(/:\d+$/, "");
      if (host === configuredHost) return true;
    } catch {
      // ignore invalid URL
    }
  }
  return false;
}

export function middleware(req: NextRequest) {
  const host = normalizeHost(req.headers.get("x-forwarded-host") || req.headers.get("host"));
  if (isDefaultPlatformHost(host)) {
    return NextResponse.next();
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nyx-custom-domain", host);

  // When a tenant custom domain hits root '/', direct students/customers straight to the branded portal
  if (req.nextUrl.pathname === "/") {
    const portalUrl = req.nextUrl.clone();
    portalUrl.pathname = "/portal";
    return NextResponse.rewrite(portalUrl, {
      request: { headers: requestHeaders },
    });
  }

  return NextResponse.next({
    request: { headers: requestHeaders },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
