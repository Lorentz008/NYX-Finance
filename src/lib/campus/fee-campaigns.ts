import { z } from "zod";
import {
  currencyCodeSchema,
} from "@nyx/validation";
import {
  formatMoney,
  getCurrencyDecimals,
  parseMajorToMinor,
} from "@nyx/financial-core";
import { computeInvoiceTotals } from "@/lib/invoices/calculations";

export const campusStudentInputSchema = z.object({
  rollNumber: z.string().trim().min(1, "Roll / Application ID is required").max(48),
  name: z.string().trim().min(2, "Student name must be at least 2 characters").max(120),
  email: z.string().trim().toLowerCase().email("Valid student email is required"),
  phone: z.string().trim().max(24).optional().default(""),
  program: z.string().trim().max(80).optional().default(""),
  batch: z.string().trim().max(48).optional().default(""),
  tuitionMinor: z.number().int().nonnegative().max(1_000_000_000).default(0),
  hostelMinor: z.number().int().nonnegative().max(1_000_000_000).default(0),
  examMinor: z.number().int().nonnegative().max(1_000_000_000).default(0),
  otherMinor: z.number().int().nonnegative().max(1_000_000_000).default(0),
  waiverMinor: z.number().int().nonnegative().max(1_000_000_000).default(0),
});

export type CampusStudentInput = z.infer<typeof campusStudentInputSchema>;

export const campusRolloutRequestSchema = z.object({
  campaignTitle: z.string().trim().min(2).max(120),
  academicTerm: z.string().trim().min(2).max(64).default("2026-27"),
  currency: currencyCodeSchema.optional(),
  dueAt: z.string().optional(),
  allowPartial: z.boolean().default(true),
  feeChannel: z.enum(["DIRECT_BANK_UPI", "PROVIDER", "SANDBOX"]).default("DIRECT_BANK_UPI"),
  providerConnectionId: z.string().optional(),
  notes: z.string().trim().max(400).optional(),
  students: z.array(campusStudentInputSchema).min(1).max(250),
});

