import React, { Suspense } from "react";
import { PaymentsConsole } from "@/components/dashboard/payments-console";

export default function TransactionsPage() {
  return (
    <Suspense fallback={<div className="h-72 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />}>
      <PaymentsConsole
        title="Transactions"
        subtitle="Complete audit trail of captured, authorized, failed, and refunded payments."
      />
    </Suspense>
  );
}
