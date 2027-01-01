import { z } from "zod";

export const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Currency must be a valid 3-letter ISO-4217 code.");

export const businessStructureSchema = z.enum([
  "SOLE_PROPRIETORSHIP",
  "INDIVIDUAL",
  "PARTNERSHIP",
  "PRIVATE_COMPANY",
  "PUBLIC_COMPANY",
  "OTHER",
]);

export const onboardingSchema = z.object({
  name: z.string().trim().min(2, "Business name must be at least 2 characters.").max(120),
  legalName: z.string().trim().max(160).optional().or(z.literal("")),
  businessStructure: businessStructureSchema,
  businessType: z.string().trim().min(2).max(80).optional(),
  industry: z.string().trim().max(80).optional().or(z.literal("")),
  country: z.string().trim().toUpperCase().min(2).max(4),
  currency: currencyCodeSchema,
  timezone: z.string().trim().min(2).max(64),
  website: z.string().trim().max(240).optional().or(z.literal("")),
  supportEmail: z.string().trim().email("Enter a valid support email.").optional().or(z.literal("")),
  phone: z.string().trim().max(32).optional().or(z.literal("")),
  address: z
    .object({
      line1: z.string().trim().max(160).optional().or(z.literal("")),
      line2: z.string().trim().max(160).optional().or(z.literal("")),
      city: z.string().trim().max(80).optional().or(z.literal("")),
      state: z.string().trim().max(80).optional().or(z.literal("")),
      postalCode: z.string().trim().max(24).optional().or(z.literal("")),
    })
    .optional(),
  taxIdLabel: z.string().trim().max(40).optional().or(z.literal("")),
  taxIdValue: z.string().trim().max(64).optional().or(z.literal("")),
  preferredProviders: z.array(z.enum(["razorpay", "stripe", "csv", "paypal"])).optional(),
  strictKycRequired: z.boolean().optional().default(false),
  panNumber: z.string().trim().max(16).optional().or(z.literal("")),
  gstin: z.string().trim().max(24).optional().or(z.literal("")),
  aadhaarNumber: z.string().trim().max(24).optional().or(z.literal("")),
  bankAccountHolderName: z.string().trim().max(120).optional().or(z.literal("")),
  bankName: z.string().trim().max(120).optional().or(z.literal("")),
  bankBranch: z.string().trim().max(140).optional().or(z.literal("")),
  bankAccountNumber: z.string().trim().max(24).optional().or(z.literal("")),
  bankIfscCode: z.string().trim().max(16).optional().or(z.literal("")),
});

export const mobileLoginSchema = z.object({
  email: z.string().trim().email("Valid email is required."),
  password: z.string().min(6, "Password must be at least 6 characters."),
  deviceName: z.string().trim().max(100).optional(),
  platform: z.enum(["ios", "android", "web"]).optional(),
});

export const mobileRefreshSchema = z.object({
  refreshToken: z.string().min(20),
});

export type OnboardingInput = z.infer<typeof onboardingSchema>;
export type MobileLoginInput = z.infer<typeof mobileLoginSchema>;
