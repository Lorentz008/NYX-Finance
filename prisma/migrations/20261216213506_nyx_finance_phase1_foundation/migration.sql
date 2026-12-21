-- CreateEnum
CREATE TYPE "BusinessStructure" AS ENUM ('SOLE_PROPRIETORSHIP', 'INDIVIDUAL', 'PARTNERSHIP', 'PRIVATE_COMPANY', 'PUBLIC_COMPANY', 'OTHER');

-- CreateEnum
CREATE TYPE "ProviderType" AS ENUM ('MOCK', 'RAZORPAY', 'STRIPE', 'CSV', 'PAYPAL');

-- CreateEnum
CREATE TYPE "ProviderConnectionStatus" AS ENUM ('CONNECTED', 'PENDING', 'DISCONNECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "QrCodeType" AS ENUM ('STATIC', 'DYNAMIC', 'FIXED_AMOUNT', 'CUSTOMER_SPECIFIC', 'INVOICE_LINKED', 'ORDER_LINKED');

-- CreateEnum
CREATE TYPE "QrUsageMode" AS ENUM ('SINGLE_USE', 'MULTIPLE_USE');

-- CreateEnum
CREATE TYPE "QrCodeStatus" AS ENUM ('ACTIVE', 'PAID', 'CLOSED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ExternalTxType" AS ENUM ('PAYMENT', 'REFUND', 'ADJUSTMENT', 'FEE', 'CHARGEBACK');

-- CreateEnum
CREATE TYPE "ExternalTxStatus" AS ENUM ('CREATED', 'PENDING', 'PROCESSING', 'SUCCESSFUL', 'FAILED', 'CANCELLED', 'EXPIRED', 'PARTIALLY_PAID', 'REFUNDED', 'PARTIALLY_REFUNDED');

-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('UNRECONCILED', 'MATCHED', 'PARTIALLY_MATCHED', 'DISCREPANCY', 'UNDER_REVIEW', 'IGNORED');

-- CreateEnum
CREATE TYPE "SettlementStage" AS ENUM ('PROVIDER_RECEIVED', 'PROVIDER_CAPTURED', 'SETTLEMENT_INITIATED', 'SETTLEMENT_COMPLETED', 'BANK_VERIFIED');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('SALARIES', 'MARKETING', 'SOFTWARE', 'RENT', 'UTILITIES', 'TRAVEL', 'EQUIPMENT', 'OPERATIONS', 'OTHER');

-- CreateEnum
CREATE TYPE "ExpenseSourceType" AS ENUM ('MANUAL', 'CSV_IMPORT');

-- CreateEnum
CREATE TYPE "ImportDomain" AS ENUM ('TRANSACTIONS', 'SETTLEMENTS', 'PAYOUTS', 'REFUNDS', 'EXPENSES', 'BANK_STATEMENTS');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('PENDING', 'PREVIEWED', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "PlanTier" AS ENUM ('FREE', 'STARTER', 'GROWTH', 'BUSINESS');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "MemberRole" ADD VALUE 'FINANCE_MANAGER';
ALTER TYPE "MemberRole" ADD VALUE 'ACCOUNTANT';
ALTER TYPE "MemberRole" ADD VALUE 'SALES';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "billingAddress" JSONB,
ADD COLUMN     "externalRefs" JSONB,
ADD COLUMN     "shippingAddress" JSONB,
ADD COLUMN     "taxCountry" TEXT,
ADD COLUMN     "taxId" TEXT;

-- AlterTable
ALTER TABLE "IncomingProviderEvent" ADD COLUMN     "organizationId" TEXT,
ADD COLUMN     "providerConnectionId" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "amountPaidMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "billingSnapshot" JSONB,
ADD COLUMN     "discountMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "invoiceStatus" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "issueDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "paymentLinkId" TEXT,
ADD COLUMN     "paymentTerms" TEXT,
ADD COLUMN     "qrCodeId" TEXT,
ADD COLUMN     "subtotalMinor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "taxConfig" JSONB,
ALTER COLUMN "currency" SET DEFAULT 'USD',
ALTER COLUMN "periodStart" DROP NOT NULL,
ALTER COLUMN "periodEnd" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'IN_APP',
ADD COLUMN     "eventType" TEXT;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "address" JSONB,
ADD COLUMN     "businessStructure" "BusinessStructure" NOT NULL DEFAULT 'PRIVATE_COMPANY',
ADD COLUMN     "defaultLocale" TEXT NOT NULL DEFAULT 'en-US',
ADD COLUMN     "industry" TEXT,
ADD COLUMN     "legalName" TEXT,
ADD COLUMN     "onboardingCompletedAt" TIMESTAMP(3),
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "planTier" "PlanTier" NOT NULL DEFAULT 'FREE',
ADD COLUMN     "preferredProviders" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "taxIdLabel" TEXT,
ADD COLUMN     "taxIdValue" TEXT,
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'UTC',
ALTER COLUMN "country" SET DEFAULT 'US',
ALTER COLUMN "currency" SET DEFAULT 'USD';

-- AlterTable
ALTER TABLE "OrganizationMember" ADD COLUMN     "customPermissions" JSONB;

-- AlterTable
ALTER TABLE "PaymentLink" ADD COLUMN     "invoiceId" TEXT,
ADD COLUMN     "mode" "EnvironmentMode" NOT NULL DEFAULT 'TEST',
ADD COLUMN     "provider" TEXT NOT NULL DEFAULT 'mock',
ADD COLUMN     "providerConnectionId" TEXT,
ADD COLUMN     "providerLinkId" TEXT,
ADD COLUMN     "providerUrl" TEXT,
ADD COLUMN     "qrCodeId" TEXT,
ADD COLUMN     "referenceId" TEXT;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "mode" "EnvironmentMode" NOT NULL DEFAULT 'TEST',
ADD COLUMN     "provider" TEXT NOT NULL DEFAULT 'mock',
ADD COLUMN     "providerConnectionId" TEXT,
ADD COLUMN     "providerSubscriptionId" TEXT;

-- AlterTable
ALTER TABLE "SubscriptionPlan" ADD COLUMN     "mode" "EnvironmentMode" NOT NULL DEFAULT 'TEST',
ADD COLUMN     "provider" TEXT NOT NULL DEFAULT 'mock',
ADD COLUMN     "providerConnectionId" TEXT,
ADD COLUMN     "providerPlanId" TEXT;

-- AlterTable
ALTER TABLE "Webhook" ADD COLUMN     "signingSecretEncrypted" TEXT;

-- CreateTable
CREATE TABLE "MobileSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "deviceName" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'mobile',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MobileSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushDeviceToken" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PushDeviceToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "inAppEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailEnabled" BOOLEAN NOT NULL DEFAULT true,
    "pushEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderConnection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" "ProviderType" NOT NULL,
    "displayName" TEXT NOT NULL,
    "mode" "EnvironmentMode" NOT NULL DEFAULT 'TEST',
    "providerAccountId" TEXT,
    "encryptedCredentials" TEXT,
    "webhookSecretEncrypted" TEXT,
    "capabilities" JSONB NOT NULL,
    "connectionStatus" "ProviderConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "lastSyncedAt" TIMESTAMP(3),
    "lastSyncAttemptAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncCursor" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "providerConnectionId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "cursor" TEXT,
    "lastSyncedRecordAt" TIMESTAMP(3),
    "lastSuccessfulSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncCursor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QRCode" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "providerConnectionId" TEXT,
    "customerId" TEXT,
    "invoiceId" TEXT,
    "orderId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "providerQrId" TEXT,
    "qrType" "QrCodeType" NOT NULL DEFAULT 'DYNAMIC',
    "usageMode" "QrUsageMode" NOT NULL DEFAULT 'SINGLE_USE',
    "mode" "EnvironmentMode" NOT NULL DEFAULT 'TEST',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "referenceId" TEXT,
    "amountMinor" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "QrCodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "qrImageUrl" TEXT,
    "qrPayload" TEXT,
    "providerShortUrl" TEXT,
    "expiresAt" TIMESTAMP(3),
    "isSimulated" BOOLEAN NOT NULL DEFAULT true,
    "rawData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QRCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "providerConnectionId" TEXT,
    "customerId" TEXT,
    "invoiceId" TEXT,
    "provider" TEXT NOT NULL,
    "providerSessionId" TEXT,
    "checkoutUrl" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "ExternalTxStatus" NOT NULL DEFAULT 'CREATED',
    "description" TEXT,
    "mode" "EnvironmentMode" NOT NULL DEFAULT 'TEST',
    "isSimulated" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sku" TEXT,
    "type" TEXT NOT NULL DEFAULT 'SERVICE',
    "unitPriceMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "taxRateBps" INTEGER NOT NULL DEFAULT 0,
    "taxCode" TEXT,
    "imageUrl" TEXT,
    "inventoryQuantity" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceItem" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "productId" TEXT,
    "description" TEXT NOT NULL,
    "quantityMilli" INTEGER NOT NULL DEFAULT 1000,
    "unitPriceMinor" INTEGER NOT NULL,
    "discountMinor" INTEGER NOT NULL DEFAULT 0,
    "taxRateBps" INTEGER NOT NULL DEFAULT 0,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "lineTotalMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoicePayment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "paymentId" TEXT,
    "externalTransactionId" TEXT,
    "allocatedMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "note" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoicePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportedFile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "providerConnectionId" TEXT,
    "importDomain" "ImportDomain" NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileHash" TEXT NOT NULL,
    "importStatus" "ImportStatus" NOT NULL DEFAULT 'PENDING',
    "columnMapping" JSONB,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "successfulRows" INTEGER NOT NULL DEFAULT 0,
    "duplicateRows" INTEGER NOT NULL DEFAULT 0,
    "failedRows" INTEGER NOT NULL DEFAULT 0,
    "errorReport" JSONB,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportedFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalTransaction" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "providerConnectionId" TEXT,
    "importedFileId" TEXT,
    "customerId" TEXT,
    "paymentLinkId" TEXT,
    "qrCodeId" TEXT,
    "invoiceId" TEXT,
    "provider" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'API_SYNC',
    "externalTransactionId" TEXT NOT NULL,
    "externalPaymentId" TEXT,
    "externalOrderId" TEXT,
    "externalPayoutRef" TEXT,
    "transactionType" "ExternalTxType" NOT NULL DEFAULT 'PAYMENT',
    "paymentMethod" TEXT NOT NULL DEFAULT 'OTHER',
    "grossAmountMinor" INTEGER NOT NULL,
    "feeMinor" INTEGER NOT NULL DEFAULT 0,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "netAmountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "currencyDecimals" INTEGER NOT NULL DEFAULT 2,
    "convertedAmountMinor" INTEGER,
    "convertedCurrency" TEXT,
    "fxRateMicros" INTEGER,
    "fxTimestamp" TIMESTAMP(3),
    "fxSource" TEXT,
    "status" "ExternalTxStatus" NOT NULL DEFAULT 'SUCCESSFUL',
    "transactionDate" TIMESTAMP(3) NOT NULL,
    "reconciliationStatus" "ReconciliationStatus" NOT NULL DEFAULT 'UNRECONCILED',
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,
    "rawData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalPayout" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "providerConnectionId" TEXT,
    "importedFileId" TEXT,
    "provider" TEXT NOT NULL,
    "externalPayoutId" TEXT NOT NULL,
    "grossAmountMinor" INTEGER NOT NULL,
    "feeMinor" INTEGER NOT NULL DEFAULT 0,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "refundDeductionMinor" INTEGER NOT NULL DEFAULT 0,
    "adjustmentMinor" INTEGER NOT NULL DEFAULT 0,
    "netAmountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "currencyDecimals" INTEGER NOT NULL DEFAULT 2,
    "payoutStatus" TEXT NOT NULL DEFAULT 'INITIATED',
    "settlementStage" "SettlementStage" NOT NULL DEFAULT 'SETTLEMENT_INITIATED',
    "initiatedAt" TIMESTAMP(3),
    "expectedArrivalDate" TIMESTAMP(3),
    "actualArrivalDate" TIMESTAMP(3),
    "bankVerifiedAt" TIMESTAMP(3),
    "bankReference" TEXT,
    "reconciliationStatus" "ReconciliationStatus" NOT NULL DEFAULT 'UNRECONCILED',
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,
    "rawData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "rulesVersion" TEXT NOT NULL DEFAULT 'v1',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "totalTransactions" INTEGER NOT NULL DEFAULT 0,
    "matchedCount" INTEGER NOT NULL DEFAULT 0,
    "partialCount" INTEGER NOT NULL DEFAULT 0,
    "unmatchedCount" INTEGER NOT NULL DEFAULT 0,
    "discrepancyCount" INTEGER NOT NULL DEFAULT 0,
    "triggeredById" TEXT,

    CONSTRAINT "ReconciliationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationMatch" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "reconciliationRunId" TEXT NOT NULL,
    "externalTransactionId" TEXT NOT NULL,
    "externalPayoutId" TEXT,
    "matchStatus" "ReconciliationStatus" NOT NULL,
    "matchStage" TEXT NOT NULL,
    "matchConfidence" INTEGER NOT NULL DEFAULT 0,
    "matchReason" TEXT NOT NULL,
    "differenceMinor" INTEGER NOT NULL DEFAULT 0,
    "discrepancyType" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReconciliationMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "importedFileId" TEXT,
    "vendor" TEXT NOT NULL,
    "category" "ExpenseCategory" NOT NULL DEFAULT 'OTHER',
    "amountMinor" INTEGER NOT NULL,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "expenseDate" TIMESTAMP(3) NOT NULL,
    "paymentMethod" TEXT,
    "description" TEXT,
    "sourceType" "ExpenseSourceType" NOT NULL DEFAULT 'MANUAL',
    "isRecurring" BOOLEAN NOT NULL DEFAULT false,
    "recurringInterval" "BillingInterval",
    "nextOccurrenceAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseAttachment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "expenseId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationSubscription" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "planTier" "PlanTier" NOT NULL DEFAULT 'FREE',
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'TRIALING',
    "stripeCustomerId" TEXT,
    "stripeSubscriptionId" TEXT,
    "trialEndsAt" TIMESTAMP(3),
    "currentPeriodStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageRecord" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "periodKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UsageRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MobileSession_refreshTokenHash_key" ON "MobileSession"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "MobileSession_userId_revokedAt_idx" ON "MobileSession"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "MobileSession_organizationId_idx" ON "MobileSession"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "PushDeviceToken_token_key" ON "PushDeviceToken"("token");

-- CreateIndex
CREATE INDEX "PushDeviceToken_organizationId_userId_active_idx" ON "PushDeviceToken"("organizationId", "userId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationPreference_organizationId_userId_eventType_key" ON "NotificationPreference"("organizationId", "userId", "eventType");

-- CreateIndex
CREATE INDEX "ProviderConnection_organizationId_provider_mode_idx" ON "ProviderConnection"("organizationId", "provider", "mode");

-- CreateIndex
CREATE INDEX "ProviderConnection_organizationId_connectionStatus_idx" ON "ProviderConnection"("organizationId", "connectionStatus");

-- CreateIndex
CREATE INDEX "SyncCursor_organizationId_idx" ON "SyncCursor"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "SyncCursor_providerConnectionId_resourceType_key" ON "SyncCursor"("providerConnectionId", "resourceType");

-- CreateIndex
CREATE INDEX "QRCode_organizationId_status_idx" ON "QRCode"("organizationId", "status");

-- CreateIndex
CREATE INDEX "QRCode_organizationId_createdAt_idx" ON "QRCode"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentRequest_organizationId_status_idx" ON "PaymentRequest"("organizationId", "status");

-- CreateIndex
CREATE INDEX "PaymentRequest_organizationId_createdAt_idx" ON "PaymentRequest"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "Product_organizationId_active_idx" ON "Product"("organizationId", "active");

-- CreateIndex
CREATE INDEX "Product_organizationId_createdAt_idx" ON "Product"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "InvoiceItem_organizationId_invoiceId_idx" ON "InvoiceItem"("organizationId", "invoiceId");

-- CreateIndex
CREATE INDEX "InvoicePayment_organizationId_invoiceId_idx" ON "InvoicePayment"("organizationId", "invoiceId");

-- CreateIndex
CREATE INDEX "ImportedFile_organizationId_createdAt_idx" ON "ImportedFile"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "ImportedFile_organizationId_fileHash_idx" ON "ImportedFile"("organizationId", "fileHash");

-- CreateIndex
CREATE INDEX "ExternalTransaction_organizationId_transactionDate_idx" ON "ExternalTransaction"("organizationId", "transactionDate");

-- CreateIndex
CREATE INDEX "ExternalTransaction_organizationId_status_idx" ON "ExternalTransaction"("organizationId", "status");

-- CreateIndex
CREATE INDEX "ExternalTransaction_organizationId_reconciliationStatus_idx" ON "ExternalTransaction"("organizationId", "reconciliationStatus");

-- CreateIndex
CREATE INDEX "ExternalTransaction_externalPayoutRef_idx" ON "ExternalTransaction"("externalPayoutRef");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalTransaction_organizationId_provider_externalTransac_key" ON "ExternalTransaction"("organizationId", "provider", "externalTransactionId");

-- CreateIndex
CREATE INDEX "ExternalPayout_organizationId_reconciliationStatus_idx" ON "ExternalPayout"("organizationId", "reconciliationStatus");

-- CreateIndex
CREATE INDEX "ExternalPayout_organizationId_createdAt_idx" ON "ExternalPayout"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalPayout_organizationId_provider_externalPayoutId_key" ON "ExternalPayout"("organizationId", "provider", "externalPayoutId");

-- CreateIndex
CREATE INDEX "ReconciliationRun_organizationId_startedAt_idx" ON "ReconciliationRun"("organizationId", "startedAt");

-- CreateIndex
CREATE INDEX "ReconciliationMatch_organizationId_matchStatus_idx" ON "ReconciliationMatch"("organizationId", "matchStatus");

-- CreateIndex
CREATE INDEX "ReconciliationMatch_reconciliationRunId_idx" ON "ReconciliationMatch"("reconciliationRunId");

-- CreateIndex
CREATE INDEX "ReconciliationMatch_externalTransactionId_idx" ON "ReconciliationMatch"("externalTransactionId");

-- CreateIndex
CREATE INDEX "ReconciliationMatch_externalPayoutId_idx" ON "ReconciliationMatch"("externalPayoutId");

-- CreateIndex
CREATE INDEX "Expense_organizationId_expenseDate_idx" ON "Expense"("organizationId", "expenseDate");

-- CreateIndex
CREATE INDEX "Expense_organizationId_category_idx" ON "Expense"("organizationId", "category");

-- CreateIndex
CREATE INDEX "ExpenseAttachment_organizationId_expenseId_idx" ON "ExpenseAttachment"("organizationId", "expenseId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationSubscription_organizationId_key" ON "OrganizationSubscription"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "UsageRecord_organizationId_metric_periodKey_key" ON "UsageRecord"("organizationId", "metric", "periodKey");

-- CreateIndex
CREATE INDEX "IncomingProviderEvent_organizationId_provider_processedAt_idx" ON "IncomingProviderEvent"("organizationId", "provider", "processedAt");

-- CreateIndex
CREATE INDEX "Invoice_organizationId_invoiceStatus_idx" ON "Invoice"("organizationId", "invoiceStatus");

-- AddForeignKey
ALTER TABLE "PaymentLink" ADD CONSTRAINT "PaymentLink_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionPlan" ADD CONSTRAINT "SubscriptionPlan_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobileSession" ADD CONSTRAINT "MobileSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobileSession" ADD CONSTRAINT "MobileSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDeviceToken" ADD CONSTRAINT "PushDeviceToken_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDeviceToken" ADD CONSTRAINT "PushDeviceToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderConnection" ADD CONSTRAINT "ProviderConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncCursor" ADD CONSTRAINT "SyncCursor_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncCursor" ADD CONSTRAINT "SyncCursor_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QRCode" ADD CONSTRAINT "QRCode_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QRCode" ADD CONSTRAINT "QRCode_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QRCode" ADD CONSTRAINT "QRCode_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QRCode" ADD CONSTRAINT "QRCode_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_externalTransactionId_fkey" FOREIGN KEY ("externalTransactionId") REFERENCES "ExternalTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportedFile" ADD CONSTRAINT "ImportedFile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportedFile" ADD CONSTRAINT "ImportedFile_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalTransaction" ADD CONSTRAINT "ExternalTransaction_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalTransaction" ADD CONSTRAINT "ExternalTransaction_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalTransaction" ADD CONSTRAINT "ExternalTransaction_importedFileId_fkey" FOREIGN KEY ("importedFileId") REFERENCES "ImportedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalTransaction" ADD CONSTRAINT "ExternalTransaction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalTransaction" ADD CONSTRAINT "ExternalTransaction_paymentLinkId_fkey" FOREIGN KEY ("paymentLinkId") REFERENCES "PaymentLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalTransaction" ADD CONSTRAINT "ExternalTransaction_qrCodeId_fkey" FOREIGN KEY ("qrCodeId") REFERENCES "QRCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalTransaction" ADD CONSTRAINT "ExternalTransaction_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalPayout" ADD CONSTRAINT "ExternalPayout_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalPayout" ADD CONSTRAINT "ExternalPayout_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalPayout" ADD CONSTRAINT "ExternalPayout_importedFileId_fkey" FOREIGN KEY ("importedFileId") REFERENCES "ImportedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationRun" ADD CONSTRAINT "ReconciliationRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationMatch" ADD CONSTRAINT "ReconciliationMatch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationMatch" ADD CONSTRAINT "ReconciliationMatch_reconciliationRunId_fkey" FOREIGN KEY ("reconciliationRunId") REFERENCES "ReconciliationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationMatch" ADD CONSTRAINT "ReconciliationMatch_externalTransactionId_fkey" FOREIGN KEY ("externalTransactionId") REFERENCES "ExternalTransaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationMatch" ADD CONSTRAINT "ReconciliationMatch_externalPayoutId_fkey" FOREIGN KEY ("externalPayoutId") REFERENCES "ExternalPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_importedFileId_fkey" FOREIGN KEY ("importedFileId") REFERENCES "ImportedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseAttachment" ADD CONSTRAINT "ExpenseAttachment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseAttachment" ADD CONSTRAINT "ExpenseAttachment_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationSubscription" ADD CONSTRAINT "OrganizationSubscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageRecord" ADD CONSTRAINT "UsageRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
