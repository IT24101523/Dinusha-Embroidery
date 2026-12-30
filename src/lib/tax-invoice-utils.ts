/**
 * Sri Lanka IRD Gazette Extraordinary No. 2481/22 (March 27, 2026 — Effective July 01, 2026)
 * Value Added Tax Act, No. 14 of 2002 — Tax Invoice Specification Helpers
 */

export interface SupplierTaxProfile {
  supplierLegalName: string;
  companyRegNo: string;
  supplierTin: string; // 9 digits strictly per Gazette 2481/22 Sec 2.1(a)
  supplierAddress: string;
  supplierPhone: string;
  supplierEmail: string;
  branchCode: string; // "QQQQ" in YYMMM_QQQQ_XXXXX (1-15 alphanumeric, no spaces)
  defaultVatRate: number; // e.g., 18
  nextTaxSerialNo: number;
  usdBankDetails: string;
  defaultPlaceOfSupply: string;
}

export interface CustomerTaxProfile {
  isTaxCustomer: boolean;
  taxTin: string; // 9 digits strictly per Gazette 2481/22 Sec 3.1(a)
  taxLegalName: string;
  taxAddress: string;
  taxPhone: string;
  defaultVatRate: number;
}

export interface InputVatPurchaseRecord {
  id: string;
  month: string; // YYYY-MM
  date: string; // YYYY-MM-DD
  supplierName: string;
  supplierTin: string;
  taxInvoiceNo: string;
  description: string;
  valueExclVatLkr: number;
  vatRate: number;
  vatAmountLkr: number;
  totalInclVatLkr: number;
  createdAt: string;
}

export interface TaxComplianceStore {
  supplierProfile: SupplierTaxProfile;
  customerProfiles: Record<string, CustomerTaxProfile>;
  inputVatRecords: InputVatPurchaseRecord[];
}

export const DEFAULT_SUPPLIER_TAX_PROFILE: SupplierTaxProfile = {
  supplierLegalName: 'DINUSHA EMBROIDERY INTERNATIONAL (PVT) LTD',
  companyRegNo: 'PV 00361936',
  supplierTin: '243252067',
  supplierAddress: 'No. 177/5, New Kandy Road, Weliweriya West, Weliweriya',
  supplierPhone: '0332256157',
  supplierEmail: 'dinushaemb@gmail.com',
  branchCode: 'DINUE',
  defaultVatRate: 18,
  nextTaxSerialNo: 1,
  usdBankDetails: '',
  defaultPlaceOfSupply: 'Weliweriya',
};

export const EMPTY_TAX_COMPLIANCE_STORE: TaxComplianceStore = {
  supplierProfile: { ...DEFAULT_SUPPLIER_TAX_PROFILE },
  customerProfiles: {},
  inputVatRecords: [],
};

/**
 * Strips any legacy "-7000" VAT suffix, whitespace, or punctuation and extracts the 9-digit CGIR TIN.
 */
export function normalizeTin9(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/-7000$/i, '')
    .replace(/\D/g, '');
  return cleaned.slice(0, 9);
}

export function isValidTin9(raw?: string | null): boolean {
  return /^\d{9}$/.test(normalizeTin9(raw));
}

export function normalizeCustomerTaxKey(idOrName?: string | null): string {
  return String(idOrName || '')
    .replace(/^erp-comp-/, '')
    .trim()
    .toLowerCase();
}

const MONTH_3_UPPER = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];

/**
 * Generates strict Gazette 2481/22 Sec 4.1(a) Serial Number:
 *   YYMMM_QQQQ_XXXXX  (no spaces, max 40 chars, purely numeric XXXXX)
 * Example: 26DEC_DINUE_00001
 */
