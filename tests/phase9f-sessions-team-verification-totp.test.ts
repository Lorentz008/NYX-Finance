import { afterAll, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import {
  buildOtpAuthUri,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from "@/lib/security/totp";
import { POST as teamPost } from "@/app/api/v1/team/route";
import {
  GET as sessionsGet,
  DELETE as sessionsDelete,
} from "@/app/api/v1/auth/sessions/route";

describe("Phase 9F — RFC-6238 TOTP MFA Core Security", () => {
  it("generates Base32 secrets, otpauth QR URIs, and verifies TOTP across +/-1 window steps", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(secret.length).toBeGreaterThanOrEqual(32);

    const uri = buildOtpAuthUri({
      issuer: "NYX Finance",
      accountName: "founder@nyxfinance.app",
      secret,
    });
    expect(uri).toContain("otpauth://totp/NYX%20Finance%3Afounder%40nyxfinance.app");
    expect(uri).toContain(`secret=${secret}`);

    const t0 = 1_700_000_000_000;
    const codeNow = generateTotpCode(secret, t0);
    expect(codeNow).toMatch(/^\d{6}$/);

    // Matches exact window & -30s drift window; rejects distant time or wrong code
    expect(verifyTotpCode({ secret, token: codeNow, timestampMs: t0 })).toBe(true);
    expect(verifyTotpCode({ secret, token: codeNow, timestampMs: t0 + 30_000 })).toBe(true);
    expect(verifyTotpCode({ secret, token: codeNow, timestampMs: t0 + 120_000 })).toBe(false);
    expect(verifyTotpCode({ secret, token: "abcdef", timestampMs: t0 })).toBe(false);
  });

  it("matches standard RFC 6238 test vector for ASCII key 12345678901234567890", () => {
    // Base32("12345678901234567890") = GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
    const rfcSecret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    // At t = 59s -> counter = 1 -> SHA1 8-digit vector = 94287082 -> 6 digits = 287082
    const code = generateTotpCode(rfcSecret, 59_000, 30, 8);
    expect(code).toBe("94287082");
  });
});

describe("Phase 9F — Team Invite Email Flow & Active Mobile Session Management (PostgreSQL)", () => {
  let orgId = "";
  let ownerId = "";
  let otherUserId = "";
  let ownerToken = "";
  let secondToken = "";
  let otherUserToken = "";

  beforeAll(async () => {
    const hash = await bcrypt.hash("Phase9FPass123!", 4);
    const owner = await prisma.user.create({
      data: {
        email: `p9f-owner-${Date.now()}@nyx.dev`,
        name: "Phase 9F Owner",
        passwordHash: hash,
      },
    });
    const other = await prisma.user.create({
      data: {
        email: `p9f-other-${Date.now()}@nyx.dev`,
        name: "Phase 9F Other",
        passwordHash: hash,
      },
    });
    ownerId = owner.id;
    otherUserId = other.id;

    const org = await prisma.organization.create({
      data: {
        name: "Phase 9F Org",
        slug: `p9f-${Date.now()}`,
        country: "US",
        currency: "USD",
        planTier: "GROWTH",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.createMany({
      data: [
        { organizationId: orgId, userId: ownerId, role: "OWNER", status: "ACTIVE" },
        { organizationId: orgId, userId: otherUserId, role: "OWNER", status: "ACTIVE" },
      ],
    });

    ownerToken = (
      await issueMobileSession({
        userId: ownerId,
        organizationId: orgId,
        deviceName: "Owner iPhone 16",
        platform: "ios",
      })
    ).accessToken;

    secondToken = (
      await issueMobileSession({
        userId: ownerId,
        organizationId: orgId,
        deviceName: "Owner Pixel 9",
        platform: "android",
      })
    ).accessToken;

    otherUserToken = (
      await issueMobileSession({
        userId: otherUserId,
        organizationId: orgId,
        deviceName: "Other Device",
        platform: "ios",
      })
    ).accessToken;
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (ownerId) await prisma.user.delete({ where: { id: ownerId } }).catch(() => {});
    if (otherUserId) await prisma.user.delete({ where: { id: otherUserId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("invites teammates cleanly and returns invitation status without failing without Resend key", async () => {
    const inviteEmail = `new-teammate-${Date.now()}@nyx.dev`;
    const req = new NextRequest("http://localhost:3000/api/v1/team", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ email: inviteEmail, role: "FINANCE" }),
    });
    const res = await teamPost(req);
    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      member: { invitedEmail: string; status: string };
      inviteEmailSent: boolean;
    };
    expect(json.member.invitedEmail).toBe(inviteEmail);
    expect(json.member.status).toBe("INVITED");
    expect(typeof json.inviteEmailSent).toBe("boolean");
  });

  it("lists only the authenticated user's mobile sessions and enforces tenant/user isolation on revocation", async () => {
    const listRes = await sessionsGet(
      new NextRequest("http://localhost:3000/api/v1/auth/sessions", {
        headers: { authorization: `Bearer ${ownerToken}` },
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      sessions: Array<{ id: string; deviceName: string; platform: string }>;
    };
    expect(listJson.sessions.length).toBe(2);
    expect(listJson.sessions.every((s) => s.deviceName !== "Other Device")).toBe(true);

    const pixelSession = listJson.sessions.find((s) => s.deviceName === "Owner Pixel 9");
    expect(pixelSession).toBeDefined();

    // Another user in the same org CANNOT revoke owner's session
    const crossUserDel = await sessionsDelete(
      new NextRequest("http://localhost:3000/api/v1/auth/sessions", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${otherUserToken}`,
        },
        body: JSON.stringify({ sessionId: pixelSession!.id }),
      })
    );
    expect(crossUserDel.status).toBe(404);

    // Owner revokes Pixel session cleanly -> Pixel token stops working immediately
    const ownerDel = await sessionsDelete(
      new NextRequest("http://localhost:3000/api/v1/auth/sessions", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ sessionId: pixelSession!.id }),
      })
    );
    expect(ownerDel.status).toBe(200);

    const revokedListCheck = await sessionsGet(
      new NextRequest("http://localhost:3000/api/v1/auth/sessions", {
        headers: { authorization: `Bearer ${secondToken}` },
      })
    );
    expect(revokedListCheck.status).toBe(401);
  });
});
