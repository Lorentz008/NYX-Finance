"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { FlaskConical, ArrowRight, ShieldCheck } from "lucide-react";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { GoogleSignInButton } from "@/components/auth/google-signin-button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const isDemoModeEnabled = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

const loginSchema = z.object({
  email: z.string().email("Valid email required"),
  password: z.string().min(1, "Password is required"),
});

type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [totpStep, setTotpStep] = useState<{ email: string; password: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (!err) return;
    if (err === "TOO_MANY_ATTEMPTS") {
      toast.error("Too many login attempts. Please wait 15 minutes before retrying.");
    } else if (err === "RATE_LIMIT_UNAVAILABLE") {
      toast.error("Login protection is temporarily unavailable. Please retry shortly.");
    } else {
      toast.error("Authentication could not be completed. Please try again.");
    }
  }, []);

  async function performLogin(email: string, password: string, otp?: string) {
    setLoading(true);
    try {
      const res = await signIn("credentials", {
        email,
        password,
        ...(otp ? { totpCode: otp } : {}),
        redirect: false,
      });
      if (res?.error) {
        if (res.error === "TOTP_REQUIRED") {
          setTotpStep({ email, password });
          toast.info("Enter your 6-digit Authenticator or backup recovery code.");
        } else if (res.error === "INVALID_TOTP_CODE") {
          toast.error("Invalid 2FA code. Please try again.");
        } else if (res.error === "TOO_MANY_ATTEMPTS") {
          toast.error("Too many login attempts. Please wait 15 minutes before retrying.");
        } else {
          toast.error("Invalid email or password");
        }
        return;
      }
      setTotpStep(null);
      setTotpCode("");
      toast.success("Signed in to NYX");
      router.push("/dashboard/overview");
      router.refresh();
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
          <h1 className="text-xl font-semibold text-[#172033]">Sign in to your workspace</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Access payments, settlements, analytics, and developer tools.
          </p>

          <div className="mt-6">
            <GoogleSignInButton
              label="Continue with Google"
              callbackUrl="/dashboard/overview"
              disabled={loading}
            />
          </div>

          {totpStep ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void performLogin(totpStep.email, totpStep.password, totpCode);
              }}
              className="mt-4 space-y-4"
            >
              <div className="rounded-lg border border-[#635BFF]/30 bg-[#F7F8FA] p-3 text-xs text-[#172033]">
                Two-Factor Authentication is enabled for <strong>{totpStep.email}</strong>.
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="totp-code">6-digit Authenticator or Recovery Code</Label>
                <Input
                  id="totp-code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456 or A1B2C-D3E4F"
                  className="font-mono tracking-wider"
                  autoFocus
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Verifying..." : "Verify & Sign in"} <ArrowRight className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setTotpStep(null);
                  setTotpCode("");
                }}
              >
                Use another account
              </Button>
            </form>
          ) : (
            <form
              onSubmit={handleSubmit((d) => performLogin(d.email, d.password))}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="email">Email address</Label>
                <Input id="email" type="email" {...register("email")} placeholder="you@company.com" />
                {errors.email && <p className="text-[11px] text-[#DC4545]">{errors.email.message}</p>}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Password</Label>
                  <Link href="/forgot-password" className="text-[11px] font-medium text-[#635BFF] hover:underline">
                    Forgot password?
                  </Link>
                </div>
                <Input id="password" type="password" {...register("password")} placeholder="••••••••" />
                {errors.password && <p className="text-[11px] text-[#DC4545]">{errors.password.message}</p>}
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Signing in..." : "Sign in"} <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          )}

          {isDemoModeEnabled && (
            <div className="mt-6 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#172033]">
              <FlaskConical className="h-4 w-4 text-[#D97706]" /> Instant Test Sandbox Access
            </div>
            <p className="mt-1 text-[11px] text-[#64748B]">
              Explore NYX with seeded demo transactions, payment links, payouts, and RBAC roles.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={loading}
                onClick={() => {
                  setValue("email", "demo@nyxpay.dev");
                  setValue("password", "NyxDemo2026!");
                  performLogin("demo@nyxpay.dev", "NyxDemo2026!");
                }}
              >
                Demo Owner
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={loading}
                onClick={() => {
                  setValue("email", "finance@nyxpay.dev");
                  setValue("password", "NyxViewer2026!");
                  performLogin("finance@nyxpay.dev", "NyxViewer2026!");
                }}
              >
                Demo Finance Role
              </Button>
            </div>
            </div>
          )}

          <div className="mt-6 flex items-center justify-between text-xs text-[#64748B]">
            <span>New to NYX?</span>
            <Link href="/signup" className="font-medium text-[#635BFF] hover:underline">
              Create an account →
            </Link>
          </div>
        </CardContent>
      </Card>

      <div className="mt-6 flex items-center gap-2 text-[11px] text-[#64748B]">
        <ShieldCheck className="h-3.5 w-3.5 text-[#16A36A]" />
        <span>Protected with bcrypt password hashing &amp; tenant-isolated sessions</span>
      </div>
    </div>
  );
}
