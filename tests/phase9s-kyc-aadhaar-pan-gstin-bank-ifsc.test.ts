import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { encryptJson } from "@/lib/security/encryption";
import {
  computeGstinCheckDigit,
  computeVerhoeffCheckDigit,
  validateAadhaarNumber,
  validateGstin,
  validateIfscFormat,
  validateIndianBankAccount,
  validatePanNumber,
} from "@/lib/security/kyc-validation";
import {
  GET as getOnboarding,
  PUT as putOnboarding,
} from "@/app/api/v1/onboarding/route";
import { PUT as putReceivingAccounts } from "@/app/api/v1/receiving-accounts/route";
import { POST as verifyBankAccount } from "@/app/api/v1/kyc/verify-bank-account/route";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";

function jsonReq(url: string, method: string, body?: unknown, token?: string) {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("Phase 9S — Strict Indian KYC (PAN, Aadhaar Verhoeff, GSTIN) & IFSC / Penny-Drop Bank Verification", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let orgId = "";
  let ownerToken = "";
  let shortCode = "";

  const validPan = "AABCP4321D";
  const validGstinBase = `27${validPan}1Z`;
  const validGstin = `${validGstinBase}${computeGstinCheckDigit(validGstinBase)}`;
  const validAadhaar11 = "23456789012";
  const validAadhaar = `${validAadhaar11}${computeVerhoeffCheckDigit(validAadhaar11)}`;

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const pw = await bcrypt.hash("NyxKyc!9s", 10);

    const user = await prisma.user.create({
      data: {
        name: "KYC Founder",
        email: `kyc-9s-${stamp}@nyxtest.dev`,
        passwordHash: pw,
        emailVerified: new Date(),
      },
    });
    createdUserIds.push(user.id);

    const org = await prisma.organization.create({
      data: {
        name: "Aurelia Couture India",
        slug: `aurelia-9s-${stamp}`,
        country: "IN",
        currency: "INR",
        mode: "LIVE",
        members: { create: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
      },
    });
    orgId = org.id;
    createdOrgIds.push(org.id);

    await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "RAZORPAY",
        displayName: "RazorpayX Penny Drop",
        mode: "LIVE",
        connectionStatus: "CONNECTED",
        capabilities: { payouts: true },
        encryptedCredentials: encryptJson({
          apiKeyId: "rzp_live_key",
          apiSecret: "rzp_live_secret",
        }),
      },
    });

    shortCode = `kyc9s_${stamp}`;
    await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        shortCode,
        provider: "direct_bank_upi",
        title: "Bridal Booking NEFT",
        amountMinor: 15_000_000,
        currency: "INR",
        status: "ACTIVE",
        isSimulated: false,
      },
    });

    const sess = await issueMobileSession({
      userId: user.id,
      organizationId: orgId,
      deviceName: "Vitest",
      platform: "ios",
    });
    ownerToken = sess.accessToken;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("enforces mathematical PAN, Aadhaar Verhoeff, GSTIN Mod-36, Account & IFSC validation", () => {
    expect(validatePanNumber(validPan).valid).toBe(true);
    expect(validatePanNumber("INVALID123").valid).toBe(false);
    expect(validatePanNumber("ABCZ12345D".replace("1", "A")).valid).toBe(false);
    expect(validatePanNumber("AAAZB4321D").valid).toBe(false); // 4th char 'Z' invalid entity code

    const aadhOk = validateAadhaarNumber(validAadhaar);
    expect(aadhOk.valid).toBe(true);
    expect(aadhOk.masked).toMatch(/^XXXX-XXXX-\d{4}$/);

    // Flip last digit -> fails Verhoeff
    const badCheckDigit = String((Number(validAadhaar.slice(-1)) + 1) % 10);
    expect(validateAadhaarNumber(`${validAadhaar11}${badCheckDigit}`).valid).toBe(false);
    expect(validateAadhaarNumber("123456789012").valid).toBe(false);
    expect(validateAadhaarNumber("222222222222").valid).toBe(false);

    expect(validateGstin(validGstin, validPan).valid).toBe(true);
    expect(validateGstin(validGstin, "BBBBB1111B").valid).toBe(false); // Embedded PAN mismatch
    expect(validateGstin(`${validGstinBase}0`, validPan).valid).toBe(false); // Check digit mismatch

    expect(validateIndianBankAccount("50200012345678").valid).toBe(true);
    expect(validateIndianBankAccount("1234567890").valid).toBe(false);
    expect(validateIndianBankAccount("9999999999").valid).toBe(false);

    expect(validateIfscFormat("HDFC0000123").valid).toBe(true);
    expect(validateIfscFormat("HDFC1000123").valid).toBe(false); // 5th char must be 0
  });

  it("blocks invalid KYC onboarding details and stores masked/encrypted Aadhaar securely when valid", async () => {
    const badRes = await putOnboarding(
      jsonReq(
        "http://localhost/api/v1/onboarding",
        "PUT",
        {
          name: "Aurelia Couture India",
          businessStructure: "PRIVATE_COMPANY",
          country: "IN",
          currency: "INR",
          timezone: "Asia/Kolkata",
          strictKycRequired: true,
          panNumber: validPan,
          aadhaarNumber: "234567890120", // Invalid Verhoeff or bad check digit
          gstin: validGstin,
          bankAccountNumber: "50200012345678",
          bankIfscCode: "HDFC0000123",
          bankAccountHolderName: "Aurelia Couture Pvt Ltd",
          bankName: "HDFC Bank",
        },
        ownerToken
      )
    );
    // Ensure we check strictly when invalid Verhoeff is sent
    const wrongDigit = String((Number(validAadhaar.slice(-1)) + 3) % 10);
    const badVerhoeffRes = await putOnboarding(
      jsonReq(
        "http://localhost/api/v1/onboarding",
        "PUT",
        {
          name: "Aurelia Couture India",
          businessStructure: "PRIVATE_COMPANY",
          country: "IN",
          currency: "INR",
          timezone: "Asia/Kolkata",
          strictKycRequired: true,
          panNumber: validPan,
          aadhaarNumber: `${validAadhaar11}${wrongDigit}`,
          gstin: validGstin,
          bankAccountNumber: "50200012345678",
          bankIfscCode: "HDFC0000123",
          bankAccountHolderName: "Aurelia Couture Pvt Ltd",
          bankName: "HDFC Bank",
        },
        ownerToken
      )
    );
    expect(badVerhoeffRes.status).toBe(400);
    void badRes;

    const okRes = await putOnboarding(
      jsonReq(
        "http://localhost/api/v1/onboarding",
        "PUT",
        {
          name: "Aurelia Couture India",
          businessStructure: "PRIVATE_COMPANY",
          country: "IN",
          currency: "INR",
          timezone: "Asia/Kolkata",
          strictKycRequired: true,
          panNumber: validPan,
          aadhaarNumber: validAadhaar,
          gstin: validGstin,
          bankAccountNumber: "50200012345678",
          bankIfscCode: "HDFC0000123",
          bankAccountHolderName: "Aurelia Couture Pvt Ltd",
          bankName: "HDFC Bank",
          bankBranch: "Kala Ghoda, Mumbai",
        },
        ownerToken
      )
    );
    expect(okRes.status).toBe(200);

    const getRes = await getOnboarding(
      jsonReq("http://localhost/api/v1/onboarding", "GET", undefined, ownerToken)
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    const kyc = getJson.organization.address?.kycProfile;
    expect(kyc.pan).toBe(validPan);
    expect(kyc.gstin).toBe(validGstin);
    expect(kyc.aadhaarMasked).toBe(`XXXX-XXXX-${validAadhaar.slice(-4)}`);
    // Raw encrypted Aadhaar ciphertext must never be leaked via GET
    expect(kyc.aadhaarEncrypted).toBeUndefined();
  });

  it("verifies RBI IFSC directory + RazorpayX Penny-Drop holder name and exposes trust badges on public /pay/[shortCode]", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("https://ifsc.razorpay.com/")) {
        return new Response(
          JSON.stringify({
            IFSC: "HDFC0000123",
            BANK: "HDFC Bank",
            BRANCH: "Fort Kala Ghoda",
            CITY: "Mumbai",
            DISTRICT: "Mumbai",
            STATE: "Maharashtra",
            ADDRESS: "Kala Ghoda, Mumbai",
            MICR: "400240002",
            NEFT: true,
            IMPS: true,
            RTGS: true,
            UPI: true,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url === "https://api.razorpay.com/v1/fund_accounts/validations") {
        return new Response(
          JSON.stringify({
            status: "completed",
            results: {
              account_status: "active",
              registered_name: "AURELIA COUTURE PRIVATE LIMITED",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`Unexpected external fetch: ${url}`);
    });

    const verifyRes = await verifyBankAccount(
      jsonReq(
        "http://localhost/api/v1/kyc/verify-bank-account",
        "POST",
        {
          accountNumber: "50200012345678",
          ifscCode: "HDFC0000123",
          expectedHolderName: "Aurelia Couture Pvt Ltd",
          razorpayxAccountNumber: "23232300112233",
        },
        ownerToken
      )
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = await verifyRes.json();
    expect(verifyJson.ifscVerified).toBe(true);
    expect(verifyJson.pennyDropVerified).toBe(true);
    expect(verifyJson.bankDetails.bank).toBe("HDFC Bank");
    expect(verifyJson.bankDetails.branch).toBe("Fort Kala Ghoda");
    expect(verifyJson.registeredName).toBe("AURELIA COUTURE PRIVATE LIMITED");
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Save verified details into receiving-accounts (and confirm bad INR IFSC is blocked)
    const badBankRes = await putReceivingAccounts(
      jsonReq(
        "http://localhost/api/v1/receiving-accounts",
        "PUT",
        {
          bankTransferEnabled: true,
          bankName: "HDFC Bank",
          accountHolderName: "AURELIA COUTURE PRIVATE LIMITED",
          accountNumber: "50200012345678",
          ifscOrRoutingCode: "BADIFSC",
          bankCurrency: "INR",
        },
        ownerToken
      )
    );
    expect(badBankRes.status).toBe(400);

    const saveBankRes = await putReceivingAccounts(
      jsonReq(
        "http://localhost/api/v1/receiving-accounts",
        "PUT",
        {
          bankTransferEnabled: true,
          bankName: "HDFC Bank",
          bankBranch: "Fort Kala Ghoda, Mumbai",
          accountHolderName: "AURELIA COUTURE PRIVATE LIMITED",
          accountNumber: "50200012345678",
          ifscOrRoutingCode: "HDFC0000123",
          ifscVerified: true,
          pennyDropVerifiedName: "AURELIA COUTURE PRIVATE LIMITED",
          bankCurrency: "INR",
        },
        ownerToken
      )
    );
    expect(saveBankRes.status).toBe(200);

    const pubRes = await getPublicPayLink(
      new NextRequest(`http://localhost/api/pay/${shortCode}`),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json();
    expect(pubJson.paymentLink.receivingChannels.bankTransfer.ifscVerified).toBe(true);
    expect(pubJson.paymentLink.receivingChannels.bankTransfer.pennyDropVerifiedName).toBe(
      "AURELIA COUTURE PRIVATE LIMITED"
    );
    expect(pubJson.paymentLink.receivingChannels.bankTransfer.bankBranch).toBe(
      "Fort Kala Ghoda, Mumbai"
    );
  });
});
