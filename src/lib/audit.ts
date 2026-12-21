import type { NotificationType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { redactSensitiveData } from "@/lib/crypto";

export function logStructured(
  level: "info" | "warn" | "error",
  event: string,
  meta?: Record<string, unknown>
) {
  const payload = {
    ts: new Date().toISOString(),
    level,
    service: "nyx-api",
    event,
    ...(meta ? redactSensitiveData(meta) : {}),
  };
  if (level === "error") {
    console.error(JSON.stringify(payload));
  } else if (level === "warn") {
    console.warn(JSON.stringify(payload));
  } else {
    console.info(JSON.stringify(payload));
  }
}

export async function recordAuditLog(params: {
  organizationId: string;
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    const safeMetadata = params.metadata
      ? (redactSensitiveData(params.metadata) as Prisma.InputJsonValue)
      : undefined;
    await prisma.auditLog.create({
      data: {
        organizationId: params.organizationId,
        actorId: params.actorId ?? null,
        actorEmail: params.actorEmail ?? null,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId ?? null,
        metadata: safeMetadata,
        ipAddress: params.ipAddress ?? null,
      },
    });
  } catch (err) {
    logStructured("error", "audit_log_failed", {
      action: params.action,
      error: err instanceof Error ? err.message : "unknown",
    });
  }
}

export async function createNotification(params: {
  organizationId: string;
  userId?: string | null;
  title: string;
  message: string;
  type?: NotificationType;
  link?: string;
}) {
  try {
    await prisma.notification.create({
      data: {
        organizationId: params.organizationId,
        userId: params.userId ?? null,
        title: params.title,
        message: params.message,
        type: params.type ?? "INFO",
        link: params.link ?? null,
      },
    });
  } catch (err) {
    logStructured("error", "notification_create_failed", {
      error: err instanceof Error ? err.message : "unknown",
    });
  }
}

export async function recordApiRequestLog(params: {
  organizationId: string;
  apiKeyId?: string | null;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  idempotencyKey?: string | null;
  ipAddress?: string | null;
}) {
  try {
    await prisma.apiRequestLog.create({
      data: {
        organizationId: params.organizationId,
        apiKeyId: params.apiKeyId ?? null,
        method: params.method,
        path: params.path,
        statusCode: params.statusCode,
        latencyMs: Math.max(1, Math.round(params.latencyMs)),
        idempotencyKey: params.idempotencyKey ?? null,
        ipAddress: params.ipAddress ?? null,
      },
    });
  } catch {
    // Non-blocking telemetry
  }
}
