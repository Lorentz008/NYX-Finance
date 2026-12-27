import dns from "node:dns";
import https from "node:https";
import net from "node:net";

export interface DnsAddressRecord {
  address: string;
  family: 4 | 6;
}

export type WebhookDnsResolver = (hostname: string) => Promise<DnsAddressRecord[]>;

export type WebhookHttpsSender = (params: {
  url: URL;
  pinnedAddresses: DnsAddressRecord[];
  headers: Record<string, string>;
  bodyJson: string;
  timeoutMs: number;
}) => Promise<{ statusCode: number; responseBody: string }>;

export class WebhookSsrfError extends Error {
  readonly code = "UNSAFE_WEBHOOK_URL";
  constructor(message: string) {
    super(message);
    this.name = "WebhookSsrfError";
  }
}

const PROHIBITED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
]);

const SANDBOX_SIMULATED_HOSTS = new Set(["demo-receiver.nyxpay.dev", "example.com"]);

export function isSandboxSimulatedWebhookHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  return SANDBOX_SIMULATED_HOSTS.has(host) || host.endsWith(".example.com");
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = ((value << 8) | num) >>> 0;
  }
  return value;
}

function isProhibitedIpv4Uint32(n: number): boolean {
  const b0 = (n >>> 24) & 0xff;
  const b1 = (n >>> 16) & 0xff;
  const b2 = (n >>> 8) & 0xff;

  if (b0 === 0) return true; // 0.0.0.0/8 ("this network")
  if (b0 === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (b0 === 127) return true; // 127.0.0.0/8 (loopback)
  if (b0 === 169 && b1 === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (b0 === 192 && b1 === 0 && b2 === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (b0 === 192 && b1 === 0 && b2 === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (b0 === 192 && b1 === 88 && b2 === 99) return true; // 192.88.99.0/24 (deprecated 6to4 relay anycast)
  if (b0 === 192 && b1 === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (b0 === 198 && (b1 === 18 || b1 === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (b0 === 198 && b1 === 51 && b2 === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (b0 === 203 && b1 === 0 && b2 === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (b0 >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast

  return false;
}

function expandIpv6ToBytes(rawIp: string): Uint8Array | null {
  const withoutZone = rawIp.split("%")[0] ?? rawIp;
  let working = withoutZone.toLowerCase();

  // Handle dotted-quad tail (e.g., ::ffff:127.0.0.1)
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const v4Part = working.slice(lastColon + 1);
    const v4Num = ipv4ToUint32(v4Part);
    if (v4Num === null) return null;
    const hi = ((v4Num >>> 16) & 0xffff).toString(16);
    const lo = (v4Num & 0xffff).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (seg: string): number[] | null => {
    if (!seg) return [];
    const items = seg.split(":");
    const nums: number[] = [];
    for (const item of items) {
      if (!/^[0-9a-f]{1,4}$/.test(item)) return null;
      nums.push(Number.parseInt(item, 16));
    }
    return nums;
  };

  let groups: number[] = [];
  if (halves.length === 2) {
    const left = parseGroups(halves[0] ?? "");
    const right = parseGroups(halves[1] ?? "");
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    const full = parseGroups(working);
    if (!full || full.length !== 8) return null;
    groups = full;
  }

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const g = groups[i]!;
    bytes[i * 2] = (g >>> 8) & 0xff;
    bytes[i * 2 + 1] = g & 0xff;
  }
  return bytes;
}

function isProhibitedIpv6Bytes(bytes: Uint8Array): boolean {
  const isAllZeroPrefix = (len: number) => {
    for (let i = 0; i < len; i++) {
      if (bytes[i] !== 0) return false;
    }
    return true;
  };

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (isAllZeroPrefix(15) && (bytes[15] === 0 || bytes[15] === 1)) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (isAllZeroPrefix(10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    const embeddedV4 =
      ((bytes[12]! << 24) | (bytes[13]! << 16) | (bytes[14]! << 8) | bytes[15]!) >>> 0;
    return isProhibitedIpv4Uint32(embeddedV4);
  }

  // ::/96 (deprecated IPv4-compatible)
  if (isAllZeroPrefix(12)) {
    const embeddedV4 =
      ((bytes[12]! << 24) | (bytes[13]! << 16) | (bytes[14]! << 8) | bytes[15]!) >>> 0;
    return isProhibitedIpv4Uint32(embeddedV4);
  }

  // 64:ff9b::/96 (RFC 6052 well-known NAT64): extract embedded IPv4 (bytes 12..15)
  // and check against full prohibited IPv4 rules; permit only public embedded IPv4.
  // 64:ff9b:1::/48 (RFC 8215 local-use NAT64) is unconditionally prohibited.
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
    const isWellKnownNat64 =
      bytes[4] === 0 &&
      bytes[5] === 0 &&
      bytes[6] === 0 &&
      bytes[7] === 0 &&
      bytes[8] === 0 &&
      bytes[9] === 0 &&
      bytes[10] === 0 &&
      bytes[11] === 0;
    if (isWellKnownNat64) {
      const embeddedV4 =
        ((bytes[12]! << 24) | (bytes[13]! << 16) | (bytes[14]! << 8) | bytes[15]!) >>> 0;
      return isProhibitedIpv4Uint32(embeddedV4);
    }
    if (bytes[4] === 0 && bytes[5] === 1) {
      return true;
    }
  }

  // 100::/64 (discard prefix)
  if (
    bytes[0] === 0x01 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0 &&
    bytes[3] === 0 &&
    bytes[4] === 0 &&
    bytes[5] === 0 &&
    bytes[6] === 0 &&
    bytes[7] === 0
  ) {
    return true;
  }

  // 2001::/32 (Teredo tunneling, RFC 4380)
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) {
    return true;
  }

  // 2001:2::/48 (Benchmarking, RFC 5180)
  if (
    bytes[0] === 0x20 &&
    bytes[1] === 0x01 &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x02 &&
    bytes[4] === 0x00 &&
    bytes[5] === 0x00
  ) {
    return true;
  }

  // 2001:10::/28 (ORCHID) and 2001:20::/28 (ORCHIDv2)
  if (
    bytes[0] === 0x20 &&
    bytes[1] === 0x01 &&
    bytes[2] === 0x00 &&
    ((bytes[3]! & 0xf0) === 0x10 || (bytes[3]! & 0xf0) === 0x20)
  ) {
    return true;
  }

  // 2002::/16 (6to4 tunneling, RFC 3056)
  if (bytes[0] === 0x20 && bytes[1] === 0x02) {
    return true;
  }

  // fc00::/7 (Unique Local Addresses: fc00:: - fdff:...)
  if ((bytes[0]! & 0xfe) === 0xfc) return true;

  // fe80::/10 (Link-local) and fec0::/10 (Site-local)
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true;
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0xc0) return true;

  // ff00::/8 (Multicast)
  if (bytes[0] === 0xff) return true;

  // 2001:db8::/32 (Documentation)
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) {
    return true;
  }

  return false;
}

export function isProhibitedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, "");
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const num = ipv4ToUint32(cleaned);
    return num === null ? true : isProhibitedIpv4Uint32(num);
  }
  if (ipVersion === 6) {
    const bytes = expandIpv6ToBytes(cleaned);
    return bytes === null ? true : isProhibitedIpv6Bytes(bytes);
  }
  // Check IPv6 zone suffixes or unbracketed literals safely
  if (cleaned.includes("%")) {
    const bytes = expandIpv6ToBytes(cleaned);
    return bytes === null ? true : isProhibitedIpv6Bytes(bytes);
  }
  return true;
}

export function sanitizeWebhookUrlForLog(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "[invalid-url]";
  }
}

/**
 * Documented port policy: only standard HTTPS port (default empty or explicit 443) is permitted.
 */
export function validateWebhookUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new WebhookSsrfError("Webhook URL is malformed.");
  }

  if (parsed.protocol !== "https:") {
    throw new WebhookSsrfError("Only HTTPS webhook endpoints are permitted.");
  }

  if (parsed.username || parsed.password) {
    throw new WebhookSsrfError("Credentials in webhook URLs are not permitted.");
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    throw new WebhookSsrfError("Only standard HTTPS port 443 is permitted for webhook URLs.");
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const normalizedHost = rawHost.replace(/\.+$/, "");
  if (!normalizedHost) {
    throw new WebhookSsrfError("Webhook URL must include a valid hostname.");
  }

  if (
    PROHIBITED_HOSTNAMES.has(normalizedHost) ||
    normalizedHost.endsWith(".localhost") ||
    normalizedHost.endsWith(".local") ||
    normalizedHost.endsWith(".internal") ||
    normalizedHost.endsWith(".localdomain")
  ) {
    throw new WebhookSsrfError("Localhost and internal network hostnames are prohibited.");
  }

  if (net.isIP(normalizedHost) !== 0 && isProhibitedIpAddress(normalizedHost)) {
    throw new WebhookSsrfError("Private, loopback, or reserved IP addresses are prohibited.");
  }

  return parsed;
}

async function defaultDnsResolver(hostname: string): Promise<DnsAddressRecord[]> {
  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({
    address: r.address,
    family: r.family === 6 ? 6 : 4,
  }));
}

