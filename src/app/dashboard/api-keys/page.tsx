"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, KeyRound, Copy, Trash2, ShieldAlert } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate } from "@/lib/utils";

interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  mode: "TEST" | "LIVE";
  scopes: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export default function ApiKeysPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRow | null>(null);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"TEST" | "LIVE">("TEST");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<{ apiKeys: ApiKeyRow[] }>({
    queryKey: ["api-keys"],
    queryFn: async () => (await fetch("/api/v1/api-keys")).json(),
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, mode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to create API key");
      setRevealedKey(json.rawKey);
      setOpen(false);
      setName("");
      toast.success("API key generated");
      queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error creating key");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRevoke() {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/api-keys/${revokeTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to revoke key");
      toast.success("API key revoked");
      setRevokeTarget(null);
      queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    } catch {
      toast.error("Failed to revoke key");
    } finally {
      setBusy(false);
    }
  }

  const keys = data?.apiKeys ?? [];

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">API Keys</h1>
          <p className="text-xs text-[#64748B]">
            Keys are hashed using SHA-256 at rest. Secret tokens are revealed once upon creation.
          </p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Generate API key
        </Button>
      </div>

      {revealedKey && (
        <div className="rounded-xl border border-slate-800 bg-[#0F172A] p-4 text-slate-100">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-emerald-400">
                Save this secret API key now — it cannot be displayed again
              </div>
              <div className="mt-2 rounded-lg bg-[#1E293B] px-3 py-2 font-mono text-xs text-white">
                {revealedKey}
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  navigator.clipboard.writeText(revealedKey);
                  toast.success("API key copied");
                }}
              >
                <Copy className="h-3.5 w-3.5" /> Copy
              </Button>
              <Button size="sm" variant="ghost" className="text-slate-300" onClick={() => setRevealedKey(null)}>
                Dismiss
              </Button>
            </div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="h-48 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : keys.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title="No API keys created"
          description="Generate a sandbox test key to authenticate REST API requests."
          action={<Button onClick={() => setOpen(true)}>Generate API key</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Key Name</th>
                  <th className="px-4 py-2.5">Prefix</th>
                  <th className="px-4 py-2.5">Mode</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Last Used</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {keys.map((k) => (
                  <tr key={k.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-medium text-[#172033]">{k.name}</td>
                    <td className="px-4 py-2.5 font-mono text-[#635BFF]">{k.keyPrefix}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant={k.mode === "TEST" ? "warning" : "success"}>{k.mode}</Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      {k.revokedAt ? (
                        <Badge variant="danger">Revoked</Badge>
                      ) : (
                        <Badge variant="success">Active</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[#64748B]">{formatDate(k.lastUsedAt, true)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {!k.revokedAt && (
                        <Button size="sm" variant="danger-outline" onClick={() => setRevokeTarget(k)}>
                          <Trash2 className="h-3.5 w-3.5" /> Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <div className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] p-3 text-xs text-[#64748B]">
        <ShieldAlert className="h-4 w-4 text-[#D97706]" />
        <span>Never commit API keys to source control or expose them in browser-side bundles.</span>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Generate API Key</DialogTitle>
            <DialogDescription>Choose key name and environment mode.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Key Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="Backend Server Integration"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Mode</Label>
              <Select value={mode} onChange={(e) => setMode(e.target.value as "TEST" | "LIVE")}>
                <option value="TEST">TEST (Sandbox Mock Provider)</option>
                <option value="LIVE">LIVE (Requires Configured PSP)</option>
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>Generate Key</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(o) => !o && setRevokeTarget(null)}
        title="Revoke API Key"
        description={`Immediately revoke "${revokeTarget?.name}" (${revokeTarget?.keyPrefix})? Any server calling NYX with this key will receive 401 Unauthorized.`}
        confirmLabel="Revoke Key"
        variant="danger"
        loading={busy}
        onConfirm={handleConfirmRevoke}
      />
    </div>
  );
}
