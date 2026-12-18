'use server';

import { supabaseAdmin, formatSupabaseError } from '@/lib/supabase/admin';
import { readCloudLedger, writeCloudLedger } from '@/lib/supabase/cloud-kv';
import { checkErpSessionAction } from '@/actions/auth';
import { recordAuditLog } from '@/lib/audit';

export interface BillingCustomer {
  id: string;
  customerName: string;
  companyName: string;
  email: string;
  phone: string;
  billingAddress: string;
  shippingAddress: string;
  notes: string;
  source?: 'ERP_COMPANY' | 'CUSTOM';
  isTaxCustomer?: boolean;
  taxTin?: string;
  taxLegalName?: string;
  taxAddress?: string;
  taxPhone?: string;
  defaultVatRate?: number;
}

export interface BillingCatalogItem {
  id: string;
  name: string;
  sku: string;
  description: string;
  rate: number;
  currency: 'LKR' | 'USD' | 'EUR' | 'GBP';
  unit: string;
  source?: 'PRODUCTION_STYLE' | 'CUSTOM';
  defaultOrderQty?: number;
}

export type BillingCurrency = 'LKR' | 'USD' | 'EUR' | 'GBP';

export interface BillingLineItem {
  id: string;
  styleCode: string;
  itemName: string;
  description: string; // e.g. "2 pass / Front Left Chest"
  orderQty: number; // Panels / garments received or ordered
  missingPanelsQty: number; // Missing panels / shortage at receiving
  damagedQty: number; // Embroidery / QC damages or rejects
  freeSampleQty: number; // Free sample / allowance pieces
  qty: number; // Final Billable Quantity
  unit: string;
  rate: number;
  currency?: BillingCurrency;
  taxPercent: number;
  amount: number;
}

export type QuoteStatusType = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'INVOICED' | 'DECLINED';
export type InvoiceStatusType = 'DRAFT' | 'SENT' | 'PARTIAL' | 'PAID' | 'VOID';

export interface BillingQuote {
  id: string;
  quoteNumber: string;
  referenceNumber: string;
  customerId: string;
  customerName: string;
  companyName: string;
  billingAddress: string;
  customerPhone?: string;
  customerEmail?: string;
  customerTaxNo?: string;
  supplierTaxNo?: string;
  isTaxInvoice?: boolean;
  dateOfSupply?: string;
  placeOfSupply?: string;
  exchangeRateLkr?: number;
  vatRate?: number;
  amountInWords?: string;
  supplierLegalName?: string;
  supplierAddress?: string;
  supplierPhone?: string;
  usdBankDetails?: string;
  quoteDate: string;
  expiryDate: string;
  salesperson: string;
  subject: string;
  status: QuoteStatusType;
  currency?: BillingCurrency;
  lineItems: BillingLineItem[];
  subTotal: number;
  taxTotal?: number;
  discountValue: number;
  discountType: 'PERCENT' | 'AMOUNT';
  shippingCharges: number;
  adjustmentLabel: string;
  adjustmentAmount: number;
  totalAmount: number;
  customerNotes: string;
  termsAndConditions: string;
  convertedInvoiceId: string | null;
  createdAt: string;
}

export interface BillingPaymentRecord {
  id: string;
  date: string; // YYYY-MM-DD
  recordedAt: string; // ISO timestamp
  amount: number;
  method: 'Cash' | 'Bank Transfer' | 'Cheque' | 'Card / Online' | string;
  reference: string;
  note?: string;
  exchangeRateLkr?: number; // Optional actual bank conversion rate (e.g. 1 USD = 294.50 LKR)
  voided?: boolean;
  voidReason?: string;
  voidedAt?: string;
}

export interface BillingInvoice {
  id: string;
  invoiceNumber: string;
  orderNumber: string;
  quoteNumber: string;
  customerId: string;
  customerName: string;
  companyName: string;
  billingAddress: string;
  shippingAddress: string;
  customerPhone?: string;
  customerEmail?: string;
  customerTaxNo?: string;
  supplierTaxNo?: string;
  isTaxInvoice?: boolean;
  dateOfSupply?: string;
  placeOfSupply?: string;
  exchangeRateLkr?: number;
  vatRate?: number;
  amountInWords?: string;
  supplierLegalName?: string;
  supplierAddress?: string;
  supplierPhone?: string;
  usdBankDetails?: string;
  invoiceDate: string;
  paymentTerms: string;
  dueDate: string;
  salesperson: string;
  subject: string;
  status: InvoiceStatusType;
  currency?: BillingCurrency;
  lineItems: BillingLineItem[];
  subTotal: number;
  taxTotal?: number;
  discountValue: number;
  discountType: 'PERCENT' | 'AMOUNT';
  shippingCharges: number;
  adjustmentLabel: string;
  adjustmentAmount: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentMethod?: 'Cash' | 'Bank Transfer' | 'Cheque' | 'Card / Online' | string;
  paymentReference?: string;
  paymentHistory?: BillingPaymentRecord[];
  customerNotes: string;
  termsAndConditions: string;
  createdAt: string;
}

export interface BillingBundle {
  cloudReady: boolean;
  customers: BillingCustomer[];
  items: BillingCatalogItem[];
  quotes: BillingQuote[];
  invoices: BillingInvoice[];
}

const DEFAULT_DINUSHA_TERMS = `1. A 50% advance is required to begin processing your custom clothing / embroidery order.
2. The remaining balance is due upon completion or delivery of the order.
3. Orders will not be processed or produced until the advance payment is received.
4. Any missing panels or factory-verified garment damages are reconciled against the original cut/order quantity prior to final billing.`;

