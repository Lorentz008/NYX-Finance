import React from "react";
import { Badge } from "./badge";

const STATUS_MAP: Record<
  string,
  { label: string; variant: "success" | "warning" | "danger" | "default" | "secondary" }
> = {
  CAPTURED: { label: "Captured", variant: "success" },
  SUCCESSFUL: { label: "Successful", variant: "success" },
  CONNECTED: { label: "Connected", variant: "success" },
  MATCHED: { label: "Matched", variant: "success" },
  PAID: { label: "Paid", variant: "success" },
  PROCESSED: { label: "Processed", variant: "success" },
  SETTLED: { label: "Settled", variant: "success" },
  ACTIVE: { label: "Active", variant: "success" },
  DELIVERED: { label: "Delivered", variant: "success" },
  WON: { label: "Won", variant: "success" },
  AUTHORIZED: { label: "Authorized", variant: "default" },
  TRIALING: { label: "Trialing", variant: "default" },
  UNDER_REVIEW: { label: "Under Review", variant: "default" },
  EVIDENCE_SUBMITTED: { label: "Evidence Submitted", variant: "default" },
  PARTIALLY_PAID: { label: "Partially Paid", variant: "warning" },
  PARTIALLY_REFUNDED: { label: "Partially Refunded", variant: "warning" },
  PARTIALLY_MATCHED: { label: "Partial Match", variant: "warning" },
  UNRECONCILED: { label: "Unreconciled", variant: "warning" },
  PENDING: { label: "Pending", variant: "warning" },
  PROCESSING: { label: "Processing", variant: "warning" },
  QUEUED: { label: "Queued", variant: "warning" },
  PAST_DUE: { label: "Past Due", variant: "warning" },
  OPEN: { label: "Open", variant: "warning" },
  ON_HOLD: { label: "On Hold", variant: "warning" },
  PENDING_APPROVAL: { label: "Pending Approval", variant: "warning" },
  CREATED: { label: "Created", variant: "secondary" },
  INACTIVE: { label: "Inactive", variant: "secondary" },
  DRAFT: { label: "Draft", variant: "secondary" },
  ISSUED: { label: "Issued", variant: "default" },
  OVERDUE: { label: "Overdue", variant: "danger" },
  ATTEMPTED: { label: "Attempted", variant: "secondary" },
  CANCELLED: { label: "Cancelled", variant: "secondary" },
  CLOSED: { label: "Closed", variant: "secondary" },
  DISCONNECTED: { label: "Disconnected", variant: "secondary" },
  IGNORED: { label: "Ignored", variant: "secondary" },
  EXPIRED: { label: "Expired", variant: "secondary" },
  COMPLETED: { label: "Completed", variant: "secondary" },
  REFUNDED: { label: "Refunded", variant: "secondary" },
  REVERSED: { label: "Reversed", variant: "secondary" },
  INVITED: { label: "Invited", variant: "secondary" },
  DISCREPANCY: { label: "Discrepancy", variant: "danger" },
  ERROR: { label: "Error", variant: "danger" },
  FAILED: { label: "Failed", variant: "danger" },
  LOST: { label: "Lost", variant: "danger" },
  REVOKED: { label: "Revoked", variant: "danger" },
};

export function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_MAP[status] ?? { label: status, variant: "secondary" as const };
  return (
    <Badge variant={cfg.variant}>
      <span
        className={
          cfg.variant === "success"
            ? "h-1.5 w-1.5 rounded-full bg-[#16A36A]"
            : cfg.variant === "warning"
              ? "h-1.5 w-1.5 rounded-full bg-[#D97706]"
              : cfg.variant === "danger"
                ? "h-1.5 w-1.5 rounded-full bg-[#DC4545]"
                : cfg.variant === "default"
                  ? "h-1.5 w-1.5 rounded-full bg-[#635BFF]"
                  : "h-1.5 w-1.5 rounded-full bg-[#64748B]"
        }
      />
      {cfg.label}
    </Badge>
  );
}
