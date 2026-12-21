import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(date: string | Date | null | undefined, withTime = false): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime
      ? {
          hour: "2-digit",
          minute: "2-digit",
        }
      : {}),
  });
}

export function formatPaymentMethod(method: string): string {
  const labels: Record<string, string> = {
    UPI: "UPI",
    CARD_CREDIT: "Credit Card",
    CARD_DEBIT: "Debit Card",
    NET_BANKING: "Net Banking",
    WALLET: "Wallet",
    INTERNATIONAL: "International",
  };
  return labels[method] ?? method;
}
