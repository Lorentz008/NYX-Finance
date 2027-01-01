import { getCurrencyDecimals } from "@nyx/financial-core";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toMajorDecimal(amountMinor: number, currency: string): string {
  const decimals = getCurrencyDecimals(currency);
  const abs = Math.abs(Math.trunc(amountMinor));
  if (decimals === 0) return String(abs);
  const scale = 10 ** decimals;
  const whole = Math.floor(abs / scale);
  const frac = String(abs % scale).padStart(decimals, "0");
  return `${whole}.${frac}`;
}

function toMajorNumber(amountMinor: number, currency: string): number {
  const decimals = getCurrencyDecimals(currency);
  return Math.round((Math.trunc(amountMinor) / 10 ** decimals) * 100) / 100;
}

export function buildTallyPrimeEnvelopeXml(params: {
  companyName: string;
  transactions: Array<{
    id: string;
    provider: string;
    transactionType: string;
    status: string;
    externalTransactionId: string;
    externalPayoutRef: string | null;
    netAmountMinor: number;
    currency: string;
    transactionDate: Date;
    customerName?: string | null;
  }>;
  expenses: Array<{
    id: string;
    vendor: string;
    category: string;
    amountMinor: number;
    currency: string;
    expenseDate: Date;
    description: string | null;
  }>;
}): string {
  const tallyDate = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const vouchers: string[] = [];

  for (const t of params.transactions) {
    const isRefund = t.transactionType === "REFUND" || t.status === "REFUNDED";
    const vchType = isRefund ? "Payment" : "Receipt";
    const amountStr = toMajorDecimal(t.netAmountMinor, t.currency);
    const partyLedger = t.customerName?.trim() || "Sundry Debtors";
    const clearingLedger = `${t.provider.toUpperCase()} Clearing Account`;
    const narration = `${t.externalTransactionId}${t.externalPayoutRef ? ` UTR:${t.externalPayoutRef}` : ""}`;

    const debitLedger = isRefund ? partyLedger : clearingLedger;
    const creditLedger = isRefund ? clearingLedger : partyLedger;

    vouchers.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${vchType}" ACTION="Create">
            <DATE>${tallyDate(t.transactionDate)}</DATE>
            <VOUCHERTYPENAME>${vchType}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(t.externalTransactionId)}</VOUCHERNUMBER>
            <NARRATION>${escapeXml(narration)}</NARRATION>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(debitLedger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>-${amountStr}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(creditLedger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${amountStr}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>
        </TALLYMESSAGE>`);
  }

  for (const e of params.expenses) {
    const amountStr = toMajorDecimal(e.amountMinor, e.currency);
    const narration = `${e.vendor}${e.description ? ` - ${e.description}` : ""}`;
    vouchers.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Payment" ACTION="Create">
            <DATE>${tallyDate(e.expenseDate)}</DATE>
            <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(e.id.slice(0, 20))}</VOUCHERNUMBER>
            <NARRATION>${escapeXml(narration)}</NARRATION>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(e.category)} Expense</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>-${amountStr}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(e.vendor)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${amountStr}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>
        </TALLYMESSAGE>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(params.companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
${vouchers.join("\n")}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>
`;
}

export function buildGstEInvoiceJsonPayload(params: {
  seller: {
    legalName: string;
    tradeName: string;
    gstin: string | null;
    addressLine1?: string | null;
    city?: string | null;
    stateCode?: string | null;
    postalCode?: string | null;
    email?: string | null;
  };
  invoices: Array<{
    invoiceNumber: string;
    issueDate: Date;
    currency: string;
    subtotalMinor: number;
    discountMinor: number;
    taxMinor: number;
    amountMinor: number;
    customer: {
      name: string;
      email: string;
      taxId: string | null;
      billingAddress?: unknown;
    } | null;
    items: Array<{
      description: string;
      quantityMilli: number;
      unitPriceMinor: number;
      discountMinor: number;
      taxRateBps: number;
      taxMinor: number;
      lineTotalMinor: number;
      product?: {
        taxCode: string | null;
        type: string;
      } | null;
    }>;
  }>;
  creditNotes?: Array<{
    creditNoteNumber: string;
    issueDate: Date;
    currency: string;
    amountMinor: number;
    taxMinor?: number;
    originalInvoiceNumber?: string | null;
    originalInvoiceDate?: Date | null;
    reason?: string | null;
    customer: {
      name: string;
      email: string;
      taxId: string | null;
      billingAddress?: unknown;
    } | null;
    items?: Array<{
      description: string;
      quantityMilli: number;
      unitPriceMinor: number;
      discountMinor: number;
      taxRateBps: number;
      taxMinor: number;
      lineTotalMinor: number;
      product?: {
        taxCode: string | null;
        type: string;
      } | null;
    }>;
  }>;
}) {
  const sellerGstin = (params.seller.gstin || "").trim().toUpperCase() || "URP";
  const sellerStateCode =
    sellerGstin.length >= 2 && /^\d{2}/.test(sellerGstin)
      ? sellerGstin.slice(0, 2)
      : params.seller.stateCode || "27";

  const invEntries = params.invoices.map((inv) => {
    const d = inv.issueDate;
    const docDate = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
    const buyerGstin = (inv.customer?.taxId || "").trim().toUpperCase() || "URP";
    const buyerStateCode =
      buyerGstin.length >= 2 && /^\d{2}/.test(buyerGstin)
        ? buyerGstin.slice(0, 2)
        : sellerStateCode;

    const isExport = inv.currency.toUpperCase() !== "INR" || (inv.taxMinor === 0 && buyerGstin === "URP" && inv.currency !== "INR");
    const isB2B = buyerGstin !== "URP" && buyerGstin.length === 15;
    const isIntraState = !isExport && buyerStateCode === sellerStateCode;

    const taxTotal = toMajorNumber(inv.taxMinor, inv.currency);
    const cgstAmt = isIntraState ? Math.round((taxTotal / 2) * 100) / 100 : 0;
    const sgstAmt = isIntraState ? Math.round((taxTotal - cgstAmt) * 100) / 100 : 0;
    const igstAmt = isIntraState ? 0 : taxTotal;

    const addrObj =
      inv.customer?.billingAddress &&
      typeof inv.customer.billingAddress === "object" &&
      !Array.isArray(inv.customer.billingAddress)
        ? (inv.customer.billingAddress as Record<string, unknown>)
        : {};

    return {
      Version: "1.03",
      TranDtls: {
        TaxSch: "GST",
        SupTyp: isExport ? "EXPWOP" : isB2B ? "B2B" : "B2C",
        RegRev: "N",
      },
      DocDtls: {
        Typ: "INV",
        No: inv.invoiceNumber,
        Dt: docDate,
      },
      SellerDtls: {
        Gstin: sellerGstin,
        LglNm: params.seller.legalName,
        TrdNm: params.seller.tradeName,
        Addr1: params.seller.addressLine1 || "Registered Studio Address",
        Loc: params.seller.city || "Mumbai",
        Pin: Number.parseInt(params.seller.postalCode || "400001", 10) || 400001,
        Stcd: sellerStateCode,
        Em: params.seller.email || undefined,
      },
      BuyerDtls: {
        Gstin: buyerGstin,
        LglNm: inv.customer?.name || "Buyer",
        Pos: buyerStateCode,
        Addr1: typeof addrObj.line1 === "string" && addrObj.line1 ? addrObj.line1 : "Customer Address",
        Loc: typeof addrObj.city === "string" && addrObj.city ? addrObj.city : params.seller.city || "Mumbai",
        Pin: Number.parseInt(typeof addrObj.postalCode === "string" ? addrObj.postalCode : "400001", 10) || 400001,
        Stcd: buyerStateCode,
        Em: inv.customer?.email || undefined,
      },
      ItemList: inv.items.map((item, idx) => {
        const qty = Math.max(0.001, Math.round(item.quantityMilli) / 1000);
        const itemTax = toMajorNumber(item.taxMinor, inv.currency);
        const itemTotal = toMajorNumber(item.lineTotalMinor, inv.currency);
        const assAmt = Math.max(0, Math.round((itemTotal - itemTax) * 100) / 100);
        const gstRt = Math.round((item.taxRateBps / 100) * 100) / 100;
        const iCgst = isIntraState ? Math.round((itemTax / 2) * 100) / 100 : 0;
        const iSgst = isIntraState ? Math.round((itemTax - iCgst) * 100) / 100 : 0;
        const iIgst = isIntraState ? 0 : itemTax;
        const isService = item.product?.type === "SERVICE";
        const rawCode = item.product?.taxCode?.trim() || "";
        const resolvedHsn = /^\d{4,8}$/.test(rawCode)
          ? rawCode
          : isService
            ? "9983"
            : "6204";

        return {
          SlNo: String(idx + 1),
          PrdDesc: item.description.slice(0, 200),
          IsServc: isService ? "Y" : "N",
          HsnCd: resolvedHsn,
          Qty: qty,
          Unit: isService ? "OTH" : "NOS",
          UnitPrice: toMajorNumber(item.unitPriceMinor, inv.currency),
          TotAmt: assAmt + toMajorNumber(item.discountMinor, inv.currency),
          Discount: toMajorNumber(item.discountMinor, inv.currency),
          AssAmt: assAmt,
          GstRt: gstRt,
          IgstAmt: iIgst,
          CgstAmt: iCgst,
          SgstAmt: iSgst,
          TotItemVal: itemTotal,
        };
      }),
      ValDtls: {
        AssVal: toMajorNumber(inv.subtotalMinor, inv.currency),
        CgstVal: cgstAmt,
        SgstVal: sgstAmt,
        IgstVal: igstAmt,
        Discount: toMajorNumber(inv.discountMinor, inv.currency),
        TotInvVal: toMajorNumber(inv.amountMinor, inv.currency),
      },
    };
  });

  const crnEntries = (params.creditNotes ?? []).map((cn) => {
    const d = cn.issueDate;
    const docDate = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
    const buyerGstin = (cn.customer?.taxId || "").trim().toUpperCase() || "URP";
    const buyerStateCode =
      buyerGstin.length >= 2 && /^\d{2}/.test(buyerGstin)
        ? buyerGstin.slice(0, 2)
        : sellerStateCode;

    const isExport = cn.currency.toUpperCase() !== "INR" && buyerGstin === "URP";
    const isB2B = buyerGstin !== "URP" && buyerGstin.length === 15;
    const isIntraState = !isExport && buyerStateCode === sellerStateCode;

    const totalMajor = toMajorNumber(cn.amountMinor, cn.currency);
    const inferredTaxMinor =
      typeof cn.taxMinor === "number"
        ? cn.taxMinor
        : Math.round((cn.amountMinor * 12) / 112);
    const taxTotal = toMajorNumber(inferredTaxMinor, cn.currency);
    const assTotal = Math.max(0, Math.round((totalMajor - taxTotal) * 100) / 100);
    const cgstAmt = isIntraState ? Math.round((taxTotal / 2) * 100) / 100 : 0;
    const sgstAmt = isIntraState ? Math.round((taxTotal - cgstAmt) * 100) / 100 : 0;
    const igstAmt = isIntraState ? 0 : taxTotal;

    const addrObj =
      cn.customer?.billingAddress &&
      typeof cn.customer.billingAddress === "object" &&
      !Array.isArray(cn.customer.billingAddress)
        ? (cn.customer.billingAddress as Record<string, unknown>)
        : {};

    const origDate = cn.originalInvoiceDate
      ? `${String(cn.originalInvoiceDate.getUTCDate()).padStart(2, "0")}/${String(cn.originalInvoiceDate.getUTCMonth() + 1).padStart(2, "0")}/${cn.originalInvoiceDate.getUTCFullYear()}`
      : docDate;

    const itemList =
      cn.items && cn.items.length > 0
        ? cn.items.map((item, idx) => {
            const qty = Math.max(0.001, Math.round(item.quantityMilli) / 1000);
            const itemTax = toMajorNumber(item.taxMinor, cn.currency);
            const itemTotal = toMajorNumber(item.lineTotalMinor, cn.currency);
            const assAmt = Math.max(0, Math.round((itemTotal - itemTax) * 100) / 100);
            const gstRt = Math.round((item.taxRateBps / 100) * 100) / 100;
            const iCgst = isIntraState ? Math.round((itemTax / 2) * 100) / 100 : 0;
            const iSgst = isIntraState ? Math.round((itemTax - iCgst) * 100) / 100 : 0;
            const iIgst = isIntraState ? 0 : itemTax;
            const isService = item.product?.type === "SERVICE";
            const rawCode = item.product?.taxCode?.trim() || "";
            const resolvedHsn = /^\d{4,8}$/.test(rawCode)
              ? rawCode
              : isService
                ? "9983"
                : "6204";

            return {
              SlNo: String(idx + 1),
              PrdDesc: item.description.slice(0, 200),
              IsServc: isService ? "Y" : "N",
              HsnCd: resolvedHsn,
              Qty: qty,
              Unit: isService ? "OTH" : "NOS",
              UnitPrice: toMajorNumber(item.unitPriceMinor, cn.currency),
              TotAmt: assAmt + toMajorNumber(item.discountMinor, cn.currency),
              Discount: toMajorNumber(item.discountMinor, cn.currency),
              AssAmt: assAmt,
              GstRt: gstRt,
              IgstAmt: iIgst,
              CgstAmt: iCgst,
              SgstAmt: iSgst,
              TotItemVal: itemTotal,
            };
          })
        : [
            {
              SlNo: "1",
              PrdDesc: (cn.reason || "Order Refund / Credit Note").slice(0, 200),
              IsServc: "N",
              HsnCd: "6204",
              Qty: 1,
              Unit: "NOS",
              UnitPrice: assTotal,
              TotAmt: assTotal,
              Discount: 0,
              AssAmt: assTotal,
              GstRt: assTotal > 0 ? Math.round(((taxTotal / assTotal) * 100) * 100) / 100 : 12,
              IgstAmt: igstAmt,
              CgstAmt: cgstAmt,
              SgstAmt: sgstAmt,
              TotItemVal: totalMajor,
            },
          ];

    return {
      Version: "1.03",
      TranDtls: {
        TaxSch: "GST",
        SupTyp: isExport ? "EXPWOP" : isB2B ? "B2B" : "B2C",
        RegRev: "N",
      },
      DocDtls: {
        Typ: "CRN",
        No: cn.creditNoteNumber,
        Dt: docDate,
      },
      ...(cn.originalInvoiceNumber
        ? {
            RefDtls: {
              PrecDocDtls: [
                {
                  InvNo: cn.originalInvoiceNumber,
                  InvDt: origDate,
                },
              ],
            },
          }
        : {}),
      SellerDtls: {
        Gstin: sellerGstin,
        LglNm: params.seller.legalName,
        TrdNm: params.seller.tradeName,
        Addr1: params.seller.addressLine1 || "Registered Studio Address",
        Loc: params.seller.city || "Mumbai",
        Pin: Number.parseInt(params.seller.postalCode || "400001", 10) || 400001,
        Stcd: sellerStateCode,
        Em: params.seller.email || undefined,
      },
      BuyerDtls: {
        Gstin: buyerGstin,
        LglNm: cn.customer?.name || "Buyer",
        Pos: buyerStateCode,
        Addr1: typeof addrObj.line1 === "string" && addrObj.line1 ? addrObj.line1 : "Customer Address",
        Loc: typeof addrObj.city === "string" && addrObj.city ? addrObj.city : params.seller.city || "Mumbai",
        Pin: Number.parseInt(typeof addrObj.postalCode === "string" ? addrObj.postalCode : "400001", 10) || 400001,
        Stcd: buyerStateCode,
        Em: cn.customer?.email || undefined,
      },
      ItemList: itemList,
      ValDtls: {
        AssVal: assTotal,
        CgstVal: cgstAmt,
        SgstVal: sgstAmt,
        IgstVal: igstAmt,
        Discount: 0,
        TotInvVal: totalMajor,
      },
    };
  });

  return [...invEntries, ...crnEntries];
}
