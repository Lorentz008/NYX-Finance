import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#635BFF] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FFFFFF] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "bg-[#635BFF] text-white hover:bg-[#5249F5] shadow-nyx",
        secondary:
          "bg-[#FFFFFF] text-[#172033] border border-[#E5E7EB] hover:bg-[#F7F8FA] hover:border-[#D1D5DB] shadow-nyx",
        outline:
          "border border-[#E5E7EB] bg-transparent text-[#172033] hover:bg-[#F1F3F6]",
        ghost:
          "text-[#64748B] hover:text-[#172033] hover:bg-[#F1F3F6]",
        danger:
          "bg-[#DC4545] text-white hover:bg-[#C53939] shadow-nyx",
        "danger-outline":
          "border border-[#DC4545]/30 bg-[#DC4545]/5 text-[#DC4545] hover:bg-[#DC4545]/10",
        success:
          "bg-[#16A36A] text-white hover:bg-[#138A59] shadow-nyx",
      },
      size: {
        default: "h-9 px-3.5 py-2 text-[13px]",
        sm: "h-8 rounded-lg px-2.5 text-xs",
        lg: "h-10 rounded-lg px-5 text-sm",
        icon: "h-8 w-8",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
