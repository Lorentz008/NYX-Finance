import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import {
  getUserNotificationPreferences,
  NOTIFICATION_EVENTS,
} from "@/lib/notifications/dispatch";

const VALID_EVENT_TYPES = new Set(NOTIFICATION_EVENTS.map((e) => e.eventType));

const updatePreferencesSchema = z.object({
  preferences: z
    .array(
      z.object({
        eventType: z.string().min(1),
        inAppEnabled: z.boolean(),
        emailEnabled: z.boolean(),
        pushEnabled: z.boolean(),
      })
    )
    .min(1),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "notifications:read");
    if (!ctx.userId) {
      throw new HttpError(
        403,
        "USER_CONTEXT_REQUIRED",
        "Notification preferences require a signed-in user session."
      );
    }
    const preferences = await getUserNotificationPreferences(
      ctx.organization.id,
      ctx.userId
    );
    return NextResponse.json({ preferences });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "notifications:read");
    if (!ctx.userId) {
      throw new HttpError(
        403,
        "USER_CONTEXT_REQUIRED",
        "Notification preferences require a signed-in user session."
      );
    }

    const parsed = updatePreferencesSchema.parse(await req.json());
    const validItems = parsed.preferences.filter((p) =>
      VALID_EVENT_TYPES.has(p.eventType)
    );

    if (validItems.length === 0) {
      throw new HttpError(400, "INVALID_EVENT_TYPE", "No supported notification event types supplied.");
    }

    await prisma.$transaction(
      validItems.map((pref) =>
        prisma.notificationPreference.upsert({
          where: {
            organizationId_userId_eventType: {
              organizationId: ctx.organization.id,
              userId: ctx.userId!,
              eventType: pref.eventType,
            },
          },
          update: {
            inAppEnabled: pref.inAppEnabled,
            emailEnabled: pref.emailEnabled,
            pushEnabled: pref.pushEnabled,
          },
          create: {
            organizationId: ctx.organization.id,
            userId: ctx.userId!,
            eventType: pref.eventType,
            inAppEnabled: pref.inAppEnabled,
            emailEnabled: pref.emailEnabled,
            pushEnabled: pref.pushEnabled,
          },
        })
      )
    );

    const preferences = await getUserNotificationPreferences(
      ctx.organization.id,
      ctx.userId
    );
    return NextResponse.json({ preferences });
  } catch (err) {
    return handleApiError(err);
  }
}
