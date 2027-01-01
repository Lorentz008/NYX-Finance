// Pure deterministic Indian KYC & Banking format + checksum validators
// (UIDAI Verhoeff for Aadhaar, NSDL structure for PAN, Mod-36 checksum for GSTIN, RBI IFSC format).

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const BANK_ACCOUNT_REGEX = /^[0-9]{9,18}$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const AADHAAR_REGEX = /^[2-9][0-9]{11}$/;

const PAN_ENTITY_LABELS: Record<string, string> = {
  P: "Individual / Proprietor",
  C: "Private / Public Company",
  H: "Hindu Undivided Family (HUF)",
  F: "Partnership Firm / LLP",
  T: "Trust",
  A: "Association of Persons (AOP)",
  B: "Body of Individuals (BOI)",
  L: "Local Authority",
  J: "Artificial Juridical Person",
  G: "Government",
};

export function validatePanNumber(rawPan: string): {
  valid: boolean;
  normalized: string;
  entityType?: string;
  error?: string;
} {
  const normalized = rawPan.trim().toUpperCase();
  if (!PAN_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Invalid PAN format. Expected 10 characters like AABCP1234D.",
    };
  }
  const typeChar = normalized[3]!;
  const entityType = PAN_ENTITY_LABELS[typeChar];
  if (!entityType) {
    return {
      valid: false,
      normalized,
      error: `Invalid PAN 4th character '${typeChar}'. Must denote entity status (P, C, F, H, T, etc.).`,
    };
  }
  return { valid: true, normalized, entityType };
}

// Official UIDAI Verhoeff permutation tables for 12-digit Aadhaar checksum validation
const VERHOEFF_D: number[][] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

const VERHOEFF_P: number[][] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verifyVerhoeffChecksum(digits: string): boolean {
  let c = 0;
  const len = digits.length;
  for (let i = 0; i < len; i++) {
    const ch = Number(digits[len - 1 - i]);
    if (Number.isNaN(ch)) return false;
    c = VERHOEFF_D[c]![VERHOEFF_P[i % 8]![ch]!]!;
  }
  return c === 0;
}

export function computeVerhoeffCheckDigit(elevenDigits: string): string {
  const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
  let c = 0;
  const len = elevenDigits.length;
  for (let i = 0; i < len; i++) {
    const ch = Number(elevenDigits[len - 1 - i]);
    c = VERHOEFF_D[c]![VERHOEFF_P[(i + 1) % 8]![ch]!]!;
  }
  return String(INV[c]!);
}

export function validateAadhaarNumber(rawAadhaar: string): {
  valid: boolean;
  masked: string;
  last4: string;
  error?: string;
} {
  const cleaned = rawAadhaar.replace(/[\s-]+/g, "");
  if (!AADHAAR_REGEX.test(cleaned)) {
    return {
      valid: false,
      masked: "",
      last4: "",
      error: "Invalid Aadhaar number. Must be 12 digits and cannot start with 0 or 1.",
    };
  }
  if (/^(\d)\1{11}$/.test(cleaned)) {
    return {
      valid: false,
      masked: "",
      last4: "",
      error: "Dummy repeating-digit Aadhaar numbers are rejected.",
    };
  }
  if (!verifyVerhoeffChecksum(cleaned)) {
    return {
      valid: false,
      masked: "",
      last4: "",
      error: "Invalid Aadhaar number (UIDAI Verhoeff checksum failed).",
    };
  }
  const last4 = cleaned.slice(-4);
  return {
    valid: true,
    masked: `XXXX-XXXX-${last4}`,
    last4,
  };
}

const GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function computeGstinCheckDigit(first14: string): string {
  let factor = 2;
  let sum = 0;
  const n = GSTIN_CHARSET.length; // 36
  for (let i = first14.length - 1; i >= 0; i--) {
    const codePoint = GSTIN_CHARSET.indexOf(first14[i]!);
    if (codePoint < 0) return "";
    let addend = factor * codePoint;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / n) + (addend % n);
    sum += addend;
  }
  const remainder = sum % n;
  const checkCodePoint = (n - remainder) % n;
  return GSTIN_CHARSET[checkCodePoint] || "";
}

