import { prisma } from "../src/lib/prisma";
import { inspectEnvironment } from "../src/lib/env";
import { backfillPlaintextWebhookSecrets } from "../src/lib/payment-engine/webhook-secrets";
import { checkDistributedRateLimit } from "../src/lib/rate-limit";
import { getStorageProvider } from "../src/lib/storage";

async function main() {
  const urlArg = process.argv.find((a) => a.startsWith("--url="))?.slice("--url=".length);
  const env = inspectEnvironment();

  let dbConnected = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbConnected = true;
  } catch {
    dbConnected = false;
  }

  let backfillAudit: Awaited<ReturnType<typeof backfillPlaintextWebhookSecrets>> | null = null;
  if (dbConnected) {
    backfillAudit = await backfillPlaintextWebhookSecrets({ dryRun: true });
  }

  let redisStatus: "skipped" | "ok" | "failed" = "skipped";
  if (env.capabilities.distributedRateLimitConfigured) {
    const rl = await checkDistributedRateLimit({
      policyName: "launch_smoke_check",
      scopeType: "custom",
      scopeValue: `smoke_${Date.now()}`,
      limit: 5,
      windowMs: 5_000,
    });
    redisStatus = rl.allowed && rl.backend === "upstash_rest" ? "ok" : "failed";
  }

  let storageStatus: "skipped" | "ok" | "failed" = "skipped";
  if (env.capabilities.objectStorageConfigured) {
    try {
      const ok = await getStorageProvider().healthCheck();
      storageStatus = ok ? "ok" : "failed";
    } catch {
      storageStatus = "failed";
    }
  }

  let remoteHealth: { status: number; ok: boolean } | null = null;
  if (urlArg) {
    try {
      const target = `${urlArg.replace(/\/+$/, "")}/api/health`;
      const res = await fetch(target, { cache: "no-store" });
      remoteHealth = { status: res.status, ok: res.ok };
    } catch {
      remoteHealth = { status: 0, ok: false };
    }
  }

  const ready =
    dbConnected &&
    (process.env.NODE_ENV !== "production" || env.valid) &&
    redisStatus !== "failed" &&
    storageStatus !== "failed" &&
    (backfillAudit === null || (backfillAudit.converted === 0 && backfillAudit.failed === 0)) &&
    (remoteHealth === null || remoteHealth.ok);

  console.log(
    JSON.stringify(
      {
        event: "nyx_launch_preflight",
        nodeEnv: process.env.NODE_ENV || "development",
        ready,
        databaseConnected: dbConnected,
        environmentValid: env.valid,
        environmentIssues: env.issues,
        capabilities: env.capabilities,
        redisSmokeCheck: redisStatus,
        objectStorageHealthCheck: storageStatus,
        webhookSecretBackfillDryRun: backfillAudit,
        remoteHealthCheck: remoteHealth,
      },
      null,
      2
    )
  );

  if (!ready) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error("Launch preflight error:", err instanceof Error ? err.message : "unknown");
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
