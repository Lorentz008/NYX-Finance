import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { signWebhookPayload } from "@/lib/crypto";
import { logStructured } from "@/lib/audit";
import { HttpError } from "@/lib/rbac";
import { deliverWebhookSafely } from "@/lib/security/outbound-webhook";
import { resolveWebhookSigningSecret } from "@/lib/payment-engine/webhook-secrets";

export async function dispatchWebhookEvent(params: {
  organizationId: string;
  eventType: string;
  externalEventId?: string;
  payload: Record<string, unknown>;
  deliver?: typeof deliverWebhookSafely;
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

    const rawSecret = resolveWebhookSigningSecret(endpoint);
    const signature = signWebhookPayload(bodyJson, rawSecret);
    const deliver = params.deliver ?? deliverWebhookSafely;
    const attempt = await deliver({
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
  deliver?: typeof deliverWebhookSafely;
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
  const rawSecret = resolveWebhookSigningSecret(existing.webhook);
  const signature = signWebhookPayload(bodyJson, rawSecret);

  const deliver = params.deliver ?? deliverWebhookSafely;
  const attempt = await deliver({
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
