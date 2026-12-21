import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { signWebhookPayload } from "@/lib/crypto";
import { logStructured } from "@/lib/audit";
import { HttpError } from "@/lib/rbac";

function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === "https:") {
      // Block private metadata/loopback targets on https
      const host = u.hostname.toLowerCase();
      if (host === "169.254.169.254" || host.endsWith(".internal")) return false;
      return true;
    }
    if (
      process.env.NODE_ENV !== "production" &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function attemptHttpDelivery(params: {
  url: string;
  bodyJson: string;
  signature: string;
  eventType: string;
}): Promise<{
  deliveryStatus: "DELIVERED" | "FAILED";
  httpStatus: number;
  responseBody: string;
}> {
  // Never make outbound network requests to placeholder/demo receivers
  const host = new URL(params.url).hostname.toLowerCase();
  if (
    host === "demo-receiver.nyxpay.dev" ||
    host === "example.com" ||
    host.endsWith(".example.com")
  ) {
    return {
      deliveryStatus: "DELIVERED",
      httpStatus: 200,
      responseBody: '{"received":true,"mode":"simulated_sandbox"}',
    };
  }

  if (!isSafeWebhookUrl(params.url)) {
    return {
      deliveryStatus: "FAILED",
      httpStatus: 400,
      responseBody: "Blocked unsafe or non-HTTPS webhook target URL.",
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(params.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Nyx-Signature": params.signature,
        "X-Nyx-Event": params.eventType,
      },
      body: params.bodyJson,
      signal: controller.signal,
    });
    clearTimeout(timer);
    return {
      httpStatus: res.status,
      deliveryStatus: res.ok ? "DELIVERED" : "FAILED",
      responseBody: (await res.text()).slice(0, 500) || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      deliveryStatus: "FAILED",
      httpStatus: 502,
      responseBody: err instanceof Error ? err.message : "Delivery timeout",
    };
  }
}

export async function dispatchWebhookEvent(params: {
  organizationId: string;
  eventType: string;
  externalEventId?: string;
  payload: Record<string, unknown>;
}) {
  const endpoints = await prisma.webhook.findMany({
    where: {
      organizationId: params.organizationId,
      active: true,
    },
  });

  const matching = endpoints.filter(
    (w) => w.events.includes("*") || w.events.includes(params.eventType)
  );

  if (matching.length === 0) return [];

  const eventId = params.externalEventId || `evt_${Date.now().toString(36)}`;
  const bodyObj = {
    id: eventId,
    event: params.eventType,
    createdAt: new Date().toISOString(),
    simulated: Boolean(params.payload.isSimulated ?? true),
    data: params.payload,
  };
  const bodyJson = JSON.stringify(bodyObj);

  const results = [];
  for (const endpoint of matching) {
    // Duplicate event detection per webhook endpoint
    if (params.externalEventId) {
      const existing = await prisma.webhookEvent.findUnique({
        where: {
          webhookId_externalEventId: {
            webhookId: endpoint.id,
            externalEventId: params.externalEventId,
          },
        },
      });
      if (existing) {
        results.push(existing);
        continue;
      }
    }

    const signature = signWebhookPayload(bodyJson, endpoint.signingSecret);
    const attempt = await attemptHttpDelivery({
      url: endpoint.url,
      bodyJson,
      signature,
      eventType: params.eventType,
    });

    const now = new Date();
    const nextRetryAt =
      attempt.deliveryStatus === "FAILED" && endpoint.maxRetries > 1
        ? new Date(now.getTime() + endpoint.retryBackoffSeconds * 1000)
        : null;

    const record = await prisma.webhookEvent.create({
      data: {
        organizationId: params.organizationId,
        webhookId: endpoint.id,
        externalEventId: params.externalEventId ?? null,
        eventType: params.eventType,
        payload: bodyObj as Prisma.InputJsonValue,
        signature,
        deliveryStatus: attempt.deliveryStatus,
        httpStatus: attempt.httpStatus,
        attempts: 1,
        responseBody: attempt.responseBody,
        lastAttemptAt: now,
        nextRetryAt,
        deliveredAt: attempt.deliveryStatus === "DELIVERED" ? now : null,
      },
    });
    results.push(record);
    logStructured("info", "webhook_dispatched", {
      organizationId: params.organizationId,
      webhookId: endpoint.id,
      eventType: params.eventType,
      deliveryStatus: attempt.deliveryStatus,
      httpStatus: attempt.httpStatus,
    });
  }

  return results;
}

export async function redeliverWebhookEvent(params: {
  organizationId: string;
  eventId: string;
}) {
  const existing = await prisma.webhookEvent.findFirst({
    where: {
      id: params.eventId,
      organizationId: params.organizationId,
    },
    include: { webhook: true },
  });

  if (!existing) {
    throw new HttpError(404, "EVENT_NOT_FOUND", "Webhook event not found.");
  }

  const bodyJson = JSON.stringify(existing.payload);
  const signature = signWebhookPayload(bodyJson, existing.webhook.signingSecret);

  const attempt = await attemptHttpDelivery({
    url: existing.webhook.url,
    bodyJson,
    signature,
    eventType: existing.eventType,
  });

  const nextAttempts = existing.attempts + 1;
  const now = new Date();
  const nextRetryAt =
    attempt.deliveryStatus === "FAILED" && nextAttempts < existing.webhook.maxRetries
      ? new Date(
          now.getTime() + existing.webhook.retryBackoffSeconds * nextAttempts * 1000
        )
      : null;

  const updated = await prisma.webhookEvent.update({
    where: { id: existing.id },
    data: {
      signature,
      deliveryStatus: attempt.deliveryStatus,
      httpStatus: attempt.httpStatus,
      attempts: nextAttempts,
      responseBody: attempt.responseBody,
      lastAttemptAt: now,
      nextRetryAt,
      deliveredAt: attempt.deliveryStatus === "DELIVERED" ? now : existing.deliveredAt,
    },
    include: { webhook: { select: { url: true } } },
  });

  return updated;
}
