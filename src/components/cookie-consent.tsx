"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const CONSENT_KEY = "nyx_cookie_consent";

export function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (!window.localStorage.getItem(CONSENT_KEY)) setVisible(true);
    } catch {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  const choose = (value: "accepted" | "essential") => {
    try {
      window.localStorage.setItem(CONSENT_KEY, value);
    } catch {
      // storage unavailable; hide banner for this session only
    }
    setVisible(false);
  };

  return (
    <div
      role="dialog"
      aria-label="Cookie consent"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-2xl rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 shadow-lg"
    >
      <p className="text-xs leading-relaxed text-[#475569]">
        We use strictly necessary cookies to keep you signed in and remember your workspace. We do not use advertising cookies. See our{" "}
        <Link href="/cookies" className="font-medium text-[#635BFF] underline">
          Cookie Policy
        </Link>
        .
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => choose("accepted")}
          className="rounded-lg bg-[#635BFF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5147e5]"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={() => choose("essential")}
          className="rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-xs font-semibold text-[#172033] hover:bg-[#F1F5F9]"
        >
          Essential only
        </button>
      </div>
    </div>
  );
}
