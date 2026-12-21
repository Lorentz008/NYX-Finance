import * as React from "react";
import { cn } from "@/lib/utils";

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 py-1.5 text-[13px] text-[#172033] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#635BFF]/25 focus-visible:border-[#635BFF] disabled:cursor-not-allowed disabled:bg-[#F7F8FA] disabled:opacity-60",
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}