export async function resolveAndValidateWebhookHost(
  url: URL,
  dnsResolver: WebhookDnsResolver = defaultDnsResolver
): Promise<DnsAddressRecord[]> {
  const hostLiteral = url.hostname.replace(/^\[|\]$/g, "");
  const ipVer = net.isIP(hostLiteral);
  if (ipVer === 4 || ipVer === 6) {
    if (isProhibitedIpAddress(hostLiteral)) {
      throw new WebhookSsrfError("Webhook IP address is prohibited.");
    }
    return [{ address: hostLiteral, family: ipVer }];
  }

  let addresses: DnsAddressRecord[];
  try {
    addresses = await dnsResolver(hostLiteral);
  } catch {
    throw new WebhookSsrfError("Webhook hostname could not be resolved via DNS.");
  }

  if (!addresses || addresses.length === 0) {
    throw new WebhookSsrfError("Webhook hostname returned no DNS records.");
  }

  // Reject if ANY DNS answer resolves to a prohibited/private address
  for (const record of addresses) {
    if (isProhibitedIpAddress(record.address)) {
      throw new WebhookSsrfError(
        "Webhook hostname resolved to a private, loopback, or prohibited IP address."
      );
    }
  }

  return addresses;
}

export async function validateOutboundWebhookUrl(
  rawUrl: string,
  options?: { dnsResolver?: WebhookDnsResolver; allowSandboxHostWithoutDns?: boolean }
): Promise<{ url: URL; addresses: DnsAddressRecord[] }> {
  const url = validateWebhookUrlSyntax(rawUrl);
  const normalizedHost = url.hostname.toLowerCase().replace(/\.+$/, "");

  if (options?.allowSandboxHostWithoutDns && isSandboxSimulatedWebhookHost(normalizedHost)) {
    return { url, addresses: [] };
  }

  const addresses = await resolveAndValidateWebhookHost(url, options?.dnsResolver);
  return { url, addresses };
}

