import { EventEmitter } from "node:events";
import dns from "node:dns";
import type https from "node:https";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  generateWebhookSecret,
  verifyWebhookSignature,
} from "@/lib/crypto";
import {
  deliverWebhookSafely,
  isProhibitedIpAddress,
  sanitizeWebhookUrlForLog,
  validateOutboundWebhookUrl,
  WebhookSsrfError,
  type WebhookDnsResolver,
  type WebhookHttpsSender,
} from "@/lib/security/outbound-webhook";
import {
  backfillPlaintextWebhookSecrets,
  ENCRYPTED_SECRET_PLACEHOLDER,
  encryptWebhookSecretForStorage,
  resolveWebhookSigningSecret,
} from "@/lib/payment-engine/webhook-secrets";
import {
  dispatchWebhookEvent,
  redeliverWebhookEvent,
} from "@/lib/payment-engine/webhooks";

describe("Phase 9B.2.2 — Outbound Webhook SSRF, DNS Rebinding & Redirect Protection", () => {
  const publicDns: WebhookDnsResolver = async () => [
    { address: "93.184.216.34", family: 4 },
  ];

  it("accepts a valid public HTTPS hostname and pins resolved public IPs for transport", async () => {
    const validated = await validateOutboundWebhookUrl(
      "https://hooks.merchant-domain.test/v1/nyx-events",
      { dnsResolver: publicDns }
    );
    expect(validated.url.hostname).toBe("hooks.merchant-domain.test");
    expect(validated.addresses).toEqual([{ address: "93.184.216.34", family: 4 }]);

    let capturedPin: string | undefined;
    const mockSender: WebhookHttpsSender = async ({ pinnedAddresses, headers }) => {
      capturedPin = pinnedAddresses[0]?.address;
      expect(headers["X-Nyx-Event"]).toBe("payment.captured");
      return { statusCode: 200, responseBody: '{"ok":true}' };
    };

    const delivery = await deliverWebhookSafely({
      url: "https://hooks.merchant-domain.test/v1/nyx-events",
      bodyJson: '{"id":"evt_1"}',
      signature: "t=1700000000,v1=abc",
      eventType: "payment.captured",
      dnsResolver: publicDns,
      httpsSender: mockSender,
      skipSandboxShortCircuit: true,
    });

    expect(delivery.deliveryStatus).toBe("DELIVERED");
    expect(delivery.httpStatus).toBe(200);
    expect(capturedPin).toBe("93.184.216.34");
  });

  it("rejects HTTP, credentials, unsupported ports, localhost, private/loopback/link-local IPv4 & IPv6, and malformed URLs", async () => {
    const prohibitedUrls = [
      "not-a-valid-url",
      "http://hooks.merchant-domain.test/events",
      "https://user:secret@hooks.merchant-domain.test/events",
      "https://hooks.merchant-domain.test:8443/events",
      "https://localhost/events",
      "https://sub.localhost/events",
      "https://localhost./events",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://127.0.0.1/events",
      "https://127.25.0.1/events",
      "https://10.0.0.5/events",
      "https://172.16.4.2/events",
      "https://192.168.1.10/events",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/events",
      "https://0.0.0.0/events",
      "https://224.0.0.1/events",
      "https://[::1]/events",
      "https://[fc00::1]/events",
      "https://[fd12:3456:789a::1]/events",
      "https://[fe80::1]/events",
      "https://[::ffff:127.0.0.1]/events",
      "https://[::ffff:10.0.0.1]/events",
      "https://[::ffff:7f00:1]/events",
      "https://[::127.0.0.1]/events",
      "https://[64:ff9b::127.0.0.1]/events",
      "https://[64:ff9b::169.254.169.254]/events",
      "https://[64:ff9b:1::8.8.8.8]/events",
      "https://[2002:7f00:1::]/events",
      "https://[2001::1]/events",
      "https://[2001:2::1]/events",
      "https://[ff02::1]/events",
      "https://192.88.99.1/events",
      "https://0x7f.0.0.1/events",
      "https://0x7f000001/events",
      "https://0177.0.0.1/events",
      "https://2130706433/events",
      "https://127.1/events",
    ];

    for (const badUrl of prohibitedUrls) {
      await expect(
        validateOutboundWebhookUrl(badUrl, { dnsResolver: publicDns })
      ).rejects.toBeInstanceOf(WebhookSsrfError);
    }

    // NAT64 well-known prefix permits validated public embedded IPv4, rejects private/metadata embedded IPv4
    expect(isProhibitedIpAddress("64:ff9b::127.0.0.1")).toBe(true);
    expect(isProhibitedIpAddress("64:ff9b::169.254.169.254")).toBe(true);
    expect(isProhibitedIpAddress("64:ff9b:1::8.8.8.8")).toBe(true);
    expect(isProhibitedIpAddress("64:ff9b::8.8.8.8")).toBe(false);
    await expect(
      validateOutboundWebhookUrl("https://[64:ff9b::8.8.8.8]/events", {
        dnsResolver: publicDns,
      })
    ).resolves.toBeTruthy();

    // Other special-purpose IPv6 & IPv4 range checks
    expect(isProhibitedIpAddress("2002:7f00:1::")).toBe(true);
    expect(isProhibitedIpAddress("2001::1")).toBe(true);
    expect(isProhibitedIpAddress("2001:2::48")).toBe(true);
    expect(isProhibitedIpAddress("::127.0.0.1")).toBe(true);
    expect(isProhibitedIpAddress("ff02::1")).toBe(true);
    expect(isProhibitedIpAddress("192.88.99.1")).toBe(true);

    expect(isProhibitedIpAddress("93.184.216.34")).toBe(false);
    expect(isProhibitedIpAddress("2606:4700:4700::1111")).toBe(false);
    expect(isProhibitedIpAddress("2001:4860:4860::8888")).toBe(false);
    expect(isProhibitedIpAddress("::ffff:192.168.1.50")).toBe(true);
    expect(sanitizeWebhookUrlForLog("https://hooks.test/path?token=secret123")).toBe(
      "https://hooks.test/path"
    );
  });

  it("rejects empty DNS answers and DNS lookup failures, and pins multiple public answers", async () => {
    const senderSpy = vi.fn();

    const emptyDns: WebhookDnsResolver = async () => [];
    const emptyRes = await deliverWebhookSafely({
      url: "https://empty-dns.test/hook",
      bodyJson: "{}",
      signature: "t=1,v1=a",
      eventType: "payment.captured",
      dnsResolver: emptyDns,
      httpsSender: senderSpy,
      skipSandboxShortCircuit: true,
    });
    expect(emptyRes.deliveryStatus).toBe("FAILED");
    expect(emptyRes.httpStatus).toBe(400);
    expect(senderSpy).not.toHaveBeenCalled();

    const failingDns: WebhookDnsResolver = async () => {
      throw new Error("ENOTFOUND");
    };
    const failRes = await deliverWebhookSafely({
      url: "https://missing-dns.test/hook",
      bodyJson: "{}",
      signature: "t=1,v1=a",
      eventType: "payment.captured",
      dnsResolver: failingDns,
      httpsSender: senderSpy,
      skipSandboxShortCircuit: true,
    });
    expect(failRes.deliveryStatus).toBe("FAILED");
    expect(failRes.httpStatus).toBe(400);
    expect(senderSpy).not.toHaveBeenCalled();

    const multiPublicDns: WebhookDnsResolver = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
    ];
    let pinnedCount = 0;
    const okRes = await deliverWebhookSafely({
      url: "https://dualstack.merchant.test/hook",
      bodyJson: "{}",
      signature: "t=1,v1=a",
      eventType: "payment.captured",
      dnsResolver: multiPublicDns,
      httpsSender: async ({ pinnedAddresses }) => {
        pinnedCount = pinnedAddresses.length;
        return { statusCode: 200, responseBody: '{"ok":true}' };
      },
      skipSandboxShortCircuit: true,
    });
    expect(okRes.deliveryStatus).toBe("DELIVERED");
    expect(pinnedCount).toBe(2);
  });

  it("rejects DNS responses containing a private IP or mixed public+private answers without calling HTTP sender", async () => {
    const senderSpy = vi.fn();

    const privateDns: WebhookDnsResolver = async () => [
      { address: "10.20.30.40", family: 4 },
    ];
    const res1 = await deliverWebhookSafely({
      url: "https://evil-private-dns.test/hook",
      bodyJson: "{}",
      signature: "t=1,v1=a",
      eventType: "payment.captured",
      dnsResolver: privateDns,
      httpsSender: senderSpy,
      skipSandboxShortCircuit: true,
    });
    expect(res1.deliveryStatus).toBe("FAILED");
    expect(res1.httpStatus).toBe(400);
    expect(senderSpy).not.toHaveBeenCalled();

    const mixedDns: WebhookDnsResolver = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "192.168.0.10", family: 4 },
    ];
    const res2 = await deliverWebhookSafely({
      url: "https://mixed-dns.test/hook",
      bodyJson: "{}",
      signature: "t=1,v1=a",
      eventType: "payment.captured",
      dnsResolver: mixedDns,
      httpsSender: senderSpy,
      skipSandboxShortCircuit: true,
    });
    expect(res2.deliveryStatus).toBe("FAILED");
    expect(res2.httpStatus).toBe(400);
    expect(senderSpy).not.toHaveBeenCalled();
  });

  it("defeats DNS rebinding at delivery time and blocks HTTP 3xx redirects to internal targets", async () => {
    // Registration succeeded when DNS returned public IP, then attacker rebinds DNS to 127.0.0.1
    await expect(
      validateOutboundWebhookUrl("https://rebind.attacker.test/hook", {
        dnsResolver: publicDns,
      })
    ).resolves.toBeTruthy();

    let dnsCalls = 0;
    const rebindingDns: WebhookDnsResolver = async () => {
      dnsCalls += 1;
      return [{ address: "127.0.0.1", family: 4 }];
    };
    const senderSpy = vi.fn();

    const rebindResult = await deliverWebhookSafely({
      url: "https://rebind.attacker.test/hook",
      bodyJson: "{}",
      signature: "t=1,v1=a",
      eventType: "payment.captured",
      dnsResolver: rebindingDns,
      httpsSender: senderSpy,
      skipSandboxShortCircuit: true,
    });
    expect(dnsCalls).toBe(1);
    expect(rebindResult.deliveryStatus).toBe("FAILED");
    expect(senderSpy).not.toHaveBeenCalled();

    // Redirect (HTTP 302) must never be followed and must fail delivery cleanly
    const redirectSender: WebhookHttpsSender = async () => ({
      statusCode: 302,
      responseBody: "Found -> https://127.0.0.1/admin",
    });
    const redirectResult = await deliverWebhookSafely({
      url: "https://redirector.merchant.test/hook",
      bodyJson: "{}",
      signature: "t=1,v1=a",
      eventType: "payment.captured",
      dnsResolver: publicDns,
      httpsSender: redirectSender,
      skipSandboxShortCircuit: true,
    });
    expect(redirectResult.deliveryStatus).toBe("FAILED");
    expect(redirectResult.httpStatus).toBe(302);
    expect(redirectResult.responseBody).toContain("redirect");
  });

  it("exercises defaultPinnedHttpsSender socket lookup (all:true & single), SNI, no extra DNS lookup, and 302 rejection", async () => {
    const osLookupSpy = vi.spyOn(dns.promises, "lookup");

    const buildFakeRequestFn = (statusCode: number, body: string) => {
      let capturedOptions: https.RequestOptions | undefined;
      let calls = 0;

      const requestFn = ((
        _url: URL | string,
        options: https.RequestOptions,
        cb?: (res: never) => void
      ) => {
        calls += 1;
        capturedOptions = options;
        const req = new EventEmitter() as EventEmitter & {
          write: (chunk: string) => void;
          end: () => void;
          destroy: (err?: Error) => void;
        };
        req.write = () => {};
        req.destroy = () => {};
        req.end = () => {
          const res = new EventEmitter() as EventEmitter & {
            statusCode?: number;
            resume: () => void;
          };
          res.statusCode = statusCode;
          res.resume = vi.fn();
          cb?.(res as never);
          if (statusCode < 300 || statusCode >= 400) {
            res.emit("data", Buffer.from(body, "utf8"));
            res.emit("end");
          }
        };
        return req;
      }) as unknown as typeof https.request;

      return {
        requestFn,
        getOptions: () => capturedOptions,
        getCalls: () => calls,
      };
    };

    try {
      const dualDns: WebhookDnsResolver = async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
      ];

      // 1. Hostname request exercises defaultPinnedHttpsSender lookup & preserves TLS SNI
      const hostHarness = buildFakeRequestFn(200, '{"received":true}');
      const hostResult = await deliverWebhookSafely({
        url: "https://hooks.merchant-domain.test/v1/webhook",
        bodyJson: '{"id":"evt_real_sender"}',
        signature: "t=1,v1=sig",
        eventType: "payment.captured",
        dnsResolver: dualDns,
        httpsRequestFn: hostHarness.requestFn,
        skipSandboxShortCircuit: true,
      });
      expect(hostResult.deliveryStatus).toBe("DELIVERED");
      expect(hostHarness.getCalls()).toBe(1);
      expect(osLookupSpy).not.toHaveBeenCalled();

      const opts = hostHarness.getOptions();
      expect(opts?.servername).toBe("hooks.merchant-domain.test");
      expect(opts?.rejectUnauthorized).not.toBe(false);
      expect(typeof opts?.lookup).toBe("function");

      // Test lookup with all: true (used by Node autoSelectFamily)
      const allLookupResult = await new Promise<Array<{ address: string; family: number }>>(
        (resolve, reject) => {
          opts!.lookup!("hooks.merchant-domain.test", { all: true }, (err, addrs) => {
            if (err) reject(err);
            else resolve(addrs as unknown as Array<{ address: string; family: number }>);
          });
        }
      );
      expect(allLookupResult).toEqual([
        { address: "93.184.216.34", family: 4 },
        { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
      ]);

      // Test single-address lookup mode
      const singleLookupResult = await new Promise<{ address: string; family?: number }>(
        (resolve, reject) => {
          opts!.lookup!("hooks.merchant-domain.test", {}, (err, address, family) => {
            if (err) reject(err);
            else resolve({ address: address as string, family });
          });
        }
      );
      expect(singleLookupResult).toEqual({ address: "93.184.216.34", family: 4 });
      expect(osLookupSpy).not.toHaveBeenCalled();

      // 2. IP literal destination must NOT set TLS SNI servername
      const ipHarness = buildFakeRequestFn(200, '{"ok":true}');
      const ipResult = await deliverWebhookSafely({
        url: "https://93.184.216.34/v1/webhook",
        bodyJson: "{}",
        signature: "t=1,v1=sig",
        eventType: "payment.captured",
        httpsRequestFn: ipHarness.requestFn,
        skipSandboxShortCircuit: true,
      });
      expect(ipResult.deliveryStatus).toBe("DELIVERED");
      expect(ipHarness.getOptions()?.servername).toBeUndefined();

      // 3. 302 redirect in real defaultPinnedHttpsSender is rejected and never followed
      const redirectHarness = buildFakeRequestFn(302, "Found");
      const realRedirectRes = await deliverWebhookSafely({
        url: "https://hooks.merchant-domain.test/v1/webhook",
        bodyJson: "{}",
        signature: "t=1,v1=sig",
        eventType: "payment.captured",
        dnsResolver: dualDns,
        httpsRequestFn: redirectHarness.requestFn,
        skipSandboxShortCircuit: true,
      });
      expect(redirectHarness.getCalls()).toBe(1);
      expect(realRedirectRes.deliveryStatus).toBe("FAILED");
      expect(realRedirectRes.httpStatus).toBe(302);
    } finally {
      osLookupSpy.mockRestore();
    }
  });
});