export function buildCampusFeeLineItems(student: CampusStudentInput) {
  const items: Array<{
    description: string;
    quantityMilli: number;
    unitPriceMinor: number;
    discountMinor: number;
    taxRateBps: number;
  }> = [];

  if (student.tuitionMinor > 0) {
    items.push({
      description: `Tuition Fee${student.program ? ` (${student.program})` : ""}`,
      quantityMilli: 1000,
      unitPriceMinor: student.tuitionMinor,
      discountMinor: 0,
      taxRateBps: 0,
    });
  }
  if (student.hostelMinor > 0) {
    items.push({
      description: "Hostel & Mess Fee",
      quantityMilli: 1000,
      unitPriceMinor: student.hostelMinor,
      discountMinor: 0,
      taxRateBps: 0,
    });
  }
  if (student.examMinor > 0) {
    items.push({
      description: "Examination & Lab Fee",
      quantityMilli: 1000,
      unitPriceMinor: student.examMinor,
      discountMinor: 0,
      taxRateBps: 0,
    });
  }
  if (student.otherMinor > 0) {
    items.push({
      description: "Academic / Development Fee",
      quantityMilli: 1000,
      unitPriceMinor: student.otherMinor,
      discountMinor: 0,
      taxRateBps: 0,
    });
  }

  if (items.length === 0) {
    throw new Error(`Student ${student.rollNumber} (${student.name}) must have a non-zero fee amount.`);
  }

  const totals = computeInvoiceTotals(items, student.waiverMinor);
  if (totals.totalMinor <= 0) {
    throw new Error(
      `Net payable amount after waiver for ${student.rollNumber} (${student.name}) must be greater than zero.`
    );
  }

  return totals;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeHeaderKey(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseFeeCellToMinor(raw: string | undefined, currency: string): number {
  const cleaned = (raw || "").trim().replace(/[₹$€£,\s]/g, "");
  if (!cleaned) return 0;
  return parseMajorToMinor(cleaned, currency, { allowZero: true });
}

export interface ParsedStudentCsvResult {
  students: CampusStudentInput[];
  errors: string[];
}

/**
 * Parses a pasted or uploaded student roster CSV strictly in integer minor units.
 * Supported headers (flexible):
 * rollNumber / roll_no / application_id, name / student_name, email, phone, program, batch,
 * tuition, hostel, exam, other / amount / fee, waiver / scholarship / discount.
 */
export function parseStudentRosterCsv(
  csvText: string,
  currency: string = "INR"
): ParsedStudentCsvResult {
  const rawLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length < 2) {
    return {
      students: [],
      errors: ["CSV must contain a header row and at least one student row."],
    };
  }

  const headers = splitCsvLine(rawLines[0]!).map(normalizeHeaderKey);
  const idx = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

  const rollIdx = idx(["rollnumber", "rollno", "roll", "applicationid", "studentid", "regno"]);
  const nameIdx = idx(["name", "studentname", "fullname"]);
  const emailIdx = idx(["email", "emailaddress", "studentemail"]);
  const phoneIdx = idx(["phone", "mobile", "phonenumber", "whatsapp", "guardianphone"]);
  const programIdx = idx(["program", "course", "branch", "department", "class"]);
  const batchIdx = idx(["batch", "year", "semester", "term", "section"]);
  const tuitionIdx = idx(["tuition", "tuitionfee"]);
  const hostelIdx = idx(["hostel", "hostelfee", "mess", "hostelmess"]);
  const examIdx = idx(["exam", "examfee", "lab", "examlab"]);
  const otherIdx = idx(["other", "otherfee", "amount", "fee", "totalfee", "development"]);
  const waiverIdx = idx(["waiver", "scholarship", "discount", "concession"]);

  if (rollIdx === -1 || nameIdx === -1 || emailIdx === -1) {
    return {
      students: [],
      errors: [
        "Missing required columns. Include at least: rollNumber, name, email, and fee columns (tuition/hostel/exam/amount).",
      ],
    };
  }

  const students: CampusStudentInput[] = [];
  const errors: string[] = [];
  const seenEmails = new Set<string>();
  const seenRolls = new Set<string>();

  for (let rowNum = 1; rowNum < rawLines.length; rowNum += 1) {
    const cols = splitCsvLine(rawLines[rowNum]!);
    const lineLabel = `Row ${rowNum + 1}`;
    try {
      const rollNumber = (cols[rollIdx] || "").trim();
      const name = (cols[nameIdx] || "").trim();
      const email = (cols[emailIdx] || "").trim().toLowerCase();

      if (!rollNumber || !name || !email) {
        errors.push(`${lineLabel}: rollNumber, name, and email are required.`);
        continue;
      }
      if (seenEmails.has(email)) {
        errors.push(`${lineLabel}: Duplicate email ${email} inside CSV.`);
        continue;
      }
      if (seenRolls.has(rollNumber.toUpperCase())) {
        errors.push(`${lineLabel}: Duplicate roll number ${rollNumber} inside CSV.`);
        continue;
      }

      const tuitionMinor = tuitionIdx >= 0 ? parseFeeCellToMinor(cols[tuitionIdx], currency) : 0;
      const hostelMinor = hostelIdx >= 0 ? parseFeeCellToMinor(cols[hostelIdx], currency) : 0;
      const examMinor = examIdx >= 0 ? parseFeeCellToMinor(cols[examIdx], currency) : 0;
      const otherMinor = otherIdx >= 0 ? parseFeeCellToMinor(cols[otherIdx], currency) : 0;
      const waiverMinor = waiverIdx >= 0 ? parseFeeCellToMinor(cols[waiverIdx], currency) : 0;

      const parsed = campusStudentInputSchema.parse({
        rollNumber,
        name,
        email,
        phone: phoneIdx >= 0 ? (cols[phoneIdx] || "").trim() : "",
        program: programIdx >= 0 ? (cols[programIdx] || "").trim() : "",
        batch: batchIdx >= 0 ? (cols[batchIdx] || "").trim() : "",
        tuitionMinor,
        hostelMinor,
        examMinor,
        otherMinor,
        waiverMinor,
      });

      // Validate total net payable > 0
      buildCampusFeeLineItems(parsed);

      seenEmails.add(email);
      seenRolls.add(rollNumber.toUpperCase());
      students.push(parsed);
    } catch (err) {
      errors.push(`${lineLabel}: ${err instanceof Error ? err.message : "Invalid row data"}`);
    }
  }

  return { students, errors };
}

export function generateStudentFeeCsvTemplate(currency: string = "INR"): string {
  const decimals = getCurrencyDecimals(currency);
  const sampleOne = decimals === 0 ? "1500" : "125000";
  const sampleHostel = decimals === 0 ? "400" : "42000";
  const sampleExam = decimals === 0 ? "100" : "5000";
  const sampleWaiver = decimals === 0 ? "200" : "25000";
  return [
    "rollNumber,name,email,phone,program,batch,tuition,hostel,exam,waiver",
    `2026CS001,Aarav Sharma,aarav.sharma@college.edu,9876543210,B.Tech CSE,2026,${sampleOne},${sampleHostel},${sampleExam},${sampleWaiver}`,
    `2026EC042,Ananya Verma,ananya.verma@college.edu,9811122334,B.Tech ECE,2026,${sampleOne},0,${sampleExam},0`,
  ].join("\r\n");
}

export function buildWhatsAppFeeReminderUrl(params: {
  phone?: string | null;
  studentName: string;
  rollNumber: string;
  campaignTitle: string;
  pendingMinor: number;
  currency: string;
  dueDateIso?: string | null;
  payUrl: string;
  orgName: string;
}): string {
  const amountText = formatMoney(params.pendingMinor, params.currency);
  const dueText = params.dueDateIso
    ? ` by ${new Date(params.dueDateIso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
    : "";

  const message =
    `Hello ${params.studentName} (Roll No: ${params.rollNumber}),\n\n` +
    `Your fee due for "${params.campaignTitle}" at ${params.orgName} is ${amountText}${dueText}.\n\n` +
    `Pay securely via UPI QR / Bank Transfer / Card here:\n${params.payUrl}`;

  const digits = (params.phone || "").replace(/[^\d]/g, "");
  // If a 10-digit Indian mobile number is provided without country code, default to 91
  const phoneDigits =
    digits.length === 10 && params.currency.toUpperCase() === "INR"
      ? `91${digits}`
      : digits;

  const base = phoneDigits ? `https://wa.me/${phoneDigits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(message)}`;
}

export interface CampusFeeSummaryBucket {
  currency: string;
  studentCount: number;
  totalBilledMinor: number;
  totalCollectedMinor: number;
  totalPendingMinor: number;
  totalWaiverMinor: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  overdueCount: number;
  collectionRatePct: number;
}

export function buildCampusFeeSummary(
  records: Array<{
    currency: string;
    amountMinor: number;
    amountPaidMinor: number;
    discountMinor: number;
    invoiceStatus: string;
    dueAt: Date | string | null;
  }>
): CampusFeeSummaryBucket[] {
  const byCurrency = new Map<string, CampusFeeSummaryBucket>();
  const now = Date.now();

  for (const r of records) {
    const code = r.currency.toUpperCase();
    let bucket = byCurrency.get(code);
    if (!bucket) {
      bucket = {
        currency: code,
        studentCount: 0,
        totalBilledMinor: 0,
        totalCollectedMinor: 0,
        totalPendingMinor: 0,
        totalWaiverMinor: 0,
        paidCount: 0,
        partialCount: 0,
        unpaidCount: 0,
        overdueCount: 0,
        collectionRatePct: 0,
      };
      byCurrency.set(code, bucket);
    }

    const paid = Math.min(r.amountMinor, Math.max(0, r.amountPaidMinor));
    const pending = Math.max(0, r.amountMinor - paid);

    bucket.studentCount += 1;
    bucket.totalBilledMinor += r.amountMinor;
    bucket.totalCollectedMinor += paid;
    bucket.totalPendingMinor += pending;
    bucket.totalWaiverMinor += Math.max(0, r.discountMinor);

    if (r.invoiceStatus === "PAID" || pending === 0) {
      bucket.paidCount += 1;
    } else if (paid > 0 || r.invoiceStatus === "PARTIALLY_PAID") {
      bucket.partialCount += 1;
    } else {
      bucket.unpaidCount += 1;
    }

    if (
      pending > 0 &&
      r.dueAt &&
      new Date(r.dueAt).getTime() < now &&
      r.invoiceStatus !== "CANCELLED"
    ) {
      bucket.overdueCount += 1;
    }
  }

  for (const bucket of byCurrency.values()) {
    bucket.collectionRatePct =
      bucket.totalBilledMinor > 0
        ? Math.round((bucket.totalCollectedMinor / bucket.totalBilledMinor) * 1000) / 10
        : 0;
  }

  return Array.from(byCurrency.values());
}