export function validateGstin(
  rawGstin: string,
  expectedPan?: string | null
): {
  valid: boolean;
  normalized: string;
  embeddedPan?: string;
  error?: string;
} {
  const normalized = rawGstin.trim().toUpperCase();
  if (!GSTIN_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Invalid GSTIN format. Expected 15 characters like 27AABCP1234D1Z5.",
    };
  }
  const stateCode = Number.parseInt(normalized.slice(0, 2), 10);
  if ((stateCode < 1 || stateCode > 38) && stateCode !== 97) {
    return {
      valid: false,
      normalized,
      error: "Invalid Indian state code prefix in GSTIN.",
    };
  }
  const embeddedPan = normalized.slice(2, 12);
  if (expectedPan && expectedPan.trim()) {
    const normPan = expectedPan.trim().toUpperCase();
    if (embeddedPan !== normPan) {
      return {
        valid: false,
        normalized,
        embeddedPan,
        error: `GSTIN embedded PAN (${embeddedPan}) does not match entered PAN (${normPan}).`,
      };
    }
  }
  const expectedCheck = computeGstinCheckDigit(normalized.slice(0, 14));
  if (!expectedCheck || normalized[14] !== expectedCheck) {
    return {
      valid: false,
      normalized,
      embeddedPan,
      error: "Invalid GSTIN check digit (Mod-36 checksum failed).",
    };
  }
  return { valid: true, normalized, embeddedPan };
}

export function validateIndianBankAccount(rawAccount: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = rawAccount.replace(/\s+/g, "");
  if (!BANK_ACCOUNT_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Bank account number must be 9 to 18 numeric digits.",
    };
  }
  if (/^(\d)\1+$/.test(normalized) || normalized === "1234567890" || normalized === "0123456789") {
    return {
      valid: false,
      normalized,
      error: "Enter a real bank account number (sequential or repeated dummy digits rejected).",
    };
  }
  return { valid: true, normalized };
}

export function validateIfscFormat(rawIfsc: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = rawIfsc.trim().toUpperCase();
  if (!IFSC_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Invalid IFSC code. Must be 11 characters with 0 as 5th character (e.g. HDFC0000123).",
    };
  }
  return { valid: true, normalized };
}

export interface IfscDirectoryDetails {
  ifsc: string;
  bank: string;
  branch: string;
  address: string;
  city: string;
  district: string;
  state: string;
  micr: string | null;
  neft: boolean;
  imps: boolean;
  rtgs: boolean;
  upi: boolean;
}

export async function lookupIfscDirectory(rawIfsc: string): Promise<
  | { found: true; details: IfscDirectoryDetails }
  | { found: false; notInDirectory: boolean; error: string }
> {
  const fmt = validateIfscFormat(rawIfsc);
  if (!fmt.valid) {
    return { found: false, notInDirectory: true, error: fmt.error! };
  }

  try {
    const res = await fetch(`https://ifsc.razorpay.com/${encodeURIComponent(fmt.normalized)}`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(6_000),
    });

    if (res.status === 404) {
      return {
        found: false,
        notInDirectory: true,
        error: `IFSC code ${fmt.normalized} was not found in the RBI / NPCI bank directory.`,
      };
    }

    if (!res.ok) {
      return {
        found: false,
        notInDirectory: false,
        error: `RBI IFSC directory temporarily returned HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as Record<string, unknown>;
    return {
      found: true,
      details: {
        ifsc: String(data.IFSC || fmt.normalized),
        bank: String(data.BANK || ""),
        branch: String(data.BRANCH || ""),
        address: String(data.ADDRESS || ""),
        city: String(data.CITY || ""),
        district: String(data.DISTRICT || ""),
        state: String(data.STATE || ""),
        micr: typeof data.MICR === "string" && data.MICR ? data.MICR : null,
        neft: data.NEFT !== false,
        imps: data.IMPS !== false,
        rtgs: data.RTGS !== false,
        upi: Boolean(data.UPI),
      },
    };
  } catch {
    return {
      found: false,
      notInDirectory: false,
      error: "Could not reach RBI IFSC directory right now.",
    };
  }
}
