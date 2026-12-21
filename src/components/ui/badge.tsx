import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "border-[#635BFF]/20 bg-[#635BFF]/10 text-[#4F46E5]",
        secondary: "border-[#E5E7EB] bg-[#F1F3F6] text-[#475569]",
        success: "border-[#16A36A]/20 bg-[#16A36A]/10 text-[#15803D]",
        warning: "border-[#D97706]/25 bg-[#D97706]/10 text-[#B45309]",
        danger: "border-[#DC4545]/20 bg-[#DC4545]/10 text-[#B91C1C]",
        outline: "border-[#E5E7EB] bg-white text-[#172033]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}
