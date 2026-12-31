"use client";

import { useQuery } from "@tanstack/react-query";

export interface ActiveOrganizationInfo {
  id: string;
  name: string;
  slug: string;
  mode: "TEST" | "LIVE";
  country: string;
  currency: string;
  timezone: string;
  planTier: string;
  isDemo: boolean;
  onboardingCompletedAt: string | null;
  role: string;
}

interface OrgsPayload {
  activeOrganizationId: string | null;
  organizations: ActiveOrganizationInfo[];
}

export function useActiveOrganization(): ActiveOrganizationInfo | null {
  const { data } = useQuery<OrgsPayload>({
    queryKey: ["organizations"],
    queryFn: async () => {
      const res = await fetch("/api/organizations");
      if (!res.ok) return { activeOrganizationId: null, organizations: [] };
      return res.json();
    },
    staleTime: 60_000,
  });

  if (!data?.organizations?.length) return null;
  return (
    data.organizations.find((o) => o.id === data.activeOrganizationId) ??
    data.organizations[0] ??
    null
  );
}
