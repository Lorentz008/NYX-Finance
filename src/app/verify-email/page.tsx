"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

function VerifyEmailInner() {
  const params = useSearchParams();
  const token = params.get("token");
  const [status, setStatus] = useState<"verifying" | "success" | "error">("verifying");
  const [message, setMessage] = useState("Verifying your email address...");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Missing verification token.");
      return;
    }

    fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || "Verification failed");
        setStatus("success");
        setMessage(`Email ${json.email} verified successfully.`);
      })
      .catch((err) => {
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "Invalid or expired link.");
      });
  }, [token]);

  return (
    <Card className="w-full max-w-md shadow-nyx-md">
      <CardContent className="p-8 text-center">
        {status === "verifying" && (
          <Loader2 className="mx-auto h-10 w-10 animate-spin text-[#635BFF]" />
        )}
        {status === "success" && (
          <CheckCircle2 className="mx-auto h-10 w-10 text-[#16A36A]" />
        )}
        {status === "error" && (
          <XCircle className="mx-auto h-10 w-10 text-[#DC4545]" />
        )}
        <h1 className="mt-4 text-lg font-semibold text-[#172033]">
          {status === "verifying"
            ? "Email Verification"
            : status === "success"
              ? "Email Verified"
              : "Verification Failed"}
        </h1>
        <p className="mt-2 text-xs text-[#64748B]">{message}</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button asChild>
            <Link href="/dashboard/overview">Go to Dashboard</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/login">Sign in</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <Link href="/" className="mb-8">
        <NyxLogo size="lg" />
      </Link>
      <Suspense fallback={<div className="h-48 w-full max-w-md animate-pulse rounded-xl bg-white" />}>
        <VerifyEmailInner />
      </Suspense>
    </div>
  );
}
