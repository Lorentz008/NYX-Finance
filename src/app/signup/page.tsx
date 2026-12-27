"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { ArrowRight } from "lucide-react";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { GoogleSignInButton } from "@/components/auth/google-signin-button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const signupSchema = z.object({
  name: z.string().min(2, "Full name is required"),
  email: z.string().email("Valid email is required"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  organizationName: z.string().min(2, "Business/Organization name is required"),
  provisionDemo: z.boolean(),
});

type SignupForm = z.infer<typeof signupSchema>;

const isDemoModeEnabled = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export default function SignupPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupForm>({
    resolver: zodResolver(signupSchema),
    defaultValues: { provisionDemo: isDemoModeEnabled },
  });

  async function onSubmit(data: SignupForm) {
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message || "Registration failed");
        return;
      }

      const signInRes = await signIn("credentials", {
        email: data.email,
        password: data.password,
        redirect: false,
      });

      if (signInRes?.error) {
        router.push("/login");
        return;
      }

      toast.success("Welcome to NYX Finance! Workspace created.");
      if (json.verificationPreviewUrl) {
        toast.info("Email verification link generated (check /verify-email in sandbox)");
      }
      router.push(data.provisionDemo ? "/dashboard/overview" : "/dashboard/onboarding");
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
          <h1 className="text-xl font-semibold text-[#172033]">Create your NYX account</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            {isDemoModeEnabled
              ? "Provision your organization and explore NYX Finance workflows in seconds."
              : "Create your business workspace to accept, track, and reconcile payments."}
          </p>

          <div className="mt-6">
            <GoogleSignInButton
              label="Sign up with Google"
              callbackUrl="/dashboard/onboarding"
              disabled={loading}
            />
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="name">Full Name</Label>
              <Input id="name" {...register("name")} placeholder="Alex Rivera" />
              {errors.name && <p className="text-[11px] text-[#DC4545]">{errors.name.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="email">Work Email</Label>
              <Input id="email" type="email" {...register("email")} placeholder="alex@acme.com" />
              {errors.email && <p className="text-[11px] text-[#DC4545]">{errors.email.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="organizationName">Organization / Business Name</Label>
              <Input id="organizationName" {...register("organizationName")} placeholder="Acme Commerce" />
              {errors.organizationName && (
                <p className="text-[11px] text-[#DC4545]">{errors.organizationName.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Password (8+ characters)</Label>
              <Input id="password" type="password" {...register("password")} placeholder="••••••••" />
              {errors.password && <p className="text-[11px] text-[#DC4545]">{errors.password.message}</p>}
            </div>

            {isDemoModeEnabled && (
              <label className="flex items-start gap-2.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs text-[#64748B]">
                <input
                  type="checkbox"
                  {...register("provisionDemo")}
                  className="mt-0.5 h-4 w-4 rounded border-[#E5E7EB] accent-[#635BFF]"
                />
                <span>
                  <strong className="text-[#172033]">Seed Demo Dataset</strong> — Populate my new workspace with realistic simulated customers, payments, links, and settlements.
                </span>
              </label>
            )}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Creating workspace..." : "Create account"} <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          <div className="mt-6 flex items-center justify-between text-xs text-[#64748B]">
            <span>Already have an account?</span>
            <Link href="/login" className="font-medium text-[#635BFF] hover:underline">
              Sign in →
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