export async function defaultPinnedHttpsSender(params: {
  url: URL;
  pinnedAddresses: DnsAddressRecord[];
  headers: Record<string, string>;
  bodyJson: string;
  timeoutMs: number;
  requestFn?: typeof https.request;
}): Promise<{ statusCode: number; responseBody: string }> {
  if (
    params.pinnedAddresses.length === 0 ||
    params.pinnedAddresses.some((addr) => isProhibitedIpAddress(addr.address))
  ) {
    throw new WebhookSsrfError("No valid public IP available for webhook connection.");
  }

  const hostWithoutBrackets = params.url.hostname.replace(/^\[|\]$/g, "");
  const isIpLiteral = net.isIP(hostWithoutBrackets) !== 0;
  const makeRequest = params.requestFn ?? https.request;

  return new Promise((resolve, reject) => {
    const req = makeRequest(
      params.url,
      {
        method: "POST",
        headers: {
          ...params.headers,
          "Content-Length": Buffer.byteLength(params.bodyJson, "utf8"),
        },
        timeout: params.timeoutMs,
        ...(isIpLiteral ? {} : { servername: params.url.hostname }),
        // Pin socket connection strictly to the validated IP list; prevent second OS DNS lookup
        lookup: (_hostname, options, callback) => {
          const hasProhibited =
            params.pinnedAddresses.length === 0 ||
            params.pinnedAddresses.some((addr) => isProhibitedIpAddress(addr.address));
          if (hasProhibited) {
            callback(new WebhookSsrfError("Prohibited IP blocked at socket connect."), "", 4);
            return;
          }

          if ((options as { all?: boolean } | undefined)?.all) {
            callback(null, params.pinnedAddresses.map((addr) => ({ ...addr })) as never);
            return;
          }

          const chosen = params.pinnedAddresses[0]!;
          callback(null, chosen.address, chosen.family);
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 502;
        if (statusCode >= 300 && statusCode < 400) {
          res.resume();
          resolve({
            statusCode,
            responseBody: "Blocked HTTP redirect response on webhook delivery.",
          });
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on("data", (chunk: Buffer) => {
          if (totalBytes < 4096) {
            chunks.push(chunk);
            totalBytes += chunk.length;
          }
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8").slice(0, 500);
          resolve({
            statusCode,
            responseBody: text || `HTTP ${statusCode}`,
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Webhook delivery timeout"));
    });
    req.on("error", (err) => {
      reject(err);
    });

    req.write(params.bodyJson);
    req.end();
  });
}

export async function deliverWebhookSafely(params: {
  url: string;
  bodyJson: string;
  signature: string;
  eventType: string;
  timeoutMs?: number;
  dnsResolver?: WebhookDnsResolver;
  httpsSender?: WebhookHttpsSender;
  httpsRequestFn?: typeof https.request;
  skipSandboxShortCircuit?: boolean;
}): Promise<{
  deliveryStatus: "DELIVERED" | "FAILED";
  httpStatus: number;
  responseBody: string;
}> {
  let validated: { url: URL; addresses: DnsAddressRecord[] };
  try {
    const url = validateWebhookUrlSyntax(params.url);

    // Sandbox test hosts pass full URL validation first, then short-circuit safely without outbound traffic
    if (!params.skipSandboxShortCircuit && isSandboxSimulatedWebhookHost(url.hostname)) {
      return {
        deliveryStatus: "DELIVERED",
        httpStatus: 200,
        responseBody: '{"received":true,"mode":"simulated_sandbox"}',
      };
    }

    const addresses = await resolveAndValidateWebhookHost(url, params.dnsResolver);
    validated = { url, addresses };
  } catch (err) {
    return {
      deliveryStatus: "FAILED",
      httpStatus: 400,
      responseBody:
        err instanceof WebhookSsrfError
          ? err.message
          : "Webhook target failed security validation.",
    };
  }

  try {
    const sender = params.httpsSender ?? defaultPinnedHttpsSender;
    const response = await sender({
      url: validated.url,
      pinnedAddresses: validated.addresses,
      headers: {
        "Content-Type": "application/json",
        "X-Nyx-Signature": params.signature,
        "X-Nyx-Event": params.eventType,
      },
      bodyJson: params.bodyJson,
      timeoutMs: params.timeoutMs ?? 5000,
      ...(params.httpsSender ? {} : { requestFn: params.httpsRequestFn }),
    });

    // Reject HTTP 3xx redirects explicitly as FAILED
    if (response.statusCode >= 300 && response.statusCode < 400) {
      return {
        deliveryStatus: "FAILED",
        httpStatus: response.statusCode,
        responseBody: "Webhook HTTP redirects are prohibited for SSRF protection.",
      };
    }

    const ok = response.statusCode >= 200 && response.statusCode < 300;
    return {
      deliveryStatus: ok ? "DELIVERED" : "FAILED",
      httpStatus: response.statusCode,
      responseBody: response.responseBody.slice(0, 500) || `HTTP ${response.statusCode}`,
    };
  } catch (err) {
    return {
      deliveryStatus: "FAILED",
      httpStatus: 502,
      responseBody: err instanceof Error ? err.message.slice(0, 240) : "Webhook delivery failed.",
    };
  }
}
