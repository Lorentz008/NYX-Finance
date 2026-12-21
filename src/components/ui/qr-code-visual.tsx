"use client";

import React, { useMemo } from "react";
import { Download, Printer } from "lucide-react";
import { generateQrMatrix } from "@/lib/qr-matrix";
import { Button } from "./button";

export function QrCodeVisual({
  title,
  qrImageUrl,
  qrPayload,
  size = 180,
}: {
  title: string;
  qrImageUrl?: string | null;
  qrPayload?: string | null;
  size?: number;
}) {
  const matrix = useMemo(() => {
    if (qrImageUrl || !qrPayload) return null;
    try {
      return generateQrMatrix(qrPayload);
    } catch {
      return null;
    }
  }, [qrImageUrl, qrPayload]);

  function handleDownloadPng() {
    if (qrImageUrl) {
      window.open(qrImageUrl, "_blank", "noopener,noreferrer");
      return;
    }
    if (!matrix) return;

    const scale = 8;
    const quiet = 4;
    const dim = (matrix.length + quiet * 2) * scale;
    const canvas = document.createElement("canvas");
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = "#172033";

    matrix.forEach((row, r) => {
      row.forEach((dark, c) => {
        if (dark) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      });
    });

    const link = document.createElement("a");
    link.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "nyx-qr"}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  function handlePrint() {
    window.print();
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3">
        {qrImageUrl ? (
          // Official provider-hosted QR image returned by Razorpay API
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrImageUrl}
            alt={title}
            width={size}
            height={size}
            className="h-auto w-auto max-w-[200px] rounded-md"
          />
        ) : matrix ? (
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${matrix.length + 8} ${matrix.length + 8}`}
            role="img"
            aria-label={`QR code for ${title}`}
          >
            <rect width={matrix.length + 8} height={matrix.length + 8} fill="#FFFFFF" />
            {matrix.map((row, r) =>
              row.map((dark, c) =>
                dark ? (
                  <rect
                    key={`${r}-${c}`}
                    x={c + 4}
                    y={r + 4}
                    width={1}
                    height={1}
                    fill="#172033"
                  />
                ) : null
              )
            )}
          </svg>
        ) : (
          <div className="flex h-40 w-40 items-center justify-center text-center text-[11px] text-[#64748B]">
            QR unavailable
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={handleDownloadPng}>
          <Download className="mr-1.5 h-3.5 w-3.5" /> Download PNG
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={handlePrint}>
          <Printer className="mr-1.5 h-3.5 w-3.5" /> Print
        </Button>
      </div>
    </div>
  );
}
