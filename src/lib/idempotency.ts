import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";
import { HttpError } from "@/lib/rbac";

export async function checkIdempotency(params: {
  organizationId: string;
  key: string | null;
  method: string;
  path: string;
  body: unknown;
}): Promise<NextResponse | null> {
  if (!params.key) return null;

  const requestHash = sha256Hex(JSON.stringify(params.body ?? {}));
  const existing = await prisma.idempotencyRecord.findUnique({
    where: {
      organizationId_key: {
        organizationId: params.organizationId,
        key: params.key,
      },
    },
  });

  if (!existing) return null;

  if (existing.expiresAt < new Date()) {
    await prisma.idempotencyRecord.delete({ where: { id: existing.id } });
    return null;
  }

  if (existing.requestHash !== requestHash || existing.method !== params.method) {
    throw new HttpError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "Idempotency-Key was already used with a different request payload."
    );
  }

  return NextResponse.json(existing.responseBody, {
    status: existing.statusCode,
    headers: { "X-Idempotent-Replay": "true" },
  });
}

export async function saveIdempotency(params: {
  organizationId: string;
  key: string | null;
  method: string;
  path: string;
  body: unknown;
  statusCode: number;
  responseBody: unknown;
}) {
  if (!params.key) return;
  const requestHash = sha256Hex(JSON.stringify(params.body ?? {}));
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  await prisma.idempotencyRecord.upsert({
    where: {
      organizationId_key: {
        organizationId: params.organizationId,
        key: params.key,
      },
    },
    create: {
      organizationId: params.organizationId,
      key: params.key,
      method: params.method,
      path: params.path,
      requestHash,
      statusCode: params.statusCode,
      responseBody: params.responseBody as Prisma.InputJsonValue,
      expiresAt,
    },
    update: {
      statusCode: params.statusCode,
      responseBody: params.responseBody as Prisma.InputJsonValue,
      expiresAt,
    },
  });
}
