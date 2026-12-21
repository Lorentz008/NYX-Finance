import type { NotificationType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendTransactionalEmail } from "@/lib/email";

export interface NotificationEventCatalogItem {
  eventType: string;
  label: string;
  description: string;
  defaultInApp: boolean;
  defaultEmail: boolean;
  defaultPush: boolean;
}

export const NOTIFICATION_EVENTS: NotificationEventCatalogItem[] = [
  {
    eventType: "PAYMENT_CAPTURED",
    label: "Payment Captured",
    description: "Triggered when a customer payment is verified and captured.",
    defaultInApp: true,
    defaultEmail: false,
    defaultPush: true,
  },
  {
    eventType: "PAYMENT_FAILED",
    label: "Payment Failed",
    description: "Alert when a checkout attempt or payment fails.",
    defaultInApp: true,
    defaultEmail: true,
    defaultPush: true,
  },
  {
    eventType: "REFUND_PROCESSED",
    label: "Refund Processed",
    description: "Notification when a full or partial refund is processed.",
    defaultInApp: true,
    defaultEmail: true,
    defaultPush: true,
  },
  {
    eventType: "PAYMENT_LINK_PAID",
    label: "Payment Link Paid",
    description: "Triggered when a shared payment link completes payment.",
    defaultInApp: true,
    defaultEmail: true,
    defaultPush: true,
  },
  {
    eventType: "QR_PAYMENT_RECEIVED",
    label: "QR Payment Received",
    description: "Triggered when a provider confirms payment against a QR code.",
    defaultInApp: true,
    defaultEmail: false,
    defaultPush: true,
  },
  {
    eventType: "INVOICE_OVERDUE",
    label: "Invoice Overdue",
    description: "Alert when an issued invoice crosses its due date unpaid.",
    defaultInApp: true,
    defaultEmail: true,
    defaultPush: true,
  },
  {
    eventType: "SETTLEMENT_INITIATED",
    label: "Settlement Update",
    description: "Provider payout/settlement batch status changes.",
    defaultInApp: true,
    defaultEmail: true,
    defaultPush: false,
  },
  {
    eventType: "RECONCILIATION_DISCREPANCY",
    label: "Reconciliation Discrepancy",
    description: "Flagged when mismatched amounts, missing settlements, or duplicates are detected.",
    defaultInApp: true,
    defaultEmail: true,
    defaultPush: true,
  },
  {
    eventType: "INTEGRATION_DISCONNECTED",
    label: "Integration Disconnected",
    description: "Alert when a connected Stripe or Razorpay credential fails or disconnects.",
    defaultInApp: true,
    defaultEmail: true,
    defaultPush: true,
  },
];

const EVENT_DEFAULTS_MAP = new Map(
  NOTIFICATION_EVENTS.map((item) => [item.eventType, item])
);

export interface ResolvedPreference {
  eventType: string;
  label: string;
  description: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  pushEnabled: boolean;
}

/**
 * Strips monetary figures and currency codes from lock-screen push notification
 * bodies so sensitive revenue/payment balances are not leaked over push relays.
 */
export function sanitizePushBody(message: string): string {
  const scrubbed = message
    .replace(
      /(?:[₹$€£¥]|INR|USD|EUR|GBP|CAD|AUD|SGD|AED|JPY)\s*[\d,]+(?:\.\d+)?/gi,
      "[amount hidden]"
    )
    .replace(/[\d,]+(?:\.\d+)?\s*(?:INR|USD|EUR|GBP|CAD|AUD|SGD|AED|JPY)/gi, "[amount hidden]");
  return scrubbed.length > 160 ? `${scrubbed.slice(0, 157)}...` : scrubbed;
}

export async function getUserNotificationPreferences(
  organizationId: string,
  userId: string
): Promise<ResolvedPreference[]> {
  const rows = await prisma.notificationPreference.findMany({
    where: { organizationId, userId },
  });
  const byEvent = new Map(rows.map((r) => [r.eventType, r]));

  return NOTIFICATION_EVENTS.map((item) => {
    const saved = byEvent.get(item.eventType);
    return {
      eventType: item.eventType,
      label: item.label,
      description: item.description,
      inAppEnabled: saved ? saved.inAppEnabled : item.defaultInApp,
      emailEnabled: saved ? saved.emailEnabled : item.defaultEmail,
      pushEnabled: saved ? saved.pushEnabled : item.defaultPush,
    };
  });
}

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export type PushSenderFn = (messages: ExpoPushMessage[]) => Promise<void>;

