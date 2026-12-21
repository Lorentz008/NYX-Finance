"use client";

import React, { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, MailCheck } from "lucide-react";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Request failed");
      setSubmitted(true);
      if (json.resetPreviewUrl) setPreviewUrl(json.resetPreviewUrl);
      toast.success("Password reset request processed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not process request");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <Link href="/" className="mb-8">
        <NyxLogo size="lg" />
      </Link>

      <Card className="w-full max-w-md shadow-nyx-md">
        <CardContent className="p-6 sm:p-8">
          {submitted ? (
            <div className="text-center">
              <MailCheck className="mx-auto h-10 w-10 text-[#16A36A]" />
              <h1 className="mt-3 text-lg font-semibold text-[#172033]">Check your email</h1>
              <p className="mt-1.5 text-xs text-[#64748B]">
                If an account exists for <strong className="text-[#172033]">{email}</strong>, a reset link has been generated (valid for 1 hour).
              </p>
              {previewUrl && (
                <div className="mt-4 rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] p-3 text-left text-xs text-[#92400E]">
                  <div className="font-semibold">Local Sandbox Preview Link:</div>
                  <Link href={previewUrl} className="mt-1 block break-all font-mono text-[11px] text-[#635BFF] underline">
                    {previewUrl}
                  </Link>
                </div>
              )}
              <Button asChild variant="secondary" className="mt-6 w-full">
                <Link href="/login">Back to sign in</Link>
              </Button>
            </div>
          ) : (
            <>
              <h1 className="text-xl font-semibold text-[#172033]">Reset your password</h1>
              <p className="mt-1 text-xs text-[#64748B]">
                Enter your account email address and we will send a password reset link.
              </p>
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="fpEmail">Email address</Label>
                  <Input
                    id="fpEmail"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    placeholder="you@company.com"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? "Sending..." : "Send reset link"}
                </Button>
              </form>
              <div className="mt-5 text-center">
                <Link href="/login" className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#172033]">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
                </Link>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
