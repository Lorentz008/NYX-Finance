"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard,
  QrCode,
  CreditCard,
  Link2,
  FileText,
  Users,
  Package,
  Repeat,
  Landmark,
  RotateCcw,
  GitCompareArrows,
  Wallet,
  BarChart3,
  TrendingUp,
  PieChart,
  FileSpreadsheet,
  Plug,
  Terminal,
  UsersRound,
  Settings,
  Receipt,
  Search,
  Bell,
  Building2,
  ChevronDown,
  LogOut,
  Menu,
  X,
  Plus,
  Check,
  PanelLeftClose,
  PanelLeftOpen,
  FlaskConical,
  Radio,
  ShieldCheck,
  GraduationCap,
  Gem,
  HandCoins,
  Scale,
} from "lucide-react";
import { COUNTRY_MARKET_PRESETS } from "@nyx/financial-core";
import { toast } from "sonner";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { CommandPalette } from "@/components/layout/command-palette";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface NavGroup {
  label: string;
  items: Array<{
    href: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [{ href: "/dashboard/overview", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Accept Payments",
    items: [
      { href: "/dashboard/qr-codes", label: "QR Codes", icon: QrCode },
      { href: "/dashboard/payment-links", label: "Payment Links", icon: Link2 },
      { href: "/dashboard/checkout", label: "Checkout", icon: ShieldCheck },
      { href: "/dashboard/invoices", label: "Invoices", icon: FileText },
      { href: "/dashboard/bridal-orders", label: "Bridal & Bespoke", icon: Gem },
      { href: "/dashboard/campus-fees", label: "Campus Fees", icon: GraduationCap },
    ],
  },
  {
    label: "Money",
    items: [
      { href: "/dashboard/payments", label: "All Payments", icon: CreditCard },
      { href: "/dashboard/refunds", label: "Refunds", icon: RotateCcw },
      { href: "/dashboard/settlements", label: "Settlements", icon: Landmark },
      { href: "/dashboard/reconciliation", label: "Reconciliation", icon: GitCompareArrows },
      { href: "/dashboard/payouts", label: "Payouts", icon: HandCoins },
      { href: "/dashboard/disputes", label: "Disputes", icon: Scale },
    ],
  },
  {
    label: "Business",
    items: [
      { href: "/dashboard/customers", label: "Customers", icon: Users },
      { href: "/dashboard/products", label: "Products", icon: Package },
      { href: "/dashboard/subscriptions", label: "Subscriptions", icon: Repeat },
      { href: "/dashboard/expenses", label: "Expenses", icon: Wallet },
    ],
  },
  {
    label: "Analytics",
    items: [
      { href: "/dashboard/analytics/revenue", label: "Revenue", icon: TrendingUp },
      { href: "/dashboard/analytics/cash-flow", label: "Cash Flow", icon: BarChart3 },
      { href: "/dashboard/analytics/profitability", label: "Fees & Profit", icon: PieChart },
      { href: "/dashboard/reports", label: "Financial Reports", icon: FileSpreadsheet },
    ],
  },
  {
    label: "Manage",
    items: [
      { href: "/dashboard/integrations", label: "Integrations", icon: Plug },
      { href: "/dashboard/team", label: "Team", icon: UsersRound },
      { href: "/dashboard/notifications", label: "Notifications", icon: Bell },
      { href: "/dashboard/settings", label: "Settings", icon: Settings },
    ],
  },
];

const EXTRA_PALETTE_SHORTCUTS = [
  { href: "/dashboard/bridal-orders", label: "Bridal & Bespoke Couture Orders", group: "Accept Payments" },
  { href: "/dashboard/campus-fees", label: "Campus & Batch Fees", group: "Accept Payments" },
  { href: "/dashboard/onboarding", label: "Business Onboarding", group: "Workspace" },
  { href: "/dashboard/transactions", label: "Gateway Transactions Ledger", group: "Sandbox" },
  { href: "/dashboard/orders", label: "Gateway Orders", group: "Sandbox" },
  { href: "/dashboard/payouts", label: "Payouts", group: "Money" },
  { href: "/dashboard/disputes", label: "Disputes", group: "Money" },
  { href: "/dashboard/developers", label: "Developer Hub", group: "Developers" },
  { href: "/dashboard/api-keys", label: "API Keys", group: "Developers" },
  { href: "/dashboard/webhooks", label: "Webhooks", group: "Developers" },
  { href: "/dashboard/billing", label: "Plan & Billing", group: "Manage" },
];

interface OrgSummary {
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

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: string;
  read: boolean;
  link?: string | null;
  createdAt: string;
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, update: updateSession } = useSession();
  const queryClient = useQueryClient();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [orgMenuOpen, setOrgMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgCountry, setNewOrgCountry] = useState("US");
  const [newOrgCurrency, setNewOrgCurrency] = useState("USD");
  const [newOrgTimezone, setNewOrgTimezone] = useState("America/New_York");
  const [newOrgDemo, setNewOrgDemo] = useState(false);
  const [creatingOrg, setCreatingOrg] = useState(false);

  // Persist sidebar collapsed state
  useEffect(() => {
    try {
      const saved = localStorage.getItem("nyx_sidebar_collapsed");
      if (saved === "true") setCollapsed(true);
    } catch {
      // ignore
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("nyx_sidebar_collapsed", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  // Keyboard shortcuts: G then O/T/L/C/P
  useEffect(() => {
    let gPressedAt = 0;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "g") {
        gPressedAt = Date.now();
        return;
      }
      if (Date.now() - gPressedAt < 900) {
        if (key === "o") router.push("/dashboard/overview");
        else if (key === "t") router.push("/dashboard/transactions");
        else if (key === "l") router.push("/dashboard/payment-links");
        else if (key === "c") router.push("/dashboard/customers");
        else if (key === "p") router.push("/dashboard/payouts");
        gPressedAt = 0;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);

  const { data: orgData } = useQuery<{
    activeOrganizationId: string | null;
    organizations: OrgSummary[];
  }>({
    queryKey: ["organizations"],
    queryFn: async () => {
      const res = await fetch("/api/organizations");
      if (!res.ok) throw new Error("Failed to load organizations");
      return res.json();
    },
    enabled: Boolean(session?.user),
  });

  const { data: notifData } = useQuery<{ notifications: NotificationItem[] }>({
    queryKey: ["notifications"],
    queryFn: async () => {
      const res = await fetch("/api/v1/notifications");
      if (!res.ok) return { notifications: [] };
      return res.json();
    },
    enabled: Boolean(session?.user),
  });

  const { data: verificationData } = useQuery<{ emailVerified: boolean; email: string | null }>({
    queryKey: ["email-verification-status"],
    queryFn: async () => {
      const res = await fetch("/api/auth/verification-status");
      if (!res.ok) return { emailVerified: true, email: null };
      return res.json();
    },
    enabled: Boolean(session?.user),
    staleTime: 60_000,
  });

  const [resendingVerification, setResendingVerification] = useState(false);
  const [verifyBannerDismissed, setVerifyBannerDismissed] = useState(false);

  async function handleResendVerification() {
    setResendingVerification(true);
    try {
      const res = await fetch("/api/auth/resend-verification", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not resend email");
      if (json.alreadyVerified) {
        await queryClient.invalidateQueries({ queryKey: ["email-verification-status"] });
        toast.success("Your email is already verified.");
      } else {
        toast.success(
          json.delivered
            ? "Verification email sent. Check your inbox."
            : "Verification link generated (configure RESEND_API_KEY for live email delivery)."
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not resend verification email");
    } finally {
      setResendingVerification(false);
    }
  }

  const organizations = useMemo(() => orgData?.organizations ?? [], [orgData?.organizations]);
  const activeOrg = useMemo(
    () =>
      organizations.find((o) => o.id === orgData?.activeOrganizationId) ??
      organizations[0] ??
      null,
    [organizations, orgData?.activeOrganizationId]
  );

  const notifications = notifData?.notifications ?? [];
  const unreadCount = notifications.filter((n) => !n.read).length;

  const flatNavItems = useMemo(
    () => [
      ...NAV_GROUPS.flatMap((g) =>
        g.items.map((item) => ({
          href: item.href,
          label: item.label,
          group: g.label,
        }))
      ),
      ...EXTRA_PALETTE_SHORTCUTS,
    ],
    []
  );

  async function handleSwitchOrg(orgId: string) {
    setOrgMenuOpen(false);
    try {
      const res = await fetch("/api/organizations/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgId }),
      });
      if (!res.ok) throw new Error("Switch failed");
      await updateSession({ activeOrganizationId: orgId });
      await queryClient.invalidateQueries();
      toast.success("Switched organization workspace");
      router.refresh();
    } catch {
      toast.error("Could not switch organization");
    }
  }

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    setCreatingOrg(true);
    try {
      const res = await fetch("/api/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newOrgName.trim(),
          country: newOrgCountry,
          currency: newOrgCurrency,
          timezone: newOrgTimezone,
          provisionDemo: newOrgDemo,
        }),
      });
      if (!res.ok) throw new Error("Failed to create organization");
      const data = await res.json();
      await updateSession({ activeOrganizationId: data.organization.id });
      await queryClient.invalidateQueries();
      setCreateOrgOpen(false);
      setNewOrgName("");
      toast.success("Organization workspace created");
      if (!newOrgDemo) {
        router.push("/dashboard/onboarding");
      } else {
        router.refresh();
      }
    } catch {
      toast.error("Failed to create organization");
    } finally {
      setCreatingOrg(false);
    }
  }

  async function handleNotificationClick(n: NotificationItem) {
    if (!n.read) {
      await fetch("/api/v1/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: n.id }),
      });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    }
    if (n.link) router.push(n.link);
    setNotifOpen(false);
  }

  async function markAllNotificationsRead() {
    await fetch("/api/v1/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }

  const renderSidebar = (isMobile = false) => {
    const isCollapsed = !isMobile && collapsed;
    return (
      <div className="flex h-full flex-col bg-[#FFFFFF]">
        <div
          className={cn(
            "flex h-14 items-center border-b border-[#E5E7EB] px-3.5",
            isCollapsed ? "justify-center" : "justify-between"
          )}
        >
          <Link href="/dashboard/overview" aria-label="NYX Overview">
            <NyxLogo size="sm" showWordmark={!isCollapsed} />
          </Link>
          {!isMobile && !isCollapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              className="rounded-md p-1 text-[#64748B] hover:bg-[#F1F3F6] hover:text-[#172033]"
              title="Collapse sidebar"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              {!isCollapsed && (
                <div className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    pathname === item.href ||
                    (item.href !== "/dashboard/overview" && pathname.startsWith(item.href + "/"));
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={isCollapsed ? item.label : undefined}
                      onClick={() => setMobileNavOpen(false)}
                      className={cn(
                        "flex items-center rounded-lg py-1.5 text-[13px] font-medium transition-colors",
                        isCollapsed ? "justify-center px-2" : "gap-2.5 px-2.5",
                        active
                          ? "bg-[#635BFF]/10 text-[#635BFF]"
                          : "text-[#475569] hover:bg-[#F1F3F6] hover:text-[#172033]"
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          active ? "text-[#635BFF]" : "text-[#64748B]"
                        )}
                      />
                      {!isCollapsed && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-[#E5E7EB] p-2.5 space-y-1.5">
          {!isMobile && isCollapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              className="flex w-full items-center justify-center rounded-lg p-2 text-[#64748B] hover:bg-[#F1F3F6] hover:text-[#172033]"
              title="Expand sidebar"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}
          {!isCollapsed && (
            <div className="space-y-1.5">
              <Link
                href="/dashboard/developers"
                className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-1.5 text-xs font-medium text-[#475569] hover:border-[#D1D5DB] hover:text-[#172033]"
              >
                <span>Developers &amp; API</span>
                <Terminal className="h-3.5 w-3.5 text-[#635BFF]" />
              </Link>
              <Link
                href="/dashboard/billing"
                className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#475569] hover:border-[#D1D5DB] hover:text-[#172033]"
              >
                <span>Plan ({activeOrg?.planTier || "FREE"})</span>
                <Receipt className="h-3.5 w-3.5 text-[#64748B]" />
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-[#F7F8FA] text-[#172033]">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          "hidden shrink-0 border-r border-[#E5E7EB] bg-[#FFFFFF] transition-all duration-150 lg:block",
          collapsed ? "w-[68px]" : "w-60"
        )}
      >
        <div className="sticky top-0 h-screen">{renderSidebar(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-64 border-r border-[#E5E7EB] bg-[#FFFFFF]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="absolute right-3 top-3.5 rounded-md p-1 text-[#64748B] hover:bg-[#F1F3F6]"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[#E5E7EB] bg-[#FFFFFF]/95 px-4 backdrop-blur-sm sm:px-6">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-[#E5E7EB] p-1.5 text-[#64748B] hover:text-[#172033] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Workspace Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setOrgMenuOpen(!orgMenuOpen);
                  setNotifOpen(false);
                  setProfileOpen(false);
                }}
                className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#172033] shadow-nyx hover:bg-[#F7F8FA]"
              >
                <Building2 className="h-3.5 w-3.5 text-[#635BFF]" />
                <span className="max-w-[130px] truncate sm:max-w-[190px]">
                  {activeOrg?.name || "Select Workspace"}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </button>

              {orgMenuOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-72 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-1.5 shadow-lg">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Organizations
                  </div>
                  <div className="mt-0.5 max-h-56 space-y-0.5 overflow-y-auto">
                    {organizations.map((org) => (
                      <button
                        key={org.id}
                        type="button"
                        onClick={() => handleSwitchOrg(org.id)}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[#F7F8FA]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#172033]">{org.name}</div>
                          <div className="text-[11px] text-[#64748B]">
                            {org.role} · {org.mode} · {org.currency}
                          </div>
                        </div>
                        {org.id === activeOrg?.id && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#16A36A]" />
                        )}
                      </button>
                    ))}
                  </div>
                  <div className="mt-1.5 border-t border-[#E5E7EB] pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setOrgMenuOpen(false);
                        setCreateOrgOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#635BFF] hover:bg-[#F7F8FA]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create new workspace
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Live / Test Mode Indicator */}
            {activeOrg && (
              <Link
                href="/dashboard/settings"
                className={cn(
                  "hidden items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold sm:inline-flex",
                  activeOrg.mode === "TEST"
                    ? "border-[#D97706]/30 bg-[#FFFBEB] text-[#B45309]"
                    : "border-[#16A36A]/30 bg-[#ECFDF5] text-[#15803D]"
                )}
                title="Manage environment mode in Settings"
              >
                {activeOrg.mode === "TEST" ? (
                  <FlaskConical className="h-3 w-3" />
                ) : (
                  <Radio className="h-3 w-3" />
                )}
                {activeOrg.mode === "TEST" ? "Test Mode" : "Live Mode"}
              </Link>
            )}
          </div>

          {/* Cmd+K Global Search Button */}
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="hidden h-8 w-full max-w-sm items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 text-xs text-[#64748B] hover:border-[#D1D5DB] hover:bg-[#FFFFFF] md:flex"
          >
            <span className="inline-flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              Search payments, customers, links...
            </span>
            <kbd className="rounded border border-[#E5E7EB] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#64748B]">
              ⌘K
            </kbd>
          </button>

          {/* Right Utilities */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] p-1.5 text-[#64748B] hover:text-[#172033] md:hidden"
              aria-label="Global Search"
            >
              <Search className="h-4 w-4" />
            </button>

            {/* Notification Centre */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen(!notifOpen);
                  setOrgMenuOpen(false);
                  setProfileOpen(false);
                }}
                className="relative rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] p-1.5 text-[#64748B] shadow-nyx hover:bg-[#F7F8FA] hover:text-[#172033]"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#635BFF] text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-80 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3 shadow-lg">
                  <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-2">
                    <span className="text-xs font-semibold text-[#172033]">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-[11px] font-medium text-[#635BFF] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[#64748B]">
                        You&apos;re all caught up
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNotificationClick(n)}
                          className={cn(
                            "w-full rounded-lg border p-2.5 text-left text-xs transition-colors",
                            n.read
                              ? "border-transparent bg-[#F7F8FA] text-[#64748B]"
                              : "border-[#635BFF]/25 bg-[#635BFF]/5 text-[#172033]"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{n.title}</span>
                            {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-[#635BFF]" />}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#64748B]">{n.message}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile & Account Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(!profileOpen);
                  setNotifOpen(false);
                  setOrgMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2 py-1 text-xs shadow-nyx hover:bg-[#F7F8FA]"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#635BFF]/10 text-[11px] font-semibold text-[#635BFF]">
                  {(session?.user?.name || session?.user?.email || "U")[0]?.toUpperCase()}
                </span>
                <span className="hidden max-w-[110px] truncate font-medium text-[#172033] sm:inline">
                  {session?.user?.name || "Account"}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-60 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-1.5 shadow-lg">
                  <div className="border-b border-[#E5E7EB] px-2.5 py-2">
                    <div className="truncate text-xs font-semibold text-[#172033]">
                      {session?.user?.name}
                    </div>
                    <div className="truncate text-[11px] text-[#64748B]">
                      {session?.user?.email}
                    </div>
                    {activeOrg && (
                      <div className="mt-1 inline-block rounded bg-[#F1F3F6] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                        Role: {activeOrg.role}
                      </div>
                    )}
                  </div>
                  <div className="mt-1 space-y-0.5">
                    <Link
                      href="/dashboard/settings"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#475569] hover:bg-[#F7F8FA] hover:text-[#172033]"
                    >
                      <Settings className="h-3.5 w-3.5" /> Workspace Settings
                    </Link>
                    <Link
                      href="/dashboard/team"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#475569] hover:bg-[#F7F8FA] hover:text-[#172033]"
                    >
                      <UsersRound className="h-3.5 w-3.5" /> Team &amp; Audit
                    </Link>
                    <button
                      type="button"
                      onClick={() => signOut({ callbackUrl: "/login" })}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#DC4545] hover:bg-[#DC4545]/5"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {verificationData &&
            !verificationData.emailVerified &&
            !verifyBannerDismissed && (
              <div className="mb-4 flex flex-col gap-2 rounded-xl border border-[#D97706]/30 bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#92400E] sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <span className="font-semibold">Verify your email address</span>{" "}
                  ({verificationData.email}) to secure account recovery and workspace alerts.
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={resendingVerification}
                    onClick={handleResendVerification}
                  >
                    {resendingVerification ? "Sending..." : "Resend Verification"}
                  </Button>
                  <button
                    type="button"
                    onClick={() => setVerifyBannerDismissed(true)}
                    className="rounded p-1 text-[#92400E]/70 hover:text-[#92400E]"
                    aria-label="Dismiss email verification reminder"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          {activeOrg &&
            !activeOrg.isDemo &&
            !activeOrg.onboardingCompletedAt &&
            pathname !== "/dashboard/onboarding" && (
              <div className="mb-5 flex flex-col gap-3 rounded-xl border border-[#635BFF]/25 bg-[#635BFF]/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs text-[#172033]">
                  <span className="font-semibold">Finish setting up {activeOrg.name}:</span>{" "}
                  <span className="text-[#475569]">
                    Configure your legal entity, country, base currency ({activeOrg.currency}), timezone ({activeOrg.timezone}), and tax identifiers.
                  </span>
                </div>
                <Link href="/dashboard/onboarding">
                  <Button size="sm" className="shrink-0">
                    Complete Onboarding
                  </Button>
                </Link>
              </div>
            )}
          {children}
        </main>
      </div>

      <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} navItems={flatNavItems} />

      {/* Create Organization Dialog */}
      <Dialog open={createOrgOpen} onOpenChange={setCreateOrgOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create New Workspace</DialogTitle>
            <DialogDescription>
              Provision a tenant-isolated NYX workspace for another business entity.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateOrg} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="orgName">Business / Workspace Name</Label>
              <Input
                id="orgName"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="e.g. Horizon Commerce Inc."
                required
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="orgCountry">Country / Market</Label>
                <select
                  id="orgCountry"
                  value={newOrgCountry}
                  onChange={(e) => {
                    const code = e.target.value;
                    setNewOrgCountry(code);
                    const preset = COUNTRY_MARKET_PRESETS.find((c) => c.code === code);
                    if (preset) {
                      setNewOrgCurrency(preset.defaultCurrency);
                      setNewOrgTimezone(preset.defaultTimezone);
                    }
                  }}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1 text-xs text-[#172033]"
                >
                  {COUNTRY_MARKET_PRESETS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name} ({c.defaultCurrency})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="orgCurrency">Base Currency</Label>
                <Input
                  id="orgCurrency"
                  value={newOrgCurrency}
                  onChange={(e) => setNewOrgCurrency(e.target.value.toUpperCase())}
                  maxLength={3}
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#475569]">
              <input
                type="checkbox"
                checked={newOrgDemo}
                onChange={(e) => setNewOrgDemo(e.target.checked)}
                className="h-4 w-4 rounded border-[#E5E7EB] accent-[#635BFF]"
              />
              <span>Seed realistic demo transactions, customers, and payment links</span>
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCreateOrgOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creatingOrg}>
                {creatingOrg ? "Creating..." : "Create Workspace"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