async function defaultExpoPushSender(messages: ExpoPushMessage[]) {
  if (messages.length === 0) return;
  if (process.env.ENABLE_EXPO_PUSH !== "true") {
    return;
  }
  await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(messages),
  }).catch(() => undefined);
}

export async function dispatchNotification(params: {
  organizationId: string;
  eventType: string;
  title: string;
  message: string;
  type?: NotificationType;
  link?: string | null;
  pushTitle?: string;
  pushBody?: string;
  pushSender?: PushSenderFn;
}) {
  const defaults = EVENT_DEFAULTS_MAP.get(params.eventType) ?? {
    defaultInApp: true,
    defaultEmail: false,
    defaultPush: false,
  };

  const [members, prefs, deviceTokens] = await Promise.all([
    prisma.organizationMember.findMany({
      where: {
        organizationId: params.organizationId,
        status: "ACTIVE",
        userId: { not: null },
      },
      include: {
        user: { select: { id: true, email: true, name: true } },
      },
    }),
    prisma.notificationPreference.findMany({
      where: {
        organizationId: params.organizationId,
        eventType: params.eventType,
      },
    }),
    prisma.pushDeviceToken.findMany({
      where: {
        organizationId: params.organizationId,
        active: true,
      },
    }),
  ]);

  const prefByUser = new Map(prefs.map((p) => [p.userId, p]));
  const inAppUserIds: string[] = [];
  const emailRecipients: string[] = [];
  const pushUserIds = new Set<string>();

  for (const member of members) {
    if (!member.userId || !member.user) continue;
    const pref = prefByUser.get(member.userId);
    const inAppEnabled = pref ? pref.inAppEnabled : defaults.defaultInApp;
    const emailEnabled = pref ? pref.emailEnabled : defaults.defaultEmail;
    const pushEnabled = pref ? pref.pushEnabled : defaults.defaultPush;

    if (inAppEnabled) inAppUserIds.push(member.userId);
    if (emailEnabled && member.user.email) emailRecipients.push(member.user.email);
    if (pushEnabled) pushUserIds.add(member.userId);
  }

  let inAppCount = 0;
  if (inAppUserIds.length > 0) {
    await prisma.notification.createMany({
      data: inAppUserIds.map((uid) => ({
        organizationId: params.organizationId,
        userId: uid,
        eventType: params.eventType,
        channel: "IN_APP",
        title: params.title,
        message: params.message,
        type: params.type ?? "INFO",
        link: params.link ?? null,
      })),
    });
    inAppCount = inAppUserIds.length;
  } else if (members.length === 0 && defaults.defaultInApp) {
    await prisma.notification.create({
      data: {
        organizationId: params.organizationId,
        eventType: params.eventType,
        channel: "IN_APP",
        title: params.title,
        message: params.message,
        type: params.type ?? "INFO",
        link: params.link ?? null,
      },
    });
    inAppCount = 1;
  }

  let emailsSent = 0;
  for (const email of emailRecipients) {
    try {
      await sendTransactionalEmail({
        to: email,
        subject: `[NYX Finance] ${params.title}`,
        html: `<p><strong>${params.title}</strong></p><p>${params.message}</p>`,
      });
      emailsSent += 1;
    } catch {
      // Non-fatal: email failure must never break transaction/webhook workflows
    }
  }

  const pushTargets = deviceTokens.filter((d) => pushUserIds.has(d.userId));
  const safeBody = params.pushBody
    ? sanitizePushBody(params.pushBody)
    : sanitizePushBody(params.message);

  const pushPayloads: ExpoPushMessage[] = pushTargets.map((device) => ({
    to: device.token,
    title: params.pushTitle || params.title,
    body: safeBody,
    data: {
      eventType: params.eventType,
      ...(params.link ? { link: params.link } : {}),
    },
  }));

  if (pushPayloads.length > 0) {
    const sender = params.pushSender ?? defaultExpoPushSender;
    await sender(pushPayloads);
  }

  return {
    inAppCount,
    emailsSent,
    pushQueuedCount: pushPayloads.length,
    pushPayloads,
  };
}
