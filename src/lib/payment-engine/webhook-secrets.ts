import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import {
  decryptString,
  encryptString,
  isEncryptionConfigured,
} from "@/lib/security/encryption";

export const ENCRYPTED_SECRET_PLACEHOLDER = "[ENCRYPTED]";

export function encryptWebhookSecretForStorage(rawSecret: string): {
  signingSecret: string;
  signingSecretEncrypted: string;
} {
  if (!rawSecret || !rawSecret.trim()) {
    throw new Error("Cannot encrypt an empty webhook signing secret.");
  }
  const encrypted = encryptString(rawSecret);
  return {
    signingSecret: ENCRYPTED_SECRET_PLACEHOLDER,
    signingSecretEncrypted: encrypted,
  };
}

export function resolveWebhookSigningSecret(webhook: {
  signingSecret: string;
  signingSecretEncrypted?: string | null;
}): string {
  if (webhook.signingSecretEncrypted) {
    try {
      return decryptString(webhook.signingSecretEncrypted);
    } catch {
      throw new HttpError(
        500,
        "WEBHOOK_SECRET_DECRYPT_FAILED",
        "Webhook signing secret could not be decrypted with the active encryption key."
      );
    }
  }

  if (
    webhook.signingSecret &&
    webhook.signingSecret !== ENCRYPTED_SECRET_PLACEHOLDER
  ) {
    return webhook.signingSecret;
  }

  throw new HttpError(
    500,
    "WEBHOOK_SECRET_MISSING",
    "Webhook signing secret is unavailable."
  );
}

export interface WebhookSecretBackfillResult {
  scanned: number;
  converted: number;
  verified: number;
  alreadyEncrypted: number;
  conflicts: number;
  failed: number;
  dryRun: boolean;
}

/**
 * Idempotently converts legacy plaintext Webhook.signingSecret rows into
 * AES-256-GCM Webhook.signingSecretEncrypted values, verifies round-trip decryption,
 * and scrubs plaintext signingSecret to "[ENCRYPTED]".
 */
export async function backfillPlaintextWebhookSecrets(options?: {
  dryRun?: boolean;
  organizationId?: string;
}): Promise<WebhookSecretBackfillResult> {
  const dryRun = Boolean(options?.dryRun);

  if (process.env.NODE_ENV === "production" && !isEncryptionConfigured()) {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY must be configured before backfilling webhook signing secrets in production."
    );
  }

  const webhooks = await prisma.webhook.findMany({
    where: options?.organizationId
      ? { organizationId: options.organizationId }
      : undefined,
    select: {
      id: true,
      signingSecret: true,
      signingSecretEncrypted: true,
    },
  });

  const stats: WebhookSecretBackfillResult = {
    scanned: webhooks.length,
    converted: 0,
    verified: 0,
    alreadyEncrypted: 0,
    conflicts: 0,
    failed: 0,
    dryRun,
  };

  for (const row of webhooks) {
    const hasPlaintext =
      Boolean(row.signingSecret) &&
      row.signingSecret !== ENCRYPTED_SECRET_PLACEHOLDER;

    try {
      if (row.signingSecretEncrypted && !hasPlaintext) {
        decryptString(row.signingSecretEncrypted);
        stats.alreadyEncrypted += 1;
        stats.verified += 1;
        continue;
      }

      if (row.signingSecretEncrypted && hasPlaintext) {
        const decrypted = decryptString(row.signingSecretEncrypted);
        if (decrypted !== row.signingSecret) {
          // Do not overwrite a valid encrypted secret when dual fields disagree; report conflict safely.
          stats.conflicts += 1;
          stats.failed += 1;
          continue;
        }
        if (!dryRun) {
          await prisma.webhook.update({
            where: { id: row.id },
            data: { signingSecret: ENCRYPTED_SECRET_PLACEHOLDER },
          });
        }
        stats.converted += 1;
        stats.verified += 1;
        continue;
      }

      if (!hasPlaintext) {
        stats.failed += 1;
        continue;
      }

      const encrypted = encryptWebhookSecretForStorage(row.signingSecret);
      const roundTrip = decryptString(encrypted.signingSecretEncrypted);
      if (roundTrip !== row.signingSecret) {
        throw new Error("Round-trip verification failed.");
      }

      if (!dryRun) {
        await prisma.webhook.update({
          where: { id: row.id },
          data: encrypted,
        });
      }

      stats.converted += 1;
      stats.verified += 1;
    } catch {
      stats.failed += 1;
    }
  }

  return stats;
}
