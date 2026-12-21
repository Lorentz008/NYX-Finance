import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Production-safe Prisma singleton.
 * In serverless environments (Vercel), configure DATABASE_URL with connection pooling
 * (e.g. Neon/Supabase PgBouncer `?pgbouncer=true&connection_limit=10`).
 */
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