async function ensureBillingSession() {
  const session = await checkErpSessionAction();
  if (!session.authenticated) {
    return { ok: false as const, error: 'Authentication required' };
  }
  if (!session.allowedModules.includes('quotations') && !session.allowedModules.includes('finance')) {
    return { ok: false as const, error: 'You do not have access to Invoices & Quotations' };
  }
  return { ok: true as const, session };
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const msg = String((err as { message?: string }).message || '');
  return code === 'PGRST205' || msg.includes('Could not find the table');
}

function parseLineItems(raw: unknown): BillingLineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => {
      const row = (item || {}) as Record<string, unknown>;
      return row.__dinushaPaymentMeta !== true;
    })
    .map((item, idx) => {
      const row = (item || {}) as Record<string, unknown>;
      const orderQty = Number(row.orderQty) || 0;
      const missingPanelsQty = Number(row.missingPanelsQty) || 0;
      const damagedQty = Number(row.damagedQty) || 0;
      const freeSampleQty = Number(row.freeSampleQty) || 0;
      const qty = Number(row.qty) || 0;
      const rate = Number(row.rate) || 0;
      const taxPercent = Number(row.taxPercent) || 0;
      const baseAmt = qty * rate;
      const amount = Number(row.amount) || baseAmt + (baseAmt * taxPercent) / 100;
      return {
        id: String(row.id || `line-${idx}`),
        styleCode: String(row.styleCode || ''),
        itemName: String(row.itemName || ''),
        description: String(row.description || ''),
        orderQty,
        missingPanelsQty,
        damagedQty,
        freeSampleQty,
        qty,
        unit: String(row.unit || 'pcs'),
        rate,
        currency: (['LKR', 'USD', 'EUR', 'GBP'].includes(String(row.currency))
          ? String(row.currency)
          : undefined) as BillingCurrency | undefined,
        taxPercent,
        amount,
      };
    });
}

function extractInvoicePaymentMeta(raw: unknown): {
  currency?: BillingCurrency;
  paymentMethod?: string;
  paymentReference?: string;
  paymentHistory: BillingPaymentRecord[];
  isTaxInvoice?: boolean;
  customerTaxNo?: string;
  supplierTaxNo?: string;
  taxTotal?: number;
  dateOfSupply?: string;
  placeOfSupply?: string;
  exchangeRateLkr?: number;
  vatRate?: number;
  amountInWords?: string;
  supplierLegalName?: string;
  supplierAddress?: string;
  supplierPhone?: string;
  usdBankDetails?: string;
} {
  if (!Array.isArray(raw)) return { paymentHistory: [] };
  const metaRow = raw.find((item) => {
    const row = (item || {}) as Record<string, unknown>;
    return row.__dinushaPaymentMeta === true;
  }) as Record<string, unknown> | undefined;

  if (!metaRow) return { paymentHistory: [] };

  const rawHistory = Array.isArray(metaRow.paymentHistory) ? metaRow.paymentHistory : [];
  const paymentHistory: BillingPaymentRecord[] = rawHistory
    .map((entry, idx) => {
      const e = (entry || {}) as Record<string, unknown>;
      return {
        id: String(e.id || `pmt-${idx}`),
        date: String(e.date || ''),
        recordedAt: String(e.recordedAt || ''),
        amount: Number(e.amount) || 0,
        method: String(e.method || 'Cash'),
        reference: String(e.reference || ''),
        note: e.note ? String(e.note) : undefined,
        exchangeRateLkr: Number(e.exchangeRateLkr) > 0 ? Number(e.exchangeRateLkr) : undefined,
        voided: Boolean(e.voided),
        voidReason: e.voidReason ? String(e.voidReason) : undefined,
        voidedAt: e.voidedAt ? String(e.voidedAt) : undefined,
      };
    })
    .filter((p) => p.amount > 0);

  const curStr = String(metaRow.currency || '');
  const currency = (['LKR', 'USD', 'EUR', 'GBP'].includes(curStr)
    ? curStr
    : undefined) as BillingCurrency | undefined;

  return {
    currency,
    paymentMethod: metaRow.paymentMethod ? String(metaRow.paymentMethod) : undefined,
    paymentReference: metaRow.paymentReference ? String(metaRow.paymentReference) : undefined,
    paymentHistory,
    isTaxInvoice: typeof metaRow.isTaxInvoice === 'boolean' ? metaRow.isTaxInvoice : undefined,
    customerTaxNo: metaRow.customerTaxNo ? String(metaRow.customerTaxNo) : undefined,
    supplierTaxNo: metaRow.supplierTaxNo ? String(metaRow.supplierTaxNo) : undefined,
    taxTotal: Number.isFinite(Number(metaRow.taxTotal)) ? Number(metaRow.taxTotal) : undefined,
    dateOfSupply: metaRow.dateOfSupply ? String(metaRow.dateOfSupply) : undefined,
    placeOfSupply: metaRow.placeOfSupply ? String(metaRow.placeOfSupply) : undefined,
    exchangeRateLkr: Number(metaRow.exchangeRateLkr) > 0 ? Number(metaRow.exchangeRateLkr) : undefined,
    vatRate: Number.isFinite(Number(metaRow.vatRate)) ? Number(metaRow.vatRate) : undefined,
    amountInWords: metaRow.amountInWords ? String(metaRow.amountInWords) : undefined,
    supplierLegalName: metaRow.supplierLegalName ? String(metaRow.supplierLegalName) : undefined,
    supplierAddress: metaRow.supplierAddress ? String(metaRow.supplierAddress) : undefined,
    supplierPhone: metaRow.supplierPhone ? String(metaRow.supplierPhone) : undefined,
    usdBankDetails: metaRow.usdBankDetails ? String(metaRow.usdBankDetails) : undefined,
  };
}

