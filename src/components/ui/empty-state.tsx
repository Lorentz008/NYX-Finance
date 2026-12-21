import React from "react";
import { LucideIcon, FlaskConical } from "lucide-react";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E5E7EB] bg-[#FFFFFF] px-6 py-12 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] text-[#64748B]">
        <Icon className="h-5 w-5" />
      </div>
      <h4 className="text-sm font-semibold text-[#172033]">{title}</h4>
      <p className="mt-1 max-w-sm text-xs text-[#64748B]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function DemoBanner({
  mode = "TEST",
  isDemo = true,
}: {
  mode?: string;
  isDemo?: boolean;
}) {
  if (!isDemo && mode === "LIVE") return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D97706]/25 bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#92400E]">
      <div className="flex items-center gap-2">
        <FlaskConical className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
        <span>
          <strong className="font-semibold">Test Mode Active</strong> — Displaying simulated sandbox data via{" "}
          <code className="rounded bg-[#FEF3C7] px-1.5 py-0.5 font-mono text-[11px] text-[#92400E]">
            MockPaymentProvider
          </code>
          . No live funds are processed.
        </span>
      </div>
      <span className="rounded-md border border-[#D97706]/30 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#B45309]">
        {mode} ENVIRONMENT
      </span>
    </div>
  );
}
