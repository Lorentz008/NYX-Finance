"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, Upload, Download, AlertCircle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { CSV_PRESET_TEMPLATES, type CsvPresetTemplate } from "@/lib/integrations/csv/parser";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";

interface ImportedFileItem {
  id: string;
  fileName: string;
  importDomain: string;
  importStatus: string;
  totalRows: number;
  successfulRows: number;
  duplicateRows: number;
  failedRows: number;
  createdAt: string;
}

interface PreviewResult {
  headers: string[];
  suggestedMapping: Record<string, string>;
  totalRows: number;
  sampleRows: Record<string, string>[];
  sampleErrors: Array<{ rowNumber: number; reason: string }>;
}

export function CsvImportPanel() {
  const queryClient = useQueryClient();
  const [importDomain, setImportDomain] = useState("TRANSACTIONS");
  const [fileName, setFileName] = useState("");
  const [rawCsv, setRawCsv] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [selectedPreset, setSelectedPreset] = useState<CsvPresetTemplate | null>(null);
  const [busy, setBusy] = useState(false);

  function downloadSampleCsv(preset: CsvPresetTemplate) {
    const csvContent = `${preset.sampleHeaders.join(",")}\n`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${preset.id}-template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const { data } = useQuery<{ imports: ImportedFileItem[] }>({
    queryKey: ["csv-imports"],
    queryFn: async () => {
      const res = await fetch("/api/v1/imports");
      if (!res.ok) return { imports: [] };
      return res.json();
    },
  });

  async function handleFileSelect(file: File | undefined) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error("CSV file exceeds 5 MB maximum upload size.");
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setRawCsv(text);
    setPreview(null);
    setColumnMapping({});
  }

  async function handlePreview() {
    if (!rawCsv) {
      toast.error("Select a CSV file first.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: fileName || "upload.csv",
          rawCsv,
          importDomain,
          columnMapping: Object.keys(columnMapping).length > 0 ? columnMapping : undefined,
          preview: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Preview failed");
      setPreview(json.preview);
      setColumnMapping(json.preview.suggestedMapping || {});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not preview CSV");
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!rawCsv) return;
    setBusy(true);
    try {
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: fileName || "upload.csv",
          rawCsv,
          importDomain,
          columnMapping,
          preview: false,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Import failed");
      const imp = json.importedFile as ImportedFileItem;
      toast.success(
        `Import ${imp.importStatus}: ${imp.successfulRows} imported, ${imp.duplicateRows} duplicates skipped, ${imp.failedRows} failed`
      );
      setPreview(null);
      setRawCsv("");
      setFileName("");
      await queryClient.invalidateQueries({ queryKey: ["csv-imports"] });
      await queryClient.invalidateQueries({ queryKey: ["unified-payments"] });
      await queryClient.invalidateQueries({ queryKey: ["settlements"] });
      await queryClient.invalidateQueries({ queryKey: ["expenses"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  const imports = data?.imports ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileSpreadsheet className="h-4 w-4 text-[#635BFF]" /> CSV Ledger &amp; Statement Imports
        </CardTitle>
        <CardDescription>
          Upload payment exports, settlement batches, bank statements (to confirm Bank Verified payouts), or expenses with column mapping, duplicate detection, and downloadable error reports.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
            Auto-Mapped Provider &amp; Bank Presets
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CSV_PRESET_TEMPLATES.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setSelectedPreset(preset);
                  setImportDomain(preset.domain);
                  setPreview(null);
                }}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                  selectedPreset?.id === preset.id
                    ? "border-[#635BFF] bg-[#635BFF]/10 text-[#635BFF]"
                    : "border-[#E5E7EB] bg-[#FFFFFF] text-[#475569] hover:text-[#172033]"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {selectedPreset && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-2 text-[11px] text-[#475569]">
              <span>
                <strong className="text-[#172033]">{selectedPreset.region}:</strong> {selectedPreset.notes}{" "}
                <span className="text-[#64748B]">
                  ({selectedPreset.sampleHeaders.join(", ")})
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => downloadSampleCsv(selectedPreset)}
              >
                <Download className="mr-1 h-3 w-3" /> Sample Header CSV
              </Button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="csv-domain">Import Domain</Label>
            <select
              id="csv-domain"
              value={importDomain}
              onChange={(e) => {
                setImportDomain(e.target.value);
                setPreview(null);
              }}
              className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
            >
              <option value="TRANSACTIONS">Payment Transactions</option>
              <option value="SETTLEMENTS">Provider Settlements</option>
              <option value="PAYOUTS">Provider Payouts</option>
              <option value="BANK_STATEMENTS">Bank Statement Credits</option>
              <option value="EXPENSES">Business Expenses</option>
              <option value="REFUNDS">Refund Records</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="csv-file">CSV File (Max 5 MB)</Label>
            <label
              htmlFor="csv-file"
              className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs text-[#475569] hover:bg-[#F7F8FA]"
            >
              <Upload className="h-3.5 w-3.5 text-[#635BFF]" />
              <span className="truncate">{fileName || "Choose .csv file..."}</span>
              <input
                id="csv-file"
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => void handleFileSelect(e.target.files?.[0])}
              />
            </label>
          </div>

          <div className="flex items-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={!rawCsv || busy}
              onClick={() => void handlePreview()}
            >
              Preview &amp; Map
            </Button>
            {preview && (
              <Button type="button" disabled={busy} onClick={() => void handleCommit()}>
                {busy ? "Importing..." : `Import ${preview.totalRows} Row(s)`}
              </Button>
            )}
          </div>
        </div>

        {preview && (
          <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#172033]">
                Column Mapping Preview ({preview.totalRows} rows detected)
              </span>
              {preview.sampleErrors.length > 0 ? (
                <span className="inline-flex items-center gap-1 text-[#D97706]">
                  <AlertCircle className="h-3.5 w-3.5" /> {preview.sampleErrors.length} issue(s) in sample rows
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#16A36A]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Sample rows valid
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Object.entries(columnMapping).map(([canonical, sourceCol]) => (
                <div key={canonical} className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase text-[#64748B]">{canonical}</div>
                  <select
                    value={sourceCol}
                    onChange={(e) =>
                      setColumnMapping((prev) => ({ ...prev, [canonical]: e.target.value }))
                    }
                    className="h-8 w-full rounded border border-[#E5E7EB] bg-[#FFFFFF] px-2 text-xs"
                  >
                    <option value="">-- Unmapped --</option>
                    {preview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {imports.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-[#E5E7EB]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold uppercase text-[#64748B]">
                <tr>
                  <th className="px-3 py-2">File &amp; Domain</th>
                  <th className="px-3 py-2">Rows (OK / Dup / Err)</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Error Report</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {imports.map((imp) => (
                  <tr key={imp.id}>
                    <td className="px-3 py-2">
                      <div className="font-medium text-[#172033]">{imp.fileName}</div>
                      <div className="text-[10px] text-[#64748B]">
                        {imp.importDomain} · {imp.createdAt.slice(0, 10)}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-[#475569]">
                      {imp.totalRows} total ·{" "}
                      <span className="text-[#16A36A]">{imp.successfulRows} ok</span> ·{" "}
                      <span>{imp.duplicateRows} dup</span> ·{" "}
                      <span className="text-[#DC4545]">{imp.failedRows} err</span>
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={imp.importStatus} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      {imp.failedRows > 0 ? (
                        <a href={`/api/v1/imports/${imp.id}/error-report`}>
                          <Button variant="secondary" size="sm">
                            <Download className="mr-1 h-3 w-3" /> Errors CSV
                          </Button>
                        </a>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