const BILLING_CLOUD_KEY = 'billing_bundle_v1';

interface CloudBillingStore {
  customers: BillingCustomer[];
  items: BillingCatalogItem[];
  quotes: BillingQuote[];
  invoices: BillingInvoice[];
}

const EMPTY_CLOUD_BILLING: CloudBillingStore = {
  customers: [],
  items: [],
  quotes: [],
  invoices: [],
};

export async function syncLocalBillingToCloudAction(input: CloudBillingStore): Promise<{
  success: boolean;
  data?: BillingBundle;
}> {
  const auth = await ensureBillingSession();
  if (!auth.ok) return { success: false };

  const current = await readCloudLedger<CloudBillingStore>(BILLING_CLOUD_KEY, EMPTY_CLOUD_BILLING);
  if (!current.cloudReady) return { success: false };

  const mergeById = <T extends { id: string }>(cloudArr: T[], localArr: T[]): T[] => {
    const map = new Map<string, T>();
    cloudArr.forEach((x) => map.set(x.id, x));
    localArr.forEach((x) => {
      if (!map.has(x.id)) map.set(x.id, x);
    });
    return Array.from(map.values());
  };

  const merged: CloudBillingStore = {
    customers: mergeById(current.data.customers || [], input.customers || []),
    items: mergeById(current.data.items || [], input.items || []),
    quotes: mergeById(current.data.quotes || [], input.quotes || []),
    invoices: mergeById(current.data.invoices || [], input.invoices || []),
  };

  await writeCloudLedger(BILLING_CLOUD_KEY, merged);
  return {
    success: true,
    data: { cloudReady: true, ...merged },
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveClientUuid(customerId?: string | null): string | null {
  if (!customerId) return null;
  const raw = customerId.startsWith('erp-comp-')
    ? customerId.slice('erp-comp-'.length).trim()
    : customerId.trim();
  return UUID_RE.test(raw) ? raw : null;
}

export async function fetchBillingBundleAction(): Promise<{
  success: boolean;
  data?: BillingBundle;
  error?: string;
}> {
  try {
    const auth = await ensureBillingSession();
    if (!auth.ok) return { success: false, error: auth.error };

    const [custRes, itemRes, quoteRes, invRes, payRes] = await Promise.all([
      supabaseAdmin.from('clients').select('*').order('created_at', { ascending: false }),
      supabaseAdmin.from('billing_items').select('*').order('name', { ascending: true }),
      supabaseAdmin.from('billing_quotes').select('*').order('quote_date', { ascending: false }),
      supabaseAdmin.from('billing_invoices').select('*').order('invoice_date', { ascending: false }),
      supabaseAdmin.from('billing_invoice_payments').select('*').order('recorded_at', { ascending: true }),
    ]);

    const firstErr = itemRes.error || quoteRes.error || invRes.error;
    if (firstErr) {
      if (isMissingTableError(firstErr)) {
        const cloud = await readCloudLedger<CloudBillingStore>(
          BILLING_CLOUD_KEY,
          EMPTY_CLOUD_BILLING
        );
        return {
          success: true,
          data: {
            cloudReady: cloud.cloudReady,
            customers: cloud.data.customers || [],
            items: cloud.data.items || [],
            quotes: cloud.data.quotes || [],
            invoices: cloud.data.invoices || [],
          },
        };
      }
      return { success: false, error: formatSupabaseError(firstErr) };
    }

    const paymentsByInvoiceId = new Map<string, BillingPaymentRecord[]>();
    if (!payRes.error && Array.isArray(payRes.data)) {
      for (const p of payRes.data) {
        const invId = String(p.invoice_id || '');
        if (!invId) continue;
        const arr = paymentsByInvoiceId.get(invId) || [];
        arr.push({
          id: String(p.payment_key || p.id),
          date: String(p.payment_date || ''),
          recordedAt: String(p.recorded_at || ''),
          amount: Number(p.amount) || 0,
          method: String(p.payment_method || 'Bank Transfer'),
          reference: String(p.reference_no || ''),
          note: p.notes ? String(p.notes) : undefined,
          exchangeRateLkr:
            p.exchange_rate_lkr !== null && p.exchange_rate_lkr !== undefined
              ? Number(p.exchange_rate_lkr)
              : undefined,
          voided: Boolean(p.is_voided),
          voidReason: p.void_reason ? String(p.void_reason) : undefined,
          voidedAt: p.voided_at ? String(p.voided_at) : undefined,
        });
        paymentsByInvoiceId.set(invId, arr);
      }
    }

    const customClientRows = (custRes.data || []).filter(
      (c) => String(c.customer_type || '') === 'BILLING_CUSTOMER'
    );

    return {
      success: true,
      data: {
        cloudReady: true,
        customers: customClientRows.map((c) => {
          const tin = String(c.tax_tin || c.tax_no || '').trim();
          return {
            id: String(c.id),
            customerName: String(c.contact_person || c.name || ''),
            companyName: String(c.name || ''),
            email: String(c.email || ''),
            phone: String(c.phone || ''),
            billingAddress: String(c.billing_address || ''),
            shippingAddress: String(c.shipping_address || ''),
            notes: String(c.notes || ''),
            source: 'CUSTOM',
            isTaxCustomer: typeof c.is_tax_customer === 'boolean' ? c.is_tax_customer : Boolean(tin),
            taxTin: tin || undefined,
            taxLegalName: c.tax_legal_name ? String(c.tax_legal_name) : undefined,
            taxAddress: c.tax_address ? String(c.tax_address) : undefined,
            taxPhone: c.tax_phone ? String(c.tax_phone) : undefined,
            defaultVatRate: Number.isFinite(Number(c.default_vat_rate))
              ? Number(c.default_vat_rate)
              : undefined,
          };
        }),
        items: (itemRes.data || []).map((i) => ({
          id: String(i.id),
          name: String(i.name || ''),
          sku: String(i.sku || ''),
          description: String(i.description || ''),
          rate: Number(i.rate) || 0,
          currency: (['LKR', 'USD', 'EUR', 'GBP'].includes(String(i.currency))
            ? String(i.currency)
            : 'LKR') as BillingCatalogItem['currency'],
          unit: String(i.unit || 'pcs'),
          source: 'CUSTOM',
        })),
        quotes: (quoteRes.data || []).map((q) => {
          const parsedLines = parseLineItems(q.line_items);
          const qMeta = extractInvoicePaymentMeta(q.line_items);
          const qCur = (['LKR', 'USD', 'EUR', 'GBP'].includes(String(q.currency || ''))
            ? String(q.currency)
            : qMeta.currency || parsedLines[0]?.currency || 'LKR') as BillingCurrency;
          return {
            id: String(q.id),
            quoteNumber: String(q.quote_number || ''),
            referenceNumber: String(q.reference_number || ''),
            customerId: String(q.customer_id || (q.client_id ? `erp-comp-${q.client_id}` : '')),
            customerName: String(q.customer_name || ''),
            companyName: String(q.company_name || ''),
            billingAddress: String(q.billing_address || ''),
            isTaxInvoice: Boolean(qMeta.isTaxInvoice),
            customerTaxNo: qMeta.customerTaxNo,
            supplierTaxNo: qMeta.supplierTaxNo,
            dateOfSupply: qMeta.dateOfSupply,
            placeOfSupply: qMeta.placeOfSupply,
            exchangeRateLkr: qMeta.exchangeRateLkr,
            vatRate: qMeta.vatRate,
            amountInWords: qMeta.amountInWords,
            supplierLegalName: qMeta.supplierLegalName,
            supplierAddress: qMeta.supplierAddress,
            supplierPhone: qMeta.supplierPhone,
            usdBankDetails: qMeta.usdBankDetails,
            taxTotal: qMeta.taxTotal,
            quoteDate: String(q.quote_date || ''),
            expiryDate: String(q.expiry_date || ''),
            salesperson: String(q.salesperson || ''),
            subject: String(q.subject || ''),
            status: (q.status || 'DRAFT') as QuoteStatusType,
            currency: qCur,
            lineItems: parsedLines,
            subTotal: Number(q.sub_total) || 0,
            discountValue: Number(q.discount_value) || 0,
            discountType: q.discount_type === 'AMOUNT' ? 'AMOUNT' : 'PERCENT',
            shippingCharges: Number(q.shipping_charges) || 0,
            adjustmentLabel: String(q.adjustment_label || 'Free T-shirt / Sample Adj.'),
            adjustmentAmount: Number(q.adjustment_amount) || 0,
            totalAmount: Number(q.total_amount) || 0,
            customerNotes: String(q.customer_notes || ''),
            termsAndConditions: String(q.terms_and_conditions || DEFAULT_DINUSHA_TERMS),
            convertedInvoiceId: q.converted_invoice_id ? String(q.converted_invoice_id) : null,
            createdAt: String(q.created_at || ''),
          };
        }),
        invoices: (invRes.data || []).map((inv) => {
          const parsedLines = parseLineItems(inv.line_items);
          const payMeta = extractInvoicePaymentMeta(inv.line_items);
          const invIdStr = String(inv.id);
          const relationalPayments = paymentsByInvoiceId.get(invIdStr);
          const invCur = (['LKR', 'USD', 'EUR', 'GBP'].includes(String(inv.currency || ''))
            ? String(inv.currency)
            : payMeta.currency || parsedLines[0]?.currency || 'LKR') as BillingCurrency;
          return {
            id: invIdStr,
            invoiceNumber: String(inv.invoice_number || ''),
            orderNumber: String(inv.order_number || ''),
            quoteNumber: String(inv.quote_number || ''),
            customerId: String(inv.customer_id || (inv.client_id ? `erp-comp-${inv.client_id}` : '')),
            customerName: String(inv.customer_name || ''),
            companyName: String(inv.company_name || ''),
            billingAddress: String(inv.billing_address || ''),
            shippingAddress: String(inv.shipping_address || ''),
            isTaxInvoice: Boolean(inv.is_tax_invoice ?? payMeta.isTaxInvoice),
            customerTaxNo: inv.customer_tax_no
              ? String(inv.customer_tax_no)
              : payMeta.customerTaxNo,
            supplierTaxNo: inv.supplier_tax_no
              ? String(inv.supplier_tax_no)
              : payMeta.supplierTaxNo,
            dateOfSupply: inv.date_of_supply ? String(inv.date_of_supply) : payMeta.dateOfSupply,
            placeOfSupply: inv.place_of_supply ? String(inv.place_of_supply) : payMeta.placeOfSupply,
            exchangeRateLkr:
              Number(inv.exchange_rate_lkr) > 0
                ? Number(inv.exchange_rate_lkr)
                : payMeta.exchangeRateLkr,
            vatRate:
              inv.vat_rate !== null && inv.vat_rate !== undefined
                ? Number(inv.vat_rate)
                : payMeta.vatRate,
            amountInWords: inv.amount_in_words ? String(inv.amount_in_words) : payMeta.amountInWords,
            supplierLegalName: payMeta.supplierLegalName,
            supplierAddress: payMeta.supplierAddress,
            supplierPhone: payMeta.supplierPhone,
            usdBankDetails: payMeta.usdBankDetails,
            taxTotal: payMeta.taxTotal,
            invoiceDate: String(inv.invoice_date || ''),
            paymentTerms: String(inv.payment_terms || 'Due On Receipt'),
            dueDate: String(inv.due_date || ''),
            salesperson: String(inv.salesperson || ''),
            subject: String(inv.subject || ''),
            status: (inv.status || 'DRAFT') as InvoiceStatusType,
            currency: invCur,
            lineItems: parsedLines,
            subTotal: Number(inv.sub_total) || 0,
            discountValue: Number(inv.discount_value) || 0,
            discountType: inv.discount_type === 'AMOUNT' ? 'AMOUNT' : 'PERCENT',
            shippingCharges: Number(inv.shipping_charges) || 0,
            adjustmentLabel: String(inv.adjustment_label || 'Damage / Sample Deduction'),
            adjustmentAmount: Number(inv.adjustment_amount) || 0,
            totalAmount: Number(inv.total_amount) || 0,
            amountPaid: Number(inv.amount_paid) || 0,
            balanceDue: Number(inv.balance_due) || 0,
            paymentMethod: String(inv.payment_method || payMeta.paymentMethod || ''),
            paymentReference: String(inv.payment_reference || payMeta.paymentReference || ''),
            paymentHistory:
              relationalPayments && relationalPayments.length > 0
                ? relationalPayments
                : payMeta.paymentHistory,
            customerNotes: String(inv.customer_notes || ''),
            termsAndConditions: String(inv.terms_and_conditions || DEFAULT_DINUSHA_TERMS),
            createdAt: String(inv.created_at || ''),
          };
        }),
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load billing bundle',
    };
  }
}

export async function saveBillingCustomerAction(
  input: Omit<BillingCustomer, 'id' | 'source'> & { id?: string }
): Promise<{ success: boolean; data?: BillingCustomer; error?: string }> {
  const auth = await ensureBillingSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const companyOrName = (input.companyName || input.customerName || '').trim();
  const contactName = (input.customerName || input.companyName || '').trim();
  const existingId =
    input.id &&
    !input.id.startsWith('erp-comp-') &&
    !input.id.startsWith('local-') &&
    !input.id.startsWith('cloud-')
      ? input.id
      : undefined;

  const rowValues = {
    name: companyOrName,
    contact_person: contactName,
    email: input.email || '',
    phone: input.phone || '',
    billing_address: input.billingAddress || '',
    shipping_address: input.shippingAddress || '',
    tax_no: input.isTaxCustomer ? input.taxTin || '' : '',
    notes: input.notes || '',
    customer_type: 'BILLING_CUSTOMER',
    color_scheme: 'indigo',
    is_active: true,
  };

  const query = existingId
    ? supabaseAdmin.from('clients').update(rowValues).eq('id', existingId).select('*').single()
    : supabaseAdmin.from('clients').insert(rowValues).select('*').single();

  const { data, error } = await query;

  if (error) {
    if (isMissingTableError(error) || String(error.message || '').includes('billing_address')) {
      const targetId = input.id || `cloud-cust-${Date.now()}`;
      const savedLocal: BillingCustomer = {
        ...input,
        id: targetId,
        source: 'CUSTOM',
      };
      const store = await readCloudLedger<CloudBillingStore>(BILLING_CLOUD_KEY, EMPTY_CLOUD_BILLING);
      if (store.cloudReady) {
        const list = store.data.customers || [];
        const exists = list.some((c) => c.id === targetId);
        await writeCloudLedger(BILLING_CLOUD_KEY, {
          ...store.data,
          customers: exists
            ? list.map((c) => (c.id === targetId ? savedLocal : c))
            : [savedLocal, ...list],
        });
      }
      return { success: true, data: savedLocal };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  return {
    success: true,
    data: {
      id: String(data.id),
      customerName: String(data.contact_person || data.name || ''),
      companyName: String(data.name || ''),
      email: String(data.email || ''),
      phone: String(data.phone || ''),
      billingAddress: String(data.billing_address || ''),
      shippingAddress: String(data.shipping_address || ''),
      notes: String(data.notes || ''),
      source: 'CUSTOM',
      isTaxCustomer: Boolean(input.isTaxCustomer),
      taxTin: input.isTaxCustomer ? input.taxTin || '' : undefined,
      taxLegalName: input.isTaxCustomer ? input.taxLegalName || '' : undefined,
      taxAddress: input.isTaxCustomer ? input.taxAddress || '' : undefined,
      taxPhone: input.isTaxCustomer ? input.taxPhone || '' : undefined,
      defaultVatRate: input.isTaxCustomer ? input.defaultVatRate ?? 18 : 0,
    },
  };
}

export async function saveBillingCatalogItemAction(
  input: Omit<BillingCatalogItem, 'id' | 'source'>
): Promise<{ success: boolean; data?: BillingCatalogItem; error?: string }> {
  const auth = await ensureBillingSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const { data, error } = await supabaseAdmin
    .from('billing_items')
    .insert({
      name: input.name,
      sku: input.sku,
      description: input.description,
      rate: input.rate,
      currency: input.currency,
      unit: input.unit,
    })
    .select('*')
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      const created: BillingCatalogItem = {
        ...input,
        id: `cloud-item-${Date.now()}`,
        source: 'CUSTOM',
      };
      const store = await readCloudLedger<CloudBillingStore>(BILLING_CLOUD_KEY, EMPTY_CLOUD_BILLING);
      if (store.cloudReady) {
        await writeCloudLedger(BILLING_CLOUD_KEY, {
          ...store.data,
          items: [created, ...(store.data.items || [])],
        });
      }
      return { success: true, data: created };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  return {
    success: true,
    data: {
      id: String(data.id),
      name: String(data.name),
      sku: String(data.sku),
      description: String(data.description),
      rate: Number(data.rate),
      currency: (data.currency || 'LKR') as BillingCatalogItem['currency'],
      unit: String(data.unit || 'pcs'),
      source: 'CUSTOM',
    },
  };
}

export async function saveBillingQuoteAction(
  input: Omit<BillingQuote, 'id' | 'createdAt'> & { id?: string }
): Promise<{ success: boolean; data?: BillingQuote; error?: string }> {
  const auth = await ensureBillingSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const persistedQuoteLines: unknown[] = [
    ...input.lineItems,
    {
      __dinushaPaymentMeta: true,
      currency: input.currency || input.lineItems[0]?.currency || 'LKR',
      paymentHistory: [],
      isTaxInvoice: Boolean(input.isTaxInvoice),
      customerTaxNo: input.customerTaxNo || '',
      supplierTaxNo: input.supplierTaxNo || '',
      taxTotal: input.taxTotal,
      dateOfSupply: input.dateOfSupply || '',
      placeOfSupply: input.placeOfSupply || '',
      exchangeRateLkr: input.exchangeRateLkr,
      vatRate: input.vatRate,
      amountInWords: input.amountInWords || '',
      supplierLegalName: input.supplierLegalName || '',
      supplierAddress: input.supplierAddress || '',
      supplierPhone: input.supplierPhone || '',
      usdBankDetails: input.usdBankDetails || '',
    },
  ];

  const rowPayload = {
    client_id: resolveClientUuid(input.customerId),
    quote_number: input.quoteNumber,
    reference_number: input.referenceNumber,
    customer_id: input.customerId || null,
    customer_name: input.customerName,
    company_name: input.companyName,
    billing_address: input.billingAddress,
    quote_date: input.quoteDate,
    expiry_date: input.expiryDate || null,
    currency: input.currency || input.lineItems[0]?.currency || 'LKR',
    salesperson: input.salesperson,
    subject: input.subject,
    status: input.status,
    line_items: persistedQuoteLines,
    sub_total: input.subTotal,
    discount_value: input.discountValue,
    discount_type: input.discountType,
    shipping_charges: input.shippingCharges,
    adjustment_label: input.adjustmentLabel,
    adjustment_amount: input.adjustmentAmount,
    total_amount: input.totalAmount,
    customer_notes: input.customerNotes,
    terms_and_conditions: input.termsAndConditions,
    converted_invoice_id: input.convertedInvoiceId,
  };

  const query = input.id && !input.id.startsWith('local-') && !input.id.startsWith('cloud-')
    ? supabaseAdmin.from('billing_quotes').update(rowPayload).eq('id', input.id).select('*').single()
    : supabaseAdmin.from('billing_quotes').insert(rowPayload).select('*').single();

  const { data, error } = await query;

  if (error) {
    if (isMissingTableError(error)) {
      const savedQuote: BillingQuote = {
        ...input,
        id: input.id || `cloud-qt-${Date.now()}`,
        createdAt: new Date().toISOString(),
      };
      const store = await readCloudLedger<CloudBillingStore>(BILLING_CLOUD_KEY, EMPTY_CLOUD_BILLING);
      if (!store.cloudReady) {
        return { success: false, error: 'Cloud billing storage is unavailable right now.' };
      }
      const list = store.data.quotes || [];
      const exists = list.some((q) => q.id === savedQuote.id);
      const wrote = await writeCloudLedger(BILLING_CLOUD_KEY, {
        ...store.data,
        quotes: exists
          ? list.map((q) => (q.id === savedQuote.id ? savedQuote : q))
          : [savedQuote, ...list],
      });
      if (!wrote) {
        return { success: false, error: 'Failed to write quotation to cloud storage.' };
      }
      return { success: true, data: savedQuote };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  await recordAuditLog({
    actor: {
      userId: auth.session.userId,
      email: auth.session.email,
      role: auth.session.role,
    },
    module: 'quotations',
    action: 'save_quote',
    summary: `Saved quotation ${input.quoteNumber} for ${input.customerName} (LKR ${input.totalAmount.toLocaleString()})`,
    metadata: { quoteNumber: input.quoteNumber },
  });

  return {
    success: true,
    data: {
      ...input,
      id: String(data.id),
      createdAt: String(data.created_at),
    },
  };
}

export async function saveBillingInvoiceAction(
  input: Omit<BillingInvoice, 'id' | 'createdAt'> & { id?: string }
): Promise<{ success: boolean; data?: BillingInvoice; error?: string }> {
  const auth = await ensureBillingSession();
  if (!auth.ok) return { success: false, error: auth.error };

  if (input.id && !input.id.startsWith('local-')) {
    const { data: existingInv } = await supabaseAdmin
      .from('billing_invoices')
      .select('id, invoice_number, status, total_amount, balance_due')
      .eq('id', input.id)
      .maybeSingle();

    const wasPaid =
      existingInv &&
      (existingInv.status === 'PAID' ||
        (Number(existingInv.total_amount) > 0 && Number(existingInv.balance_due) <= 0));

    if (wasPaid && auth.session.role !== 'SUPER_ADMIN') {
      const { data: approvalRows } = await supabaseAdmin
        .from('erp_audit_logs')
        .select('id, action, metadata')
        .eq('module', 'APPROVAL_REQUEST')
        .eq('action', 'APPROVED')
        .limit(100);

      const hasApprovedEdit = (approvalRows || []).some((row) => {
        const meta =
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {};
        return (
          meta.requestKind === 'INVOICE_EDIT' &&
          (meta.invoiceId === input.id || meta.invoiceNumber === input.invoiceNumber)
        );
      });

      if (!hasApprovedEdit) {
        return {
          success: false,
          error:
            'This invoice is marked as PAID and locked. Please submit an Admin Approval Request to update it.',
        };
      }
    }
  }

  const persistedLineItems: unknown[] = [
    ...input.lineItems,
    {
      __dinushaPaymentMeta: true,
      currency: input.currency || input.lineItems[0]?.currency || 'LKR',
      paymentMethod: input.paymentMethod || '',
      paymentReference: input.paymentReference || '',
      paymentHistory: input.paymentHistory || [],
      isTaxInvoice: Boolean(input.isTaxInvoice),
      customerTaxNo: input.customerTaxNo || '',
      supplierTaxNo: input.supplierTaxNo || '',
      taxTotal: input.taxTotal,
      dateOfSupply: input.dateOfSupply || '',
      placeOfSupply: input.placeOfSupply || '',
      exchangeRateLkr: input.exchangeRateLkr,
      vatRate: input.vatRate,
      amountInWords: input.amountInWords || '',
      supplierLegalName: input.supplierLegalName || '',
      supplierAddress: input.supplierAddress || '',
      supplierPhone: input.supplierPhone || '',
      usdBankDetails: input.usdBankDetails || '',
    },
  ];

  const docCur = input.currency || input.lineItems[0]?.currency || 'LKR';
  let linkedQuoteUuid: string | null = null;
  if (input.quoteNumber) {
    const { data: qMatch } = await supabaseAdmin
      .from('billing_quotes')
      .select('id')
      .eq('quote_number', input.quoteNumber)
      .maybeSingle();
    if (qMatch?.id) linkedQuoteUuid = String(qMatch.id);
  }

  const rowPayload = {
    client_id: resolveClientUuid(input.customerId),
    quote_id: linkedQuoteUuid,
    invoice_number: input.invoiceNumber,
    order_number: input.orderNumber,
    quote_number: input.quoteNumber,
    customer_id: input.customerId || null,
    customer_name: input.customerName,
    company_name: input.companyName,
    billing_address: input.billingAddress,
    shipping_address: input.shippingAddress,
    invoice_date: input.invoiceDate,
    payment_terms: input.paymentTerms,
    due_date: input.dueDate,
    currency: docCur,
    is_tax_invoice: Boolean(input.isTaxInvoice),
    customer_tax_no: input.customerTaxNo || '',
    supplier_tax_no: input.supplierTaxNo || '',
    payment_method: input.paymentMethod || '',
    payment_reference: input.paymentReference || '',
    salesperson: input.salesperson,
    subject: input.subject,
    status: input.status,
    line_items: persistedLineItems,
    sub_total: input.subTotal,
    discount_value: input.discountValue,
    discount_type: input.discountType,
    shipping_charges: input.shippingCharges,
    adjustment_label: input.adjustmentLabel,
    adjustment_amount: input.adjustmentAmount,
    total_amount: input.totalAmount,
    amount_paid: input.amountPaid,
    balance_due: input.balanceDue,
    customer_notes: input.customerNotes,
    terms_and_conditions: input.termsAndConditions,
  };

  const query = input.id && !input.id.startsWith('local-') && !input.id.startsWith('cloud-')
    ? supabaseAdmin.from('billing_invoices').update(rowPayload).eq('id', input.id).select('*').single()
    : supabaseAdmin.from('billing_invoices').insert(rowPayload).select('*').single();

  const { data, error } = await query;

  if (error) {
    if (isMissingTableError(error)) {
      const savedInvoice: BillingInvoice = {
        ...input,
        id: input.id || `cloud-inv-${Date.now()}`,
        createdAt: new Date().toISOString(),
      };
      const store = await readCloudLedger<CloudBillingStore>(BILLING_CLOUD_KEY, EMPTY_CLOUD_BILLING);
      if (!store.cloudReady) {
        return { success: false, error: 'Cloud billing storage is unavailable right now.' };
      }
      const list = store.data.invoices || [];
      const exists = list.some((i) => i.id === savedInvoice.id);
      const wrote = await writeCloudLedger(BILLING_CLOUD_KEY, {
        ...store.data,
        invoices: exists
          ? list.map((i) => (i.id === savedInvoice.id ? savedInvoice : i))
          : [savedInvoice, ...list],
      });
      if (!wrote) {
        return { success: false, error: 'Failed to write invoice to cloud storage.' };
      }
      await recordAuditLog({
        actor: {
          userId: auth.session.userId,
          email: auth.session.email,
          role: auth.session.role,
        },
        module: 'quotations',
        action: 'save_invoice',
        summary: `Saved invoice ${input.invoiceNumber} for ${input.customerName} (Total: ${docCur} ${input.totalAmount.toLocaleString()}, Paid: ${docCur} ${input.amountPaid.toLocaleString()}, Balance: ${docCur} ${input.balanceDue.toLocaleString()})`,
        metadata: { invoiceNumber: input.invoiceNumber, currency: docCur },
      });
      return { success: true, data: savedInvoice };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  // Sync relational partial payment records into public.billing_invoice_payments
  const savedInvId = String(data.id);
  const paymentList = Array.isArray(input.paymentHistory) ? input.paymentHistory : [];
  const { error: delPayErr } = await supabaseAdmin
    .from('billing_invoice_payments')
    .delete()
    .eq('invoice_id', savedInvId);

  if (!delPayErr && paymentList.length > 0) {
    const validRows = paymentList
      .filter((p) => Number(p.amount) > 0)
      .map((p) => ({
        invoice_id: savedInvId,
        payment_key: String(p.id || ''),
        payment_date: p.date || input.invoiceDate,
        recorded_at: p.recordedAt || new Date().toISOString(),
        amount: Number(p.amount),
        currency: docCur,
        exchange_rate_lkr:
          p.exchangeRateLkr && Number(p.exchangeRateLkr) > 0 ? Number(p.exchangeRateLkr) : null,
        payment_method: p.method || 'Bank Transfer',
        reference_no: p.reference || '',
        notes: p.note || '',
        recorded_by: auth.session.email || '',
        is_voided: Boolean(p.voided),
        voided_at: p.voidedAt || null,
        void_reason: p.voidReason || null,
      }));
    if (validRows.length > 0) {
      await supabaseAdmin.from('billing_invoice_payments').insert(validRows);
    }
  }

  await recordAuditLog({
    actor: {
      userId: auth.session.userId,
      email: auth.session.email,
      role: auth.session.role,
    },
    module: 'quotations',
    action: 'save_invoice',
    summary: `Saved invoice ${input.invoiceNumber} for ${input.customerName} (Total: ${docCur} ${input.totalAmount.toLocaleString()}, Paid: ${docCur} ${input.amountPaid.toLocaleString()}, Balance: ${docCur} ${input.balanceDue.toLocaleString()})`,
    metadata: {
      invoiceNumber: input.invoiceNumber,
      currency: docCur,
      paymentCount: (input.paymentHistory || []).length,
    },
  });

  return {
    success: true,
    data: {
      ...input,
      id: String(data.id),
      createdAt: String(data.created_at),
    },
  };
}

export async function deleteBillingDocumentAction(
  table: 'billing_quotes' | 'billing_invoices' | 'billing_customers' | 'billing_items',
  id: string
): Promise<{ success: boolean; error?: string }> {
  const auth = await ensureBillingSession();
  if (!auth.ok) return { success: false, error: auth.error };

  if (id.startsWith('local-') || id.startsWith('cloud-')) {
    const store = await readCloudLedger<CloudBillingStore>(BILLING_CLOUD_KEY, EMPTY_CLOUD_BILLING);
    if (table === 'billing_invoices' && store.cloudReady) {
      const target = (store.data.invoices || []).find((inv) => inv.id === id);
      const wasPaidCloud =
        target &&
        (target.status === 'PAID' ||
          (Number(target.totalAmount) > 0 && Number(target.balanceDue) <= 0));
      if (wasPaidCloud) {
        return {
          success: false,
          error: 'Paid invoices cannot be deleted.',
        };
      }
    }
    if (store.cloudReady) {
      await writeCloudLedger(BILLING_CLOUD_KEY, {
        customers:
          table === 'billing_customers'
            ? (store.data.customers || []).filter((c) => c.id !== id)
            : store.data.customers || [],
        items:
          table === 'billing_items'
            ? (store.data.items || []).filter((i) => i.id !== id)
            : store.data.items || [],
        quotes:
          table === 'billing_quotes'
            ? (store.data.quotes || []).filter((q) => q.id !== id)
            : store.data.quotes || [],
        invoices:
          table === 'billing_invoices'
            ? (store.data.invoices || []).filter((inv) => inv.id !== id)
            : store.data.invoices || [],
      });
    }
    return { success: true };
  }

  if (table === 'billing_invoices') {
    const { data: existingInv } = await supabaseAdmin
      .from('billing_invoices')
      .select('id, invoice_number, status, total_amount, balance_due')
      .eq('id', id)
      .maybeSingle();

    const wasPaid =
      existingInv &&
      (existingInv.status === 'PAID' ||
        (Number(existingInv.total_amount) > 0 && Number(existingInv.balance_due) <= 0));

    if (wasPaid) {
      return {
        success: false,
        error: 'Paid invoices cannot be deleted.',
      };
    }
  }

  const targetTable = table === 'billing_customers' ? 'clients' : table;
  const deleteQuery =
    table === 'billing_customers'
      ? supabaseAdmin.from('clients').delete().eq('id', id).eq('customer_type', 'BILLING_CUSTOMER')
      : supabaseAdmin.from(targetTable).delete().eq('id', id);
  const { error } = await deleteQuery;
  if (error) {
    if (isMissingTableError(error)) {
      const store = await readCloudLedger<CloudBillingStore>(BILLING_CLOUD_KEY, EMPTY_CLOUD_BILLING);
      if (store.cloudReady) {
        await writeCloudLedger(BILLING_CLOUD_KEY, {
          customers:
            table === 'billing_customers'
              ? (store.data.customers || []).filter((c) => c.id !== id)
              : store.data.customers || [],
          items:
            table === 'billing_items'
              ? (store.data.items || []).filter((i) => i.id !== id)
              : store.data.items || [],
          quotes:
            table === 'billing_quotes'
              ? (store.data.quotes || []).filter((q) => q.id !== id)
              : store.data.quotes || [],
          invoices:
            table === 'billing_invoices'
              ? (store.data.invoices || []).filter((inv) => inv.id !== id)
              : store.data.invoices || [],
        });
      }
      return { success: true };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  return { success: true };
}
