import { prisma } from "../src/lib/prisma";
import { backfillPlaintextWebhookSecrets } from "../src/lib/payment-engine/webhook-secrets";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const result = await backfillPlaintextWebhookSecrets({ dryRun });
  console.log(
    JSON.stringify({
      event: "webhook_secret_backfill_complete",
      dryRun: result.dryRun,
      scanned: result.scanned,
      converted: result.converted,
      verified: result.verified,
      alreadyEncrypted: result.alreadyEncrypted,
      conflicts: result.conflicts,
      failed: result.failed,
    })
  );

  if (result.failed > 0) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error("Webhook secret backfill error:", err instanceof Error ? err.message : "unknown");
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
