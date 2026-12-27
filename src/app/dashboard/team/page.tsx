"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2, Shield } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate } from "@/lib/utils";

interface TeamMember {
  id: string;
  role: string;
  status: string;
  invitedEmail: string | null;
  createdAt: string;
  user: { id: string; name: string; email: string } | null;
}

interface TeamResponse {
  currentRole: string;
  members: TeamMember[];
  auditLogs: Array<{
    id: string;
    actorEmail: string | null;
    action: string;
    resourceType: string;
    resourceId: string | null;
    createdAt: string;
  }>;
}

export default function TeamPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<TeamMember | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("DEVELOPER");
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<TeamResponse>({
    queryKey: ["team"],
    queryFn: async () => (await fetch("/api/v1/team")).json(),
  });

  const canManage = data?.currentRole === "OWNER" || data?.currentRole === "ADMIN";

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Invite failed");
      toast.success(
        json.inviteEmailSent
          ? "Team member invited and email sent"
          : "Team member invited (email preview logged cleanly)"
      );
      setOpen(false);
      setEmail("");
      queryClient.invalidateQueries({ queryKey: ["team"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to invite");
    } finally {
      setBusy(false);
    }
  }

  async function handleRoleChange(memberId: string, nextRole: string) {
    const res = await fetch(`/api/v1/team/${memberId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: nextRole }),
    });
    if (res.ok) {
      toast.success("Role updated");
      queryClient.invalidateQueries({ queryKey: ["team"] });
    } else {
      toast.error("Insufficient permission to update role");
    }
  }

  async function confirmRemoveMember() {
    if (!removeTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/team/${removeTarget.id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success("Member access revoked");
        setRemoveTarget(null);
        queryClient.invalidateQueries({ queryKey: ["team"] });
      } else {
        toast.error("Could not remove member");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            Team &amp; Audit Trail
          </h1>
          <p className="text-xs text-[#64748B]">
            Server-side RBAC across Owner, Admin, Developer, Finance, and Viewer roles.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Invite member
          </Button>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#635BFF]" /> Organization Members
            </CardTitle>
            <CardDescription>Your current role: {data?.currentRole || "—"}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            {isLoading ? (
              <div className="h-40 animate-pulse bg-[#FFFFFF]" />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-y border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2.5">Member</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {(data?.members ?? []).map((m) => (
                    <tr key={m.id} className="hover:bg-[#F7F8FA]">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#172033]">
                          {m.user?.name || m.invitedEmail || "Invited User"}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {m.user?.email || m.invitedEmail}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={m.status} />
                      </td>
                      <td className="px-4 py-2.5">
                        {canManage && m.role !== "OWNER" ? (
                          <Select
                            value={m.role}
                            onChange={(e) => handleRoleChange(m.id, e.target.value)}
                            className="h-8 w-32 text-xs"
                          >
                            <option value="ADMIN">ADMIN</option>
                            <option value="DEVELOPER">DEVELOPER</option>
                            <option value="FINANCE">FINANCE</option>
                            <option value="VIEWER">VIEWER</option>
                          </Select>
                        ) : (
                          <Badge>{m.role}</Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {canManage && m.role !== "OWNER" && (
                          <Button
                            size="sm"
                            variant="danger-outline"
                            onClick={() => setRemoveTarget(m)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Audit Log</CardTitle>
            <CardDescription>Immutable record of sensitive actions</CardDescription>
          </CardHeader>
          <CardContent className="max-h-96 space-y-2 overflow-y-auto text-xs">
            {(data?.auditLogs ?? []).map((log) => (
              <div
                key={log.id}
                className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-2.5"
              >
                <div className="font-mono text-[11px] font-medium text-[#635BFF]">
                  {log.action}
                </div>
                <div className="mt-0.5 text-[11px] text-[#475569]">
                  {log.actorEmail || "API Key"} · {log.resourceType}
                </div>
                <div className="text-[10px] text-[#94A3B8]">
                  {formatDate(log.createdAt, true)}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite Team Member</DialogTitle>
            <DialogDescription>Assign a role-based access policy.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleInvite} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Member Email</Label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="engineer@company.in"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Role</Label>
              <Select value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="ADMIN">Admin (Full management)</option>
                <option value="DEVELOPER">Developer (API keys, webhooks, payments)</option>
                <option value="FINANCE">Finance (Refunds, payouts, reports)</option>
                <option value="VIEWER">Viewer (Read-only)</option>
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>Send Invite</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
        title="Revoke Team Member"
        description={`Remove ${removeTarget?.user?.email || removeTarget?.invitedEmail} from this workspace?`}
        confirmLabel="Revoke Access"
        variant="danger"
        loading={busy}
        onConfirm={confirmRemoveMember}
      />
    </div>
  );
}
