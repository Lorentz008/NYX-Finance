import React, { Suspense } from "react";
import { UnifiedPaymentsInbox } from "@/components/dashboard/unified-payments-inbox";

export default function PaymentsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-72 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      }
    >
      <UnifiedPaymentsInbox />
    </Suspense>
  );
}