export function generateGazetteTaxInvoiceNo(
  isoDate: string,
  branchCode = 'DINUE',
  serialNum = 1
): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const now = new Date();
  const yearFull = m ? parseInt(m[1], 10) : now.getFullYear();
  const monthIdx = m ? Math.max(0, Math.min(11, parseInt(m[2], 10) - 1)) : now.getMonth();

  const yy = String(yearFull % 100).padStart(2, '0');
  const mmm = MONTH_3_UPPER[monthIdx] || 'JAN';
  const qqqq =
    String(branchCode || 'DINUE')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 15) || 'DINUE';
  const xxxxx = String(Math.max(1, Math.floor(serialNum))).padStart(5, '0');

  return `${yy}${mmm}_${qqqq}_${xxxxx}`.slice(0, 40);
}

export function extractTaxInvoiceSerialTail(invoiceNo?: string | null): number {
  const raw = String(invoiceNo || '').trim();
  const match = raw.match(/^\d{2}[A-Z]{3}_[A-Za-z0-9]{1,15}_(\d+)$/);
  return match ? parseInt(match[1], 10) || 0 : 0;
}

export function isGazetteTaxInvoiceNo(invoiceNo?: string | null): boolean {
  const raw = String(invoiceNo || '').trim();
  return raw.length <= 40 && !/\s/.test(raw) && /^\d{2}[A-Z]{3}_[A-Za-z0-9]{1,15}_\d+$/.test(raw);
}

/**
 * Formats ISO date (YYYY-MM-DD) strictly into MM/DD/YYYY as specified in Gazette 2481/22 Sec 4.1(b) & (d).
 */
export function formatGazetteDateMmDdYyyy(isoDate?: string | null): string {
  const raw = String(isoDate || '').trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return raw || '—';
  return `${m[2]}/${m[3]}/${m[1]}`;
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function chunkToWords(num: number): string {
  if (num === 0) return '';
  if (num < 20) return ONES[num];
  if (num < 100) {
    const t = Math.floor(num / 10);
    const o = num % 10;
    return `${TENS[t]}${o ? ` ${ONES[o]}` : ''}`;
  }
  const h = Math.floor(num / 100);
  const rem = num % 100;
  return `${ONES[h]} Hundred${rem ? ` ${chunkToWords(rem)}` : ''}`;
}

function integerToEnglishWords(n: number): string {
  const whole = Math.floor(Math.max(0, n));
  if (whole === 0) return 'Zero';

  const scales = ['', 'Thousand', 'Million', 'Billion'];
  let rem = whole;
  let scaleIdx = 0;
  const parts: string[] = [];

  while (rem > 0 && scaleIdx < scales.length) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      const words = chunkToWords(chunk);
      parts.unshift(scales[scaleIdx] ? `${words} ${scales[scaleIdx]}` : words);
    }
    rem = Math.floor(rem / 1000);
    scaleIdx += 1;
  }

  return parts.join(' ').trim();
}

export function numberToLkrWords(amountLkr: number): string {
  const safe = round2(Math.max(0, Number(amountLkr) || 0));
  const rupees = Math.floor(safe);
  const cents = Math.round((safe - rupees) * 100);
  const rupeeWords = integerToEnglishWords(rupees);
  if (cents > 0) {
    return `Sri Lankan Rupees ${rupeeWords} and Cents ${integerToEnglishWords(cents)} Only`;
  }
  return `Sri Lankan Rupees ${rupeeWords} Only`;
}

export function numberToCurrencyWords(amount: number, currency: string): string {
  const cur = String(currency || 'LKR').toUpperCase();
  if (cur === 'LKR') return numberToLkrWords(amount);

  const safe = round2(Math.max(0, Number(amount) || 0));
  const whole = Math.floor(safe);
  const subUnits = Math.round((safe - whole) * 100);
  const wholeWords = integerToEnglishWords(whole);

  const labels: Record<string, { major: string; minor: string }> = {
    USD: { major: 'US Dollars', minor: 'Cents' },
    EUR: { major: 'Euros', minor: 'Cents' },
    GBP: { major: 'British Pounds', minor: 'Pence' },
  };
  const unit = labels[cur] || { major: cur, minor: 'Cents' };
  if (subUnits > 0) {
    return `${unit.major} ${wholeWords} and ${unit.minor} ${integerToEnglishWords(subUnits)} Only`;
  }
  return `${unit.major} ${wholeWords} Only`;
}
