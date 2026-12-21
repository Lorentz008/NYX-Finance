import { formatMoney } from "@nyx/financial-core";

export interface InvoicePdfInput {
  invoiceNumber: string;
  status: string;
  issueDate: Date;
  dueAt: Date | null;
  currency: string;
  businessName: string;
  businessLegalName?: string | null;
  businessEmail?: string | null;
  businessTaxLabel?: string | null;
  businessTaxValue?: string | null;
  customerName: string;
  customerEmail?: string | null;
  customerTaxId?: string | null;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  paymentTerms?: string | null;
  notes?: string | null;
  paymentUrl?: string | null;
  isSimulated?: boolean;
  items: Array<{
    description: string;
    quantityMilli: number;
    unitPriceMinor: number;
    taxMinor: number;
    lineTotalMinor: number;
  }>;
}

function pdfEscape(text: string): string {
  // Strip non-Latin1 safely and escape PDF parentheses/backslashes
  const ascii = text.replace(/[^\x20-\x7E]/g, " ");
  return ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Generates a self-contained PDF 1.4 binary buffer with clean typography & accurate xref offsets.
 */
export function generateInvoicePdfBuffer(input: InvoicePdfInput): Buffer {
  const lines: string[] = [];
  const drawText = (x: number, y: number, text: string, size = 10, bold = false) => {
    lines.push("BT");
    lines.push(`/${bold ? "F2" : "F1"} ${size} Tf`);
    lines.push(`1 0 0 1 ${x} ${y} Tm`);
    lines.push(`(${pdfEscape(text)}) Tj`);
    lines.push("ET");
  };
  const drawRule = (y: number) => {
    lines.push(`0.85 w 0.88 0.9 0.92 RG 50 ${y} m 545 ${y} l S`);
  };

  let y = 760;
  drawText(50, y, input.businessLegalName || input.businessName, 16, true);
  drawText(420, y, `INVOICE`, 16, true);
  y -= 18;
  drawText(50, y, input.businessEmail || "NYX Finance Billing", 9, false);
  drawText(420, y, `# ${input.invoiceNumber}`, 10, true);
  y -= 14;
  if (input.businessTaxValue) {
    drawText(50, y, `${input.businessTaxLabel || "Tax ID"}: ${input.businessTaxValue}`, 9, false);
  }
  drawText(420, y, `Status: ${input.status}${input.isSimulated ? " (TEST)" : ""}`, 9, false);

  y -= 24;
  drawRule(y);
  y -= 20;

  drawText(50, y, "BILL TO:", 9, true);
  drawText(330, y, "DETAILS:", 9, true);
  y -= 14;
  drawText(50, y, input.customerName, 10, true);
  drawText(330, y, `Issue Date: ${input.issueDate.toISOString().slice(0, 10)}`, 9, false);
  y -= 14;
  if (input.customerEmail) drawText(50, y, input.customerEmail, 9, false);
  if (input.dueAt) {
    drawText(330, y, `Due Date: ${input.dueAt.toISOString().slice(0, 10)}`, 9, false);
  }
  y -= 14;
  if (input.customerTaxId) drawText(50, y, `Tax ID: ${input.customerTaxId}`, 9, false);
  if (input.paymentTerms) drawText(330, y, `Terms: ${input.paymentTerms}`, 9, false);

  y -= 24;
  drawRule(y);
  y -= 16;

  // Table header
  drawText(50, y, "ITEM DESCRIPTION", 9, true);
  drawText(290, y, "QTY", 9, true);
  drawText(350, y, "UNIT PRICE", 9, true);
  drawText(435, y, "TAX", 9, true);
  drawText(490, y, "TOTAL", 9, true);
  y -= 10;
  drawRule(y);
  y -= 16;

  for (const item of input.items.slice(0, 18)) {
    const qty = (item.quantityMilli / 1000).toFixed(item.quantityMilli % 1000 === 0 ? 0 : 2);
    drawText(50, y, item.description.slice(0, 42), 9, false);
    drawText(290, y, qty, 9, false);
    drawText(350, y, `${input.currency} ${formatMoney(item.unitPriceMinor, input.currency)}`, 9, false);
    drawText(435, y, `${input.currency} ${formatMoney(item.taxMinor, input.currency)}`, 9, false);
    drawText(490, y, `${input.currency} ${formatMoney(item.lineTotalMinor, input.currency)}`, 9, true);
    y -= 16;
    if (y < 160) break;
  }

  y -= 8;
  drawRule(y);
  y -= 18;

  const balanceDue = Math.max(0, input.totalMinor - input.amountPaidMinor);
  drawText(360, y, `Subtotal:`, 9, false);
  drawText(460, y, `${input.currency} ${formatMoney(input.subtotalMinor, input.currency)}`, 9, false);
  y -= 14;
  if (input.discountMinor > 0) {
    drawText(360, y, `Discount:`, 9, false);
    drawText(460, y, `-${input.currency} ${formatMoney(input.discountMinor, input.currency)}`, 9, false);
    y -= 14;
  }
  drawText(360, y, `Tax:`, 9, false);
  drawText(460, y, `${input.currency} ${formatMoney(input.taxMinor, input.currency)}`, 9, false);
  y -= 16;
  drawText(360, y, `Invoice Total:`, 10, true);
  drawText(460, y, `${input.currency} ${formatMoney(input.totalMinor, input.currency)}`, 10, true);
  y -= 14;
  drawText(360, y, `Amount Paid:`, 9, false);
  drawText(460, y, `${input.currency} ${formatMoney(input.amountPaidMinor, input.currency)}`, 9, false);
  y -= 14;
  drawText(360, y, `Balance Due:`, 10, true);
  drawText(460, y, `${input.currency} ${formatMoney(balanceDue, input.currency)}`, 10, true);

  if (input.paymentUrl) {
    y -= 28;
    drawText(50, y, `Pay Online: ${input.paymentUrl}`, 9, true);
  }
  if (input.notes) {
    y -= 18;
    drawText(50, y, `Notes: ${input.notes.slice(0, 95)}`, 8, false);
  }

  const streamContent = lines.join("\n");
  const streamLen = Buffer.byteLength(streamContent, "utf8");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    `6 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  const header = "%PDF-1.4\n";
  const chunks: Buffer[] = [Buffer.from(header, "utf8")];
  const offsets: number[] = [0];
  let currentOffset = Buffer.byteLength(header, "utf8");

  for (const obj of objects) {
    offsets.push(currentOffset);
    const buf = Buffer.from(obj, "utf8");
    chunks.push(buf);
    currentOffset += buf.length;
  }

  const xrefStart = currentOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer =
    xrefLines.join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  chunks.push(Buffer.from(trailer, "utf8"));
  return Buffer.concat(chunks);
}