describe("Phase 9B.2.2 — Webhook Secret Encryption, Backfill & Regression (PostgreSQL)", () => {
  let orgAId = "";
  let orgBId = "";

  beforeAll(async () => {
    const orgA = await prisma.organization.create({
      data: {
        name: "Phase 9B22 Tenant A",
        slug: `p9b22-a-${Date.now()}`,
        country: "US",
        currency: "USD",
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        name: "Phase 9B22 Tenant B",
        slug: `p9b22-b-${Date.now()}`,
        country: "US",
        currency: "USD",
      },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;
  });

  afterAll(async () => {
    if (orgAId) await prisma.organization.delete({ where: { id: orgAId } }).catch(() => {});
    if (orgBId) await prisma.organization.delete({ where: { id: orgBId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("encrypts secrets at rest, preserves signature compatibility, and backfills legacy plaintext rows idempotently", async () => {
    const fresh = generateWebhookSecret();
    const stored = encryptWebhookSecretForStorage(fresh.rawSecret);

    expect(stored.signingSecret).toBe(ENCRYPTED_SECRET_PLACEHOLDER);
    expect(stored.signingSecretEncrypted.startsWith("enc:v1:")).toBe(true);
    expect(stored.signingSecretEncrypted).not.toContain(fresh.rawSecret);

    const encryptedWh = await prisma.webhook.create({
      data: {
        organizationId: orgAId,
        url: "https://hooks.merchant-a.test/events",
        events: ["payment.captured"],
        secretPreview: fresh.secretPreview,
        signingSecret: stored.signingSecret,
        signingSecretEncrypted: stored.signingSecretEncrypted,
        active: true,
        maxRetries: 3,
        retryBackoffSeconds: 30,
      },
    });

    // Legacy plaintext record created prior to encryption migration
    const legacySec = generateWebhookSecret();
    const legacyWh = await prisma.webhook.create({
      data: {
        organizationId: orgAId,
        url: "https://hooks.legacy-a.test/events",
        events: ["refund.processed"],
        secretPreview: legacySec.secretPreview,
        signingSecret: legacySec.rawSecret,
        signingSecretEncrypted: null,
        active: true,
      },
    });

    // Dispatch against encrypted endpoint using injected transport to verify decrypted signature
    const capturedHeaders: Array<{ sig: string; body: string }> = [];
    const dispatched = await dispatchWebhookEvent({
      organizationId: orgAId,
      eventType: "payment.captured",
      externalEventId: `evt_enc_${Date.now()}`,
      payload: { paymentId: "pay_enc_1", amountMinor: 5000, isSimulated: true },
      deliver: async ({ bodyJson, signature }) => {
        capturedHeaders.push({ sig: signature, body: bodyJson });
        return { deliveryStatus: "FAILED", httpStatus: 500, responseBody: "Simulated 500" };
      },
    });

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.deliveryStatus).toBe("FAILED");
    expect(dispatched[0]?.nextRetryAt).not.toBeNull();
    expect(
      verifyWebhookSignature(
        capturedHeaders[0]!.body,
        capturedHeaders[0]!.sig,
        fresh.rawSecret
      )
    ).toBe(true);

    // Tenant B cannot redeliver Tenant A's event
    await expect(
      redeliverWebhookEvent({
        organizationId: orgBId,
        eventId: dispatched[0]!.id,
      })
    ).rejects.toThrow("Webhook event not found");

    // Redeliver safely as Tenant A -> transitions to DELIVERED with valid signature
    const redelivered = await redeliverWebhookEvent({
      organizationId: orgAId,
      eventId: dispatched[0]!.id,
      deliver: async ({ bodyJson, signature }) => {
        expect(verifyWebhookSignature(bodyJson, signature, fresh.rawSecret)).toBe(true);
        return { deliveryStatus: "DELIVERED", httpStatus: 200, responseBody: '{"ok":true}' };
      },
    });
    expect(redelivered.attempts).toBe(2);
    expect(redelivered.deliveryStatus).toBe("DELIVERED");
    expect(redelivered.nextRetryAt).toBeNull();

    // Dry-run backfill leaves plaintext untouched; live backfill converts & verifies idempotently
    const dryRun = await backfillPlaintextWebhookSecrets({
      organizationId: orgAId,
      dryRun: true,
    });
    expect(dryRun.converted).toBe(1);
    expect(dryRun.alreadyEncrypted).toBe(1);

    const stillPlaintext = await prisma.webhook.findUniqueOrThrow({
      where: { id: legacyWh.id },
    });
    expect(stillPlaintext.signingSecret).toBe(legacySec.rawSecret);

    const liveRun = await backfillPlaintextWebhookSecrets({
      organizationId: orgAId,
      dryRun: false,
    });
    expect(liveRun.converted).toBe(1);
    expect(liveRun.failed).toBe(0);

    const convertedRow = await prisma.webhook.findUniqueOrThrow({
      where: { id: legacyWh.id },
    });
    expect(convertedRow.signingSecret).toBe(ENCRYPTED_SECRET_PLACEHOLDER);
    expect(convertedRow.signingSecretEncrypted?.startsWith("enc:v1:")).toBe(true);
    expect(resolveWebhookSigningSecret(convertedRow)).toBe(legacySec.rawSecret);

    // Re-running backfill is completely idempotent
    const secondRun = await backfillPlaintextWebhookSecrets({
      organizationId: orgAId,
      dryRun: false,
    });
    expect(secondRun.converted).toBe(0);
    expect(secondRun.alreadyEncrypted).toBe(2);

    // Corrupted ciphertext fails safely without leaking secret material
    expect(() =>
      resolveWebhookSigningSecret({
        signingSecret: ENCRYPTED_SECRET_PLACEHOLDER,
        signingSecretEncrypted: "enc:v1:invalid:tampered:payload:data",
      })
    ).toThrow("could not be decrypted");

    expect(encryptedWh.id).toBeTruthy();
  });

  it("handles backfill edge cases: matching partial rows, mismatched conflict preservation, missing prod key, and failed rows", async () => {
    const orgEdge = await prisma.organization.create({
      data: {
        name: "Phase 9B22 Backfill Edge",
        slug: `p9b22-edge-${Date.now()}`,
        country: "US",
        currency: "USD",
      },
    });

    try {
      // 1. Partially migrated row where signingSecret and signingSecretEncrypted match
      const matchingSec = generateWebhookSecret();
      const matchingEnc = encryptWebhookSecretForStorage(matchingSec.rawSecret);
      const partialMatchingWh = await prisma.webhook.create({
        data: {
          organizationId: orgEdge.id,
          url: "https://hooks.partial-match.test/events",
          events: ["payment.captured"],
          secretPreview: matchingSec.secretPreview,
          signingSecret: matchingSec.rawSecret,
          signingSecretEncrypted: matchingEnc.signingSecretEncrypted,
          active: true,
        },
      });

      // 2. Mismatched dual-field row: valid encrypted secretA + stale plaintext secretB
      const secA = generateWebhookSecret();
      const secB = generateWebhookSecret();
      const encA = encryptWebhookSecretForStorage(secA.rawSecret);
      const conflictWh = await prisma.webhook.create({
        data: {
          organizationId: orgEdge.id,
          url: "https://hooks.conflict.test/events",
          events: ["payment.captured"],
          secretPreview: secA.secretPreview,
          signingSecret: secB.rawSecret,
          signingSecretEncrypted: encA.signingSecretEncrypted,
          active: true,
        },
      });

      // 3. Unrecoverable row with placeholder plaintext and null ciphertext
      await prisma.webhook.create({
        data: {
          organizationId: orgEdge.id,
          url: "https://hooks.broken.test/events",
          events: ["payment.captured"],
          secretPreview: "whsec_...000000",
          signingSecret: ENCRYPTED_SECRET_PLACEHOLDER,
          signingSecretEncrypted: null,
          active: true,
        },
      });

      const run1 = await backfillPlaintextWebhookSecrets({
        organizationId: orgEdge.id,
        dryRun: false,
      });
      expect(run1.scanned).toBe(3);
      expect(run1.converted).toBe(1);
      expect(run1.verified).toBe(1);
      expect(run1.conflicts).toBe(1);
      expect(run1.failed).toBe(2);

      // Matching partial row had plaintext scrubbed without re-encrypting
      const updatedMatching = await prisma.webhook.findUniqueOrThrow({
        where: { id: partialMatchingWh.id },
      });
      expect(updatedMatching.signingSecret).toBe(ENCRYPTED_SECRET_PLACEHOLDER);
      expect(updatedMatching.signingSecretEncrypted).toBe(matchingEnc.signingSecretEncrypted);
      expect(resolveWebhookSigningSecret(updatedMatching)).toBe(matchingSec.rawSecret);

      // Conflict row was NOT silently overwritten; valid encrypted secret remains intact
      const preservedConflict = await prisma.webhook.findUniqueOrThrow({
        where: { id: conflictWh.id },
      });
      expect(preservedConflict.signingSecretEncrypted).toBe(encA.signingSecretEncrypted);
      expect(preservedConflict.signingSecret).toBe(secB.rawSecret);
      expect(resolveWebhookSigningSecret(preservedConflict)).toBe(secA.rawSecret);

      // Idempotent rerun reports identical conflict/failure state and zero new conversions
      const run2 = await backfillPlaintextWebhookSecrets({
        organizationId: orgEdge.id,
        dryRun: false,
      });
      expect(run2.converted).toBe(0);
      expect(run2.alreadyEncrypted).toBe(1);
      expect(run2.conflicts).toBe(1);
      expect(run2.failed).toBe(2);

      // Missing production encryption key fails closed
      const origNodeEnv = process.env.NODE_ENV;
      const origEncKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
      try {
        (process.env as Record<string, string | undefined>).NODE_ENV = "production";
        delete process.env.CREDENTIAL_ENCRYPTION_KEY;

        await expect(
          backfillPlaintextWebhookSecrets({ organizationId: orgEdge.id })
        ).rejects.toThrow("CREDENTIAL_ENCRYPTION_KEY");
        expect(() => encryptWebhookSecretForStorage("whsec_test_prod_fail")).toThrow(
          "CREDENTIAL_ENCRYPTION_KEY"
        );
      } finally {
        (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
        if (origEncKey !== undefined) {
          process.env.CREDENTIAL_ENCRYPTION_KEY = origEncKey;
        }
      }
    } finally {
      await prisma.organization.delete({ where: { id: orgEdge.id } }).catch(() => {});
    }
  });
});
