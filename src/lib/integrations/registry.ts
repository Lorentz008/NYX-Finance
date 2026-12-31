import type { ProviderConnection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { decryptJson, decryptString } from "@/lib/security/encryption";
import type { DecryptedProviderCredentials, ProviderCollectionAdapter } from "./base/types";
import { RazorpayCollectionAdapter } from "./razorpay/adapter";
import { StripeCollectionAdapter } from "./stripe/adapter";
import { MockCollectionAdapter } from "./mock/adapter";
import { PayPalCollectionAdapter } from "./paypal/adapter";

export function buildAdapterFromConnection(connection: ProviderConnection): ProviderCollectionAdapter {
  let creds: DecryptedProviderCredentials = {};
  if (connection.encryptedCredentials) {
    creds = decryptJson<DecryptedProviderCredentials>(connection.encryptedCredentials);
  }
  const webhookSecret = connection.webhookSecretEncrypted
    ? decryptString(connection.webhookSecretEncrypted)
    : null;

  switch (connection.provider) {
    case "RAZORPAY":
      return new RazorpayCollectionAdapter({
        keyId: creds.apiKeyId || "",
        keySecret: creds.apiSecret || "",
        webhookSecret,
      });
    case "STRIPE":
      return new StripeCollectionAdapter({
        secretKey: creds.apiSecret || creds.restrictedKey || "",
        webhookSecret,
      });
    case "MOCK":
      return new MockCollectionAdapter({ webhookSecret });
    case "PAYPAL":
      return new PayPalCollectionAdapter({
        clientId: creds.apiKeyId || "",
        clientSecret: creds.apiSecret || "",
        sandbox: connection.mode === "TEST",
        webhookSecret,
      });
    case "CSV":
    default:
      throw new HttpError(
        400,
        "PROVIDER_COLLECTION_UNSUPPORTED",
        `Provider '${connection.provider}' does not support live payment collection calls.`
      );
  }
}

export async function loadTenantConnectionAdapter(
  organizationId: string,
  connectionId: string
): Promise<{
  connection: ProviderConnection;
  adapter: ProviderCollectionAdapter;
}> {
  const connection = await prisma.providerConnection.findFirst({
    where: { id: connectionId, organizationId },
  });

  if (!connection) {
    throw new HttpError(404, "CONNECTION_NOT_FOUND", "Provider connection not found.");
  }
  if (connection.connectionStatus === "DISCONNECTED") {
    throw new HttpError(
      400,
      "CONNECTION_DISCONNECTED",
      `Provider connection '${connection.displayName}' is disconnected.`
    );
  }

  return {
    connection,
    adapter: buildAdapterFromConnection(connection),
  };
}
