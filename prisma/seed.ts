import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { provisionDemoOrganization } from "../src/lib/demo-seed";

async function main() {
  const demoEmail = "demo@nyxpay.dev";
  const existing = await prisma.user.findUnique({
    where: { email: demoEmail },
    include: { memberships: true },
  });

  if (existing && existing.memberships.length > 0) {
    console.log("Demo user and organization already seeded:", demoEmail);
    return;
  }

  const passwordHash = await bcrypt.hash("NyxDemo2026!", 12);

  const user =
    existing ??
    (await prisma.user.create({
      data: {
        name: "Vikram Seth (Demo Founder)",
        email: demoEmail,
        passwordHash,
        emailVerified: new Date(),
      },
    }));

  const { organization } = await provisionDemoOrganization({
    userId: user.id,
    userEmail: user.email,
    orgName: "Nyx Commerce Labs (Demo)",
    slugPrefix: "nyx-commerce-demo",
  });

  // Also add a second read-only team member for RBAC demonstration
  const viewerHash = await bcrypt.hash("NyxViewer2026!", 12);
  const viewerUser = await prisma.user.upsert({
    where: { email: "finance@nyxpay.dev" },
    update: {},
    create: {
      name: "Riya Menon (Finance)",
      email: "finance@nyxpay.dev",
      passwordHash: viewerHash,
      activeOrganizationId: organization.id,
      emailVerified: new Date(),
    },
  });

  await prisma.organizationMember.upsert({
    where: {
      organizationId_userId: {
        organizationId: organization.id,
        userId: viewerUser.id,
      },
    },
    update: {},
    create: {
      organizationId: organization.id,
      userId: viewerUser.id,
      role: "FINANCE",
      status: "ACTIVE",
    },
  });

  console.log("Seeded NYX Demo Workspace successfully:");
  console.log("  Owner Login:   demo@nyxpay.dev / NyxDemo2026!");
  console.log("  Finance Login: finance@nyxpay.dev / NyxViewer2026!");
  console.log("  Organization: ", organization.name, `(${organization.id})`);
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
