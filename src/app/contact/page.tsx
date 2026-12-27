"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Mail } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function ContactPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [monthlyVolume, setMonthlyVolume] = useState("$10k – $100k / mo");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [ticketId, setTicketId] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, company, monthlyVolume, message }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message || "Failed to send message");
      }
      setTicketId(data.ticketId);
      toast.success("Inquiry submitted");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          <Mail className="h-4 w-4" /> Contact NYX
        </div>
        <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">
          Talk to our engineering &amp; solutions team.
        </h1>
        <p className="mt-2 text-sm text-[#64748B]">
          Planning a custom payment service provider integration or multi-tenant deployment? Send us your requirements.
        </p>

        <Card className="mt-8">
          <CardContent className="p-6">
            {ticketId ? (
              <div className="py-8 text-center">
                <CheckCircle2 className="mx-auto h-10 w-10 text-[#16A36A]" />
                <h2 className="mt-3 text-lg font-semibold text-[#172033]">Inquiry Received</h2>
                <p className="mt-1 text-xs text-[#64748B]">
                  Reference ID: <span className="font-mono font-medium text-[#635BFF]">{ticketId}</span>
                </p>
                <Button
                  className="mt-6"
                  variant="secondary"
                  onClick={() => {
                    setTicketId(null);
                    setMessage("");
                  }}
                >
                  Send another inquiry
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="name">Full Name</Label>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Jordan Taylor" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="email">Work Email</Label>
                    <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="jordan@company.com" />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="company">Company Name</Label>
                    <Input id="company" value={company} onChange={(e) => setCompany(e.target.value)} required placeholder="Acme Commerce Inc." />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="volume">Estimated Monthly Volume</Label>
                    <Input id="volume" value={monthlyVolume} onChange={(e) => setMonthlyVolume(e.target.value)} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="message">How can we help?</Label>
                  <Textarea
                    id="message"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    required
                    minLength={10}
                    placeholder="Tell us about your payment workflows, payout rails, or integration timeline..."
                  />
                </div>

                <Button type="submit" disabled={submitting}>
                  {submitting ? "Submitting..." : "Submit Inquiry"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </main>
      <PublicFooter />
    </div>
  );
}
