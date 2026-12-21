import React from "react";
import { cn } from "@/lib/utils";

interface NyxLogoProps {
  className?: string;
  showWordmark?: boolean;
  showFinanceLabel?: boolean;
  size?: "sm" | "md" | "lg";
  variant?: "light" | "dark";
}

export function NyxLogo({
  className,
  showWordmark = true,
  showFinanceLabel = true,
  size = "md",
  variant = "light",
}: NyxLogoProps) {
  const iconDims =
    size === "sm" ? "h-7 w-7" : size === "lg" ? "h-9 w-9" : "h-8 w-8";
  const textClass =
    size === "sm"
      ? "text-sm tracking-[0.14em]"
      : size === "lg"
        ? "text-xl tracking-[0.16em]"
        : "text-base tracking-[0.15em]";

  const isLight = variant === "light";

  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn(iconDims, "shrink-0")}
        aria-hidden="true"
      >
        <rect
          x="1"
          y="1"
          width="34"
          height="34"
          rx="9"
          fill={isLight ? "#172033" : "#1E293B"}
        />
        <path
          d="M10.5 24.5V11.5L18 19L25.5 11.5V24.5"
          stroke="#635BFF"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M10.5 11.5L25.5 24.5"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      {showWordmark && (
        <span className="inline-flex items-baseline gap-1.5">
          <span
            className={cn(
              "font-semibold",
              isLight ? "text-[#172033]" : "text-white",
              textClass
            )}
          >
            NYX
          </span>
          {showFinanceLabel && (
            <span
              className={cn(
                "text-[10px] font-semibold uppercase tracking-wider",
                isLight ? "text-[#64748B]" : "text-[#94A3B8]"
              )}
            >
              Finance
            </span>
          )}
        </span>
      )}
    </span>
  );
}
