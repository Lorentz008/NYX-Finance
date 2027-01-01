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

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function requestHost(req: NextRequest): string {
  return normalizeHost(req.headers.get("x-forwarded-host") || req.headers.get("host"));
}

// Defense-in-depth for cookie-authenticated mutations: browsers send Origin on cross-site POSTs.
// Bearer/API-key clients (mobile, server-to-server) don't rely on cookies and may omit Origin.
function hasValidMutationOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // SameSite=Lax cookie already blocks cross-site sends; native clients omit Origin
  try {
    return normalizeHost(new URL(origin).host) === requestHost(req);
  } catch {
    return false;
  }
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith("/api/") &&
    MUTATING_METHODS.has(req.method) &&
    !hasValidMutationOrigin(req)
  ) {
    return NextResponse.json(
      { error: "CROSS_ORIGIN_MUTATION_REJECTED" },
      { status: 403 }
    );
  }

  const host = requestHost(req);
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
