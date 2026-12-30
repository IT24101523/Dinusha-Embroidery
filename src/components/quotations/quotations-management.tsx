'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ProductionQuotationEntity,
  QuotationStatus,
  updateQuotationStatusAction,
} from '@/actions/quotations';
import {
  deleteBillingDocumentAction,
  fetchBillingBundleAction,
  saveBillingCatalogItemAction,
  saveBillingCustomerAction,
  saveBillingInvoiceAction,
  saveBillingQuoteAction,
  syncLocalBillingToCloudAction,
  type BillingCatalogItem,
  type BillingCustomer,
  type BillingInvoice,
  type BillingLineItem,
  type BillingPaymentRecord,
  type BillingQuote,
  type InvoiceStatusType,
  type QuoteStatusType,
} from '@/actions/billing';
import { saveCompanyAction, type ProductionBundle } from '@/actions/production';
import type { QualityBundle } from '@/actions/quality';
import {
  computeStyleProductionMetrics,
  matchProductionPlanToStyle,
} from '@/lib/production-set-metrics';
import {
  submitApprovalRequestAction,
  fetchApprovalRequestsAction,
  type ErpApprovalRequestEntity,
} from '@/actions/admin-users';
import { LOCAL_APPROVAL_REQUESTS_KEY } from '@/components/admin/admin-user-management';
import { DocumentPreviewModal, type NewInvoicePaymentInput } from './invoice-pdf-preview';
import {
  GazetteTaxInvoicePreview,
  computeTaxInvoiceBreakdownLkr,
} from './gazette-tax-invoice-sheet';
import { MonthlyVatSummaryTab } from './monthly-vat-summary-tab';
import {
  fetchTaxComplianceAction,
  saveCustomerTaxProfileAction,
} from '@/actions/tax-compliance';
import {
  DEFAULT_SUPPLIER_TAX_PROFILE,
  type CustomerTaxProfile,
  type InputVatPurchaseRecord,
  type SupplierTaxProfile,
  extractTaxInvoiceSerialTail,
  generateGazetteTaxInvoiceNo,
  isGazetteTaxInvoiceNo,
  isValidTin9,
  normalizeCustomerTaxKey,
  normalizeTin9,
  numberToCurrencyWords,
  numberToLkrWords,
  round2,
} from '@/lib/tax-invoice-utils';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cloud,
  Download,
  Eye,
  FileCheck2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Layers,
  Lock,
  Mail,
  Package,
  Pencil,
  Plus,
  Receipt,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';

export type BillingWorkspaceTab =
  | 'invoices'
  | 'taxInvoices'
  | 'quotes'
  | 'customers'
  | 'items'
  | 'webInquiries'
  | 'taxSummary';

interface QuotationsManagementProps {
  initialQuotations: ProductionQuotationEntity[];
  productionBundle?: ProductionBundle;
  qualityBundle?: QualityBundle;
  externalSubTab?: BillingWorkspaceTab;
  userRole?: string | null;
  onOpenCustomerRegistration?: () => void;
}

const DEFAULT_DINUSHA_TERMS = `1. A 50% advance is required to begin processing your custom clothing / embroidery order.
2. The remaining balance is due upon completion or delivery of the order.
3. Orders will not be processed or produced until the advance payment is received.`;

const STORAGE_KEYS = {
  customers: 'dinusha_billing_customers_v3',
  items: 'dinusha_billing_items_v3',
  quotes: 'dinusha_billing_quotes_v3',
  invoices: 'dinusha_billing_invoices_v3',
};

const WEB_STATUS_BADGE: Record<QuotationStatus, string> = {
  New: 'bg-sky-50 text-sky-700 border-sky-200',
  Reviewed: 'bg-amber-50 text-amber-700 border-amber-200',
  Quoted: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Converted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Archived: 'bg-slate-100 text-slate-600 border-slate-200',
};

type BillingCurrency = 'LKR' | 'USD' | 'EUR' | 'GBP';

function normalizeBillingCurrency(raw?: string | null): BillingCurrency {
  const upper = String(raw || 'LKR').trim().toUpperCase();
  if (upper === 'USD' || upper === 'EUR' || upper === 'GBP') return upper;
  return 'LKR';
}

function formatMoney(amount: number, currency = 'LKR'): string {
  return `${currency} ${Number(amount || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function safeReadLocal<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function createEmptyLineItem(defaultTax = 0): BillingLineItem {
  return {
    id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    styleCode: '',
    itemName: '',
    description: '',
    orderQty: 1,
    missingPanelsQty: 0,
    damagedQty: 0,
    freeSampleQty: 0,
    qty: 1,
    unit: 'pcs',
    rate: 0,
    taxPercent: defaultTax,
    amount: 0,
  };
}

function computeOverdueDays(dueDate: string, balanceDue: number): number {
  if (!dueDate || balanceDue <= 0) return 0;
  const due = new Date(`${dueDate}T00:00:00`).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (today <= due) return 0;
  return Math.floor((today - due) / (1000 * 60 * 60 * 24));
}

export function QuotationsManagement({
  initialQuotations,
  productionBundle,
  qualityBundle,
  externalSubTab,
  userRole,
  onOpenCustomerRegistration,
}: QuotationsManagementProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [activeTab, setActiveTab] = useState<BillingWorkspaceTab>(externalSubTab || 'invoices');
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudLoadError, setCloudLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [toastMsg, setToastMsg] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  useEffect(() => {
    if (externalSubTab) setActiveTab(externalSubTab);
  }, [externalSubTab]);

  // Core billing collections
  const [customCustomers, setCustomCustomers] = useState<BillingCustomer[]>([]);
  const [customItems, setCustomItems] = useState<BillingCatalogItem[]>([]);
  const [quotes, setQuotes] = useState<BillingQuote[]>([]);
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);

  // Search & filters
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<string>('ALL');
  const [quoteSearch, setQuoteSearch] = useState('');

  // Editor modal state ('INVOICE' | 'QUOTE' | null)
  const [editorKind, setEditorKind] = useState<'INVOICE' | 'QUOTE' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [isSavingDoc, setIsSavingDoc] = useState(false);

  const [isTaxInvoice, setIsTaxInvoice] = useState<boolean>(false);
  const [customerTaxNo, setCustomerTaxNo] = useState<string>('');
  const [supplierTaxNo, setSupplierTaxNo] = useState<string>(
    DEFAULT_SUPPLIER_TAX_PROFILE.supplierTin
  );
  const [dateOfSupply, setDateOfSupply] = useState<string>(todayIso);
  const [placeOfSupply, setPlaceOfSupply] = useState<string>(
    DEFAULT_SUPPLIER_TAX_PROFILE.defaultPlaceOfSupply
  );
  const [exchangeRateLkr, setExchangeRateLkr] = useState<string>('295.00');

  const [supplierTaxProfile, setSupplierTaxProfile] = useState<SupplierTaxProfile>(
    DEFAULT_SUPPLIER_TAX_PROFILE
  );
  const [customerTaxProfiles, setCustomerTaxProfiles] = useState<
    Record<string, CustomerTaxProfile>
  >({});
  const [inputVatRecords, setInputVatRecords] = useState<InputVatPurchaseRecord[]>([]);

  // Modal state for marking/editing any existing customer's Tax details
  const [editingCustTaxTarget, setEditingCustTaxTarget] = useState<BillingCustomer | null>(null);
  const [custModalIsTax, setCustModalIsTax] = useState<boolean>(false);
  const [custModalTin, setCustModalTin] = useState<string>('');
  const [custModalLegalName, setCustModalLegalName] = useState<string>('');
  const [custModalAddress, setCustModalAddress] = useState<string>('');
  const [custModalPhone, setCustModalPhone] = useState<string>('');
  const [savingCustTax, setSavingCustTax] = useState<boolean>(false);
  const [showTaxSpecimenPreview, setShowTaxSpecimenPreview] = useState<boolean>(false);

  const [docNumber, setDocNumber] = useState('');
  const [refOrOrderNumber, setRefOrOrderNumber] = useState('');
  const [linkedQuoteNumber, setLinkedQuoteNumber] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash');
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [docDate, setDocDate] = useState(todayIso);
  const [paymentTerms, setPaymentTerms] = useState('Due On Receipt');
  const [dueOrExpiryDate, setDueOrExpiryDate] = useState(todayIso);
  const [salesperson, setSalesperson] = useState('');
  const [subject, setSubject] = useState('');
  const [docStatus, setDocStatus] = useState<string>('DRAFT');
  const [docCurrency, setDocCurrency] = useState<'LKR' | 'USD' | 'EUR' | 'GBP'>('LKR');
  const [lineItems, setLineItems] = useState<BillingLineItem[]>([createEmptyLineItem()]);
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [discountType, setDiscountType] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [shippingCharges, setShippingCharges] = useState<number>(0);
  const [adjustmentLabel, setAdjustmentLabel] = useState('Free T-shirt / Sample Adj.');
  const [adjustmentAmount, setAdjustmentAmount] = useState<number>(0);
  const [amountPaid, setAmountPaid] = useState<number>(0);
  const [customerNotes, setCustomerNotes] = useState('');
  const [termsAndConditions, setTermsAndConditions] = useState(DEFAULT_DINUSHA_TERMS);

  // Preview modal state
  const [previewDoc, setPreviewDoc] = useState<
    | { kind: 'INVOICE'; data: BillingInvoice }
    | { kind: 'QUOTE'; data: BillingQuote }
    | null
  >(null);

  // Quick-add Customer & Item form states
  const [newCustName, setNewCustName] = useState('');
  const [newCustCompany, setNewCustCompany] = useState('');
  const [newCustEmail, setNewCustEmail] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAddress, setNewCustAddress] = useState('');
  const [newCustIsTax, setNewCustIsTax] = useState(false);
  const [newCustTaxTin, setNewCustTaxTin] = useState('');
  const [newCustTaxLegalName, setNewCustTaxLegalName] = useState('');
  const [newCustTaxAddress, setNewCustTaxAddress] = useState('');
  const [newCustTaxPhone, setNewCustTaxPhone] = useState('');
  const [editingCustomerTarget, setEditingCustomerTarget] = useState<BillingCustomer | null>(null);
  const [savingCustomerForm, setSavingCustomerForm] = useState(false);
  const [erpCompanies, setErpCompanies] = useState(productionBundle?.companies || []);

  useEffect(() => {
    if (productionBundle?.companies) {
      setErpCompanies(productionBundle.companies);
    }
  }, [productionBundle?.companies]);

  const [newItemName, setNewItemName] = useState('');
  const [newItemSku, setNewItemSku] = useState('');
  const [newItemDesc, setNewItemDesc] = useState('');
  const [newItemRate, setNewItemRate] = useState('');
  const [newItemUnit, setNewItemUnit] = useState('pcs');

  // Optional Order Ref toggle & Quick-Add Item modal inside Invoice/Quote editor
  const [customOrderRefMode, setCustomOrderRefMode] = useState(false);
  const [quickAddItemRowIdx, setQuickAddItemRowIdx] = useState<number | null>(null);
  const [quickItemName, setQuickItemName] = useState('');
  const [quickItemSku, setQuickItemSku] = useState('');
  const [quickItemDesc, setQuickItemDesc] = useState('');
  const [quickItemRate, setQuickItemRate] = useState('');
  const [quickItemUnit, setQuickItemUnit] = useState('pcs');
  const [quickItemCurrency, setQuickItemCurrency] = useState<BillingCurrency>('LKR');
  const [savingQuickItem, setSavingQuickItem] = useState(false);

  // Web Inquiries state
  const [webQuotations, setWebQuotations] = useState<ProductionQuotationEntity[]>(initialQuotations);
  const [webSearch, setWebSearch] = useState('');
  const [webStatusFilter, setWebStatusFilter] = useState<'ALL' | QuotationStatus>('ALL');
  const [selectedWebId, setSelectedWebId] = useState<string | null>(
    initialQuotations[0]?.id || null
  );
  const [editWebStatus, setEditWebStatus] = useState<QuotationStatus>(
    initialQuotations[0]?.status || 'New'
  );
  const [editWebNotes, setEditWebNotes] = useState<string>(
    initialQuotations[0]?.adminNotes || ''
  );
  const [savingWeb, setSavingWeb] = useState(false);

  const editorDialogRef = useRef<HTMLDialogElement>(null);
  const paidReqDialogRef = useRef<HTMLDialogElement>(null);
  const deleteConfirmDialogRef = useRef<HTMLDialogElement>(null);

  const [pendingDeleteDoc, setPendingDeleteDoc] = useState<
    | { kind: 'INVOICE'; inv: BillingInvoice }
    | { kind: 'QUOTE'; qt: BillingQuote }
    | null
  >(null);
  const [isDeletingDoc, setIsDeletingDoc] = useState(false);

  // Admin Approval Requests state for Paid Invoices
  const [approvalRequests, setApprovalRequests] = useState<ErpApprovalRequestEntity[]>([]);
  const [paidInvoiceRequestTarget, setPaidInvoiceRequestTarget] = useState<{
    inv: BillingInvoice;
    actionType: 'INVOICE_EDIT' | 'INVOICE_DELETE';
  } | null>(null);
  const [paidInvoiceRequestReason, setPaidInvoiceRequestReason] = useState('');
  const [paidInvoiceReqError, setPaidInvoiceReqError] = useState<string | null>(null);
  const [submittingApprovalReq, setSubmittingApprovalReq] = useState(false);

  const isInvoicePaid = (inv: BillingInvoice): boolean => {
    return (
      inv.status === 'PAID' ||
      (Number(inv.totalAmount) > 0 && Number(inv.balanceDue) <= 0)
    );
  };

  const hasApprovedInvoiceEdit = (inv: BillingInvoice): boolean => {
    return approvalRequests.some(
      (r) =>
        r.requestKind === 'INVOICE_EDIT' &&
        r.status === 'APPROVED' &&
        (r.invoiceId ? r.invoiceId === inv.id : r.invoiceNumber === inv.invoiceNumber)
    );
  };

  const getPendingInvoiceRequest = (
    inv: BillingInvoice
  ): ErpApprovalRequestEntity | undefined => {
    return approvalRequests.find(
      (r) =>
        (r.requestKind === 'INVOICE_EDIT' || r.requestKind === 'INVOICE_DELETE') &&
        r.status === 'PENDING' &&
        (r.invoiceId ? r.invoiceId === inv.id : r.invoiceNumber === inv.invoiceNumber)
    );
  };

  useEffect(() => {
    const dlg = paidReqDialogRef.current;
    if (!dlg) return;
    dlg.setAttribute('closedby', 'any');
    if (paidInvoiceRequestTarget && !dlg.open) {
      dlg.showModal();
    } else if (!paidInvoiceRequestTarget && dlg.open) {
      dlg.close();
    }
  }, [paidInvoiceRequestTarget]);

  useEffect(() => {
    const dlg = deleteConfirmDialogRef.current;
    if (!dlg) return;
    dlg.setAttribute('closedby', 'any');
    if (pendingDeleteDoc && !dlg.open) {
      dlg.showModal();
    } else if (!pendingDeleteDoc && dlg.open) {
      dlg.close();
    }
  }, [pendingDeleteDoc]);

  const notify = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setToastMsg({ text, tone });
    setTimeout(() => setToastMsg(null), 3200);
  };

  // Load initial billing bundle + approval requests
  const loadBillingBundle = async () => {
    setLoading(true);
    setCloudLoadError(null);
    const [res, reqRes, taxRes] = await Promise.all([
      fetchBillingBundleAction().catch((err) => ({
        success: false as const,
        data: undefined,
        error: err instanceof Error ? err.message : 'Failed to reach billing cloud endpoint',
      })),
      fetchApprovalRequestsAction().catch(() => ({ success: false, requests: [] })),
      fetchTaxComplianceAction().catch(() => null),
    ]);

    if (taxRes && taxRes.success) {
      setSupplierTaxProfile(taxRes.data.supplierProfile);
      setSupplierTaxNo(taxRes.data.supplierProfile.supplierTin);
      setPlaceOfSupply(taxRes.data.supplierProfile.defaultPlaceOfSupply || 'Weliweriya');
      setCustomerTaxProfiles(taxRes.data.customerProfiles || {});
      setInputVatRecords(taxRes.data.inputVatRecords || []);
    }

    const localReqs = safeReadLocal<ErpApprovalRequestEntity[]>(
      LOCAL_APPROVAL_REQUESTS_KEY,
      []
    );
    const reqMap = new Map<string, ErpApprovalRequestEntity>();
    (reqRes.requests || []).forEach((r) => reqMap.set(r.id, r));
    localReqs.forEach((r) => {
      if (!reqMap.has(r.id)) reqMap.set(r.id, r);
    });
    const mergedReqs = Array.from(reqMap.values());
    setApprovalRequests(mergedReqs);

    // Match deleted invoices ONLY by exact invoiceId (never invoiceNumber, or new INV-0000001 invoices disappear on refresh)
    const approvedDeleteIds = new Set(
      mergedReqs
        .filter((r) => r.requestKind === 'INVOICE_DELETE' && r.status === 'APPROVED')
        .map((r) => r.invoiceId || r.targetId || '')
        .filter(Boolean)
    );

    const localCusts = safeReadLocal<BillingCustomer[]>(STORAGE_KEYS.customers, []);
    const localItems = safeReadLocal<BillingCatalogItem[]>(STORAGE_KEYS.items, []);
    const localQuotes = safeReadLocal<BillingQuote[]>(STORAGE_KEYS.quotes, []);
    const localInvs = safeReadLocal<BillingInvoice[]>(STORAGE_KEYS.invoices, []);

    if (res.success && res.data && res.data.cloudReady) {
      setCloudReady(true);
      setCloudLoadError(null);
      const mergeById = <T extends { id: string }>(cloudArr: T[], locArr: T[]): T[] => {
        const map = new Map<string, T>();
        cloudArr.forEach((x) => map.set(x.id, x));
        locArr.forEach((x) => {
          if (!map.has(x.id)) map.set(x.id, x);
        });
        return Array.from(map.values());
      };
      const mergedCusts = mergeById(res.data.customers, localCusts);
      const mergedItems = mergeById(res.data.items, localItems);
      const mergedQuotes = mergeById(res.data.quotes, localQuotes);
      const mergedInvs = mergeById(res.data.invoices, localInvs).filter(
        (inv) => !approvedDeleteIds.has(inv.id)
      );

      setCustomCustomers(mergedCusts);
      setCustomItems(mergedItems);
      setQuotes(mergedQuotes);
      setInvoices(mergedInvs);

      if (
        mergedInvs.length > res.data.invoices.length ||
        mergedQuotes.length > res.data.quotes.length ||
        mergedCusts.length > res.data.customers.length ||
        mergedItems.length > res.data.items.length
      ) {
        syncLocalBillingToCloudAction({
          customers: mergedCusts,
          items: mergedItems,
          quotes: mergedQuotes,
          invoices: mergedInvs,
        }).catch(() => {});
      }
    } else {
      setCloudReady(false);
      setCloudLoadError(
        res.error || 'Could not verify Supabase cloud storage — showing browser backup.'
      );
      setCustomCustomers(localCusts);
      setCustomItems(localItems);
      setQuotes(localQuotes);
      setInvoices(localInvs.filter((inv) => !approvedDeleteIds.has(inv.id)));
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadBillingBundle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save to localStorage as backup/local store
  useEffect(() => {
    if (loading) return;
    try {
      window.localStorage.setItem(STORAGE_KEYS.customers, JSON.stringify(customCustomers));
      window.localStorage.setItem(STORAGE_KEYS.items, JSON.stringify(customItems));
      window.localStorage.setItem(STORAGE_KEYS.quotes, JSON.stringify(quotes));
      window.localStorage.setItem(STORAGE_KEYS.invoices, JSON.stringify(invoices));
    } catch {
      // ignore quota
    }
  }, [customCustomers, customItems, quotes, invoices, loading]);

  // Sync editor modal with native <dialog>
  useEffect(() => {
    const dlg = editorDialogRef.current;
    if (!dlg) return;
    if (editorKind && !dlg.open) dlg.showModal();
    else if (!editorKind && dlg.open) dlg.close();
  }, [editorKind]);

  // Live Production & Quality telemetry per Style Code
  const styleTelemetryMap = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        name: string;
        company: string;
        orderQty: number;
        unitPriceLkr: number;
        currency: string;
        rawPrice: number;
        producedQty: number;
        qcCheckedQty: number;
        qcDefectQty: number;
      }
    >();

    const styles = productionBundle?.styles || [];
    const plans = productionBundle?.plans || [];
    const qcBlocks = qualityBundle?.blocks || [];

    styles.forEach((st) => {
      const fx =
        st.currency === 'USD'
          ? 300
          : st.currency === 'EUR'
          ? 330
          : st.currency === 'GBP'
          ? 385
          : 1;
      const stPlans = plans.filter((p) => matchProductionPlanToStyle(p, st));
      const metrics = computeStyleProductionMetrics(st, stPlans);
      map.set(st.code, {
        code: st.code,
        name: st.name,
        company: st.company,
        orderQty: Number(st.qty) || Number(st.target) || 0,
        unitPriceLkr: Math.round((Number(st.price) || 0) * fx * 100) / 100,
        currency: st.currency || 'LKR',
        rawPrice: Number(st.price) || 0,
        producedQty: metrics.doneQty,
        qcCheckedQty: 0,
        qcDefectQty: 0,
      });
    });

    qcBlocks.forEach((b) => {
      const entry = map.get(b.styleCode);
      if (entry) {
        entry.qcCheckedQty += Number(b.actualQty) || 0;
        entry.qcDefectQty += Number(b.defectQty) || 0;
      }
    });

    return map;
  }, [productionBundle, qualityBundle]);

  // Styles belonging to the currently selected Customer / Company in the Invoice/Quote editor
  const selectedCustomerStyles = useMemo(() => {
    const allStyles = productionBundle?.styles || [];
    const targetName = (companyName || customerName || '').trim().toLowerCase();
    const rawCompId = customerId.startsWith('erp-comp-')
      ? customerId.slice('erp-comp-'.length)
      : '';
    if (!targetName && !rawCompId) return [];

    return allStyles.filter((st) => {
      if (rawCompId && st.clientId && st.clientId === rawCompId) return true;
      if (targetName && st.company.trim().toLowerCase() === targetName) return true;
      return false;
    });
  }, [productionBundle?.styles, companyName, customerName, customerId]);

  // Merged Customers (ERP Partner Companies + Custom Customers) enriched with Tax Profiles
  const allCustomers: BillingCustomer[] = useMemo(() => {
    const map = new Map<string, BillingCustomer>();
    const applyTaxOverlay = (base: BillingCustomer): BillingCustomer => {
      const p =
        customerTaxProfiles[normalizeCustomerTaxKey(base.id)] ||
        customerTaxProfiles[normalizeCustomerTaxKey(base.companyName)] ||
        customerTaxProfiles[normalizeCustomerTaxKey(base.customerName)];
      if (p) {
        return {
          ...base,
          isTaxCustomer: p.isTaxCustomer,
          taxTin: p.taxTin,
          taxLegalName: p.taxLegalName,
          taxAddress: p.taxAddress,
          taxPhone: p.taxPhone,
          defaultVatRate: p.defaultVatRate,
        };
      }
      return base;
    };

    erpCompanies.forEach((c) => {
      const key = c.name.trim().toLowerCase();
      if (!key) return;
      const addrLines = [
        c.address ? c.address.trim() : '',
        c.contactPerson ? `Attn: ${c.contactPerson.trim()}` : '',
      ].filter(Boolean);
      map.set(
        key,
        applyTaxOverlay({
          id: `erp-comp-${c.id}`,
          customerName: c.contactPerson?.trim() || c.name,
          companyName: c.name,
          email: c.email || '',
          phone: c.phone || '',
          billingAddress: c.address ? c.address.trim() : addrLines.join('\n'),
          shippingAddress: '',
          notes: 'Synced from Production Partner Companies',
          source: 'ERP_COMPANY',
          isTaxCustomer: c.isTaxCustomer,
          taxTin: c.taxTin,
          taxLegalName: c.taxLegalName,
          taxAddress: c.taxAddress,
          taxPhone: c.taxPhone,
          defaultVatRate: c.defaultVatRate,
        })
      );
    });

    customCustomers.forEach((c) => {
      const key = (c.companyName || c.customerName).trim().toLowerCase();
      if (!key) return;
      map.set(key, applyTaxOverlay(c));
    });

    return Array.from(map.values());
  }, [erpCompanies, customCustomers, customerTaxProfiles]);

  // Merged Items & Styles (Production Styles + Custom Catalog Items)
  const allCatalogItems: BillingCatalogItem[] = useMemo(() => {
    const list: BillingCatalogItem[] = [];
    styleTelemetryMap.forEach((st) => {
      const styleCur = normalizeBillingCurrency(st.currency);
      list.push({
        id: `style-${st.code || st.name}`,
        name: st.code ? `${st.code} — ${st.name}` : st.name,
        sku: st.code,
        description: `Company: ${st.company} • Order: ${st.orderQty} pcs • Prod: ${st.producedQty} pcs`,
        rate: st.rawPrice > 0 ? st.rawPrice : st.unitPriceLkr,
        currency: styleCur,
        unit: 'pcs',
        source: 'PRODUCTION_STYLE',
        defaultOrderQty: st.orderQty,
      });
    });

    customItems.forEach((item) => {
      list.push(item);
    });

    return list;
  }, [styleTelemetryMap, customItems]);

  // Receivables per customer (separated by currency so LKR and USD are never mixed)
  const customerReceivables = useMemo(() => {
    const recMap = new Map<string, Record<string, number>>();
    invoices.forEach((inv) => {
      if (inv.status === 'VOID') return;
      const bal = Math.max(0, Number(inv.balanceDue) || 0);
      if (bal <= 0) return;
      const cur = normalizeBillingCurrency(inv.currency || inv.lineItems[0]?.currency);
      const key = (inv.companyName || inv.customerName).trim().toLowerCase();
      const existing = recMap.get(key) || {};
      existing[cur] = (existing[cur] || 0) + bal;
      recMap.set(key, existing);
    });
    return recMap;
  }, [invoices]);

  // Payment Summary KPI metrics — separated strictly by currency (LKR, USD, etc.)
  const invoiceSummary = useMemo(() => {
    type CurrencyBucket = {
      totalOutstanding: number;
      dueToday: number;
      dueWithin30Days: number;
      overdueTotal: number;
      collectedTotal: number;
    };
    const makeEmpty = (): CurrencyBucket => ({
      totalOutstanding: 0,
      dueToday: 0,
      dueWithin30Days: 0,
      overdueTotal: 0,
      collectedTotal: 0,
    });

    const byCurrency: Record<string, CurrencyBucket> = {
      LKR: makeEmpty(),
      USD: makeEmpty(),
    };

    const now = new Date();
    const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const in30DaysMs = todayMs + 30 * 24 * 60 * 60 * 1000;

    invoices.forEach((inv) => {
      if (inv.status === 'VOID') return;
      const cur = normalizeBillingCurrency(inv.currency || inv.lineItems[0]?.currency);
      if (!byCurrency[cur]) byCurrency[cur] = makeEmpty();
      const bucket = byCurrency[cur];

      const bal = Math.max(0, Number(inv.balanceDue) || 0);
      bucket.collectedTotal += Number(inv.amountPaid) || 0;
      bucket.totalOutstanding += bal;

      if (bal > 0 && inv.dueDate) {
        const dueMs = new Date(`${inv.dueDate}T00:00:00`).getTime();
        if (dueMs === todayMs) bucket.dueToday += bal;
        else if (dueMs < todayMs) bucket.overdueTotal += bal;
        else if (dueMs > todayMs && dueMs <= in30DaysMs) bucket.dueWithin30Days += bal;
      }
    });

    const currencies: BillingCurrency[] = ['LKR', 'USD'];
    (['EUR', 'GBP'] as BillingCurrency[]).forEach((extra) => {
      const b = byCurrency[extra];
      if (b && (b.totalOutstanding > 0 || b.collectedTotal > 0)) {
        currencies.push(extra);
      }
    });

    return { byCurrency, currencies };
  }, [invoices]);

  // Editor computed totals (with Tax Breakdown!)
  const editorTotals = useMemo(() => {
    let baseSubTotal = 0;
    let taxTotal = 0;
    lineItems.forEach((l) => {
      const base = (Number(l.qty) || 0) * (Number(l.rate) || 0);
      const tax = (base * (Number(l.taxPercent) || 0)) / 100;
      baseSubTotal += base;
      taxTotal += tax;
    });
    const discAmt =
      discountType === 'PERCENT'
        ? (baseSubTotal * (Number(discountValue) || 0)) / 100
        : Number(discountValue) || 0;
    const totalAmount = Math.max(
      0,
      baseSubTotal +
        taxTotal -
        discAmt +
        (Number(shippingCharges) || 0) +
        (Number(adjustmentAmount) || 0)
    );
    const balanceDue = Math.max(0, totalAmount - (Number(amountPaid) || 0));
    return {
      subTotal: Math.round(baseSubTotal * 100) / 100,
      taxTotal: Math.round(taxTotal * 100) / 100,
      discAmt: Math.round(discAmt * 100) / 100,
      totalAmount: Math.round(totalAmount * 100) / 100,
      balanceDue: Math.round(balanceDue * 100) / 100,
    };
  }, [lineItems, discountValue, discountType, shippingCharges, adjustmentAmount, amountPaid]);

  // Normal commercial invoice sequence (keeps Tax Invoice serials strictly separate)
  const getNextInvoiceNumber = () => {
    const maxNum = invoices.reduce((max, inv) => {
      if (isGazetteTaxInvoiceNo(inv.invoiceNumber) || inv.isTaxInvoice) return max;
      const m = inv.invoiceNumber.match(/(\d+)$/);
      return m ? Math.max(max, parseInt(m[1], 10)) : max;
    }, 0);
    return `INV-${String(maxNum + 1).padStart(7, '0')}`;
  };

  // Gazette 2481/22 Tax Invoice sequence: YYMMM_DINUE_00001
  const getNextTaxInvoiceNumber = (isoDate = docDate || todayIso) => {
    const maxTail = invoices.reduce(
      (max, inv) => Math.max(max, extractTaxInvoiceSerialTail(inv.invoiceNumber)),
      0
    );
    const nextSeq = Math.max(supplierTaxProfile.nextTaxSerialNo || 1, maxTail + 1);
    return generateGazetteTaxInvoiceNo(isoDate, supplierTaxProfile.branchCode || 'DINUE', nextSeq);
  };

  const getNextQuoteNumber = () => {
    const maxNum = quotes.reduce((max, q) => {
      const m = q.quoteNumber.match(/(\d+)$/);
      return m ? Math.max(max, parseInt(m[1], 10)) : max;
    }, 0);
    return `QT-${String(maxNum + 1).padStart(7, '0')}`;
  };

  const forwardToCustomerRegistration = () => {
    setEditorKind(null);
    if (onOpenCustomerRegistration) {
      onOpenCustomerRegistration();
    } else {
      setActiveTab('customers');
    }
  };

  // Open New Invoice / New Quote Editor
  const openNewInvoice = (prefillQuote?: BillingQuote, forceTaxMode?: boolean) => {
    setEditorError(null);
    setCustomOrderRefMode(false);
    setQuickAddItemRowIdx(null);
    setEditorKind('INVOICE');
    setEditingId(null);

    const taxCustFallback = allCustomers.find((c) => c.isTaxCustomer) || allCustomers[0];
    const defaultCust = prefillQuote
      ? allCustomers.find(
          (c) =>
            c.id === prefillQuote.customerId ||
            c.companyName.toLowerCase() === (prefillQuote.companyName || '').toLowerCase()
        ) || allCustomers[0]
      : forceTaxMode
      ? taxCustFallback
      : allCustomers[0];

    const autoIsTax =
      forceTaxMode !== undefined
        ? forceTaxMode
        : prefillQuote?.isTaxInvoice !== undefined
        ? Boolean(prefillQuote.isTaxInvoice)
        : Boolean(defaultCust?.isTaxCustomer);
    const vatPct = defaultCust?.defaultVatRate ?? supplierTaxProfile.defaultVatRate ?? 18;

    setIsTaxInvoice(autoIsTax);
    setCustomerTaxNo(
      autoIsTax
        ? normalizeTin9(prefillQuote?.customerTaxNo || defaultCust?.taxTin || '')
        : ''
    );
    setSupplierTaxNo(
      prefillQuote?.supplierTaxNo || supplierTaxProfile.supplierTin
    );
    setDocDate(todayIso);
    setDateOfSupply(prefillQuote?.dateOfSupply || todayIso);
    setPlaceOfSupply(
      prefillQuote?.placeOfSupply || supplierTaxProfile.defaultPlaceOfSupply || 'Weliweriya'
    );
    setExchangeRateLkr(
      prefillQuote?.exchangeRateLkr ? String(prefillQuote.exchangeRateLkr) : '295.00'
    );
    setDocNumber(autoIsTax ? getNextTaxInvoiceNumber(todayIso) : getNextInvoiceNumber());
    setRefOrOrderNumber(prefillQuote?.referenceNumber || '');
    setLinkedQuoteNumber(prefillQuote?.quoteNumber || '');
    setCustomerId(prefillQuote?.customerId || defaultCust?.id || '');
    setCustomerName(prefillQuote?.customerName || defaultCust?.customerName || '');
    setCompanyName(
      (autoIsTax && defaultCust?.taxLegalName) ||
        prefillQuote?.companyName ||
        defaultCust?.companyName ||
        ''
    );
    setBillingAddress(
      (autoIsTax && defaultCust?.taxAddress) ||
        prefillQuote?.billingAddress ||
        defaultCust?.billingAddress ||
        ''
    );
    setCustomerPhone(
      (autoIsTax && defaultCust?.taxPhone) ||
        prefillQuote?.customerPhone ||
        defaultCust?.phone ||
        ''
    );
    setCustomerEmail(prefillQuote?.customerEmail || defaultCust?.email || '');
    setShippingAddress('');
    setPaymentMethod(autoIsTax ? 'Bank Draft' : 'Cash');
    setPaymentReference('');
    setPaymentTerms('Due On Receipt');
    setDueOrExpiryDate(todayIso);
    setSalesperson(prefillQuote?.salesperson || '');
    setSubject(prefillQuote?.subject || '');
    setDocStatus('DRAFT');
    setDocCurrency(
      normalizeBillingCurrency(prefillQuote?.currency || prefillQuote?.lineItems[0]?.currency)
    );
    setLineItems(
      prefillQuote && prefillQuote.lineItems.length > 0
        ? prefillQuote.lineItems.map((l) => {
            const nextTax = autoIsTax && (Number(l.taxPercent) || 0) === 0 ? vatPct : Number(l.taxPercent) || 0;
            const base = (Number(l.qty) || 0) * (Number(l.rate) || 0);
            return {
              ...l,
              taxPercent: nextTax,
              amount: round2(base + (base * nextTax) / 100),
            };
          })
        : [createEmptyLineItem(autoIsTax ? vatPct : 0)]
    );
    setDiscountValue(prefillQuote?.discountValue || 0);
    setDiscountType(prefillQuote?.discountType || 'PERCENT');
    setShippingCharges(prefillQuote?.shippingCharges || 0);
    setAdjustmentLabel(prefillQuote?.adjustmentLabel || 'Free T-shirt / Sample Adj.');
    setAdjustmentAmount(prefillQuote?.adjustmentAmount || 0);
    setAmountPaid(0);
    setCustomerNotes(prefillQuote?.customerNotes || '');
    setTermsAndConditions(prefillQuote?.termsAndConditions || DEFAULT_DINUSHA_TERMS);
  };

  const openNewQuote = (prefillWebInquiry?: ProductionQuotationEntity) => {
    setEditorError(null);
    setCustomOrderRefMode(false);
    setQuickAddItemRowIdx(null);
    setEditorKind('QUOTE');
    setEditingId(null);
    setIsTaxInvoice(false);
    setCustomerTaxNo('');
    setSupplierTaxNo('');
    setDocNumber(getNextQuoteNumber());
    setRefOrOrderNumber(prefillWebInquiry ? `WEB-${prefillWebInquiry.id.slice(0, 6)}` : '');
    setLinkedQuoteNumber('');
    const defaultCust = allCustomers[0];
    setCustomerId(defaultCust?.id || '');
    setCustomerName(prefillWebInquiry?.customerName || defaultCust?.customerName || '');
    setCompanyName(prefillWebInquiry?.companyName || defaultCust?.companyName || '');
    setBillingAddress(defaultCust?.billingAddress || '');
    setCustomerPhone(prefillWebInquiry?.phone || defaultCust?.phone || '');
    setCustomerEmail(prefillWebInquiry?.email || defaultCust?.email || '');
    setShippingAddress('');
    setDocDate(todayIso);
    setDueOrExpiryDate('');
    setSalesperson('');
    setSubject(prefillWebInquiry ? `${prefillWebInquiry.serviceType} Order Quote` : '');
    setDocStatus('DRAFT');
    setDocCurrency('LKR');
    setLineItems(
      prefillWebInquiry
        ? [
            {
              id: `line-${Date.now()}`,
              styleCode: '',
              itemName: prefillWebInquiry.serviceType || 'Custom Embroidery Order',
              description: prefillWebInquiry.requirements || '',
              orderQty: prefillWebInquiry.estimatedQty || 100,
              missingPanelsQty: 0,
              damagedQty: 0,
              freeSampleQty: 0,
              qty: prefillWebInquiry.estimatedQty || 100,
              unit: 'pcs',
              rate: 0,
              taxPercent: 0,
              amount: 0,
            },
          ]
        : [createEmptyLineItem()]
    );
    setDiscountValue(0);
    setDiscountType('PERCENT');
    setShippingCharges(0);
    setAdjustmentLabel('Free T-shirt / Sample Adj.');
    setAdjustmentAmount(0);
    setAmountPaid(0);
    setCustomerNotes('');
    setTermsAndConditions(DEFAULT_DINUSHA_TERMS);
  };

  const openEditInvoice = (inv: BillingInvoice) => {
    if (isInvoicePaid(inv) && !hasApprovedInvoiceEdit(inv)) {
      setPreviewDoc(null);
      setPaidInvoiceReqError(null);
      setPaidInvoiceRequestReason('');
      setPaidInvoiceRequestTarget({ inv, actionType: 'INVOICE_EDIT' });
      return;
    }
    setPreviewDoc(null);
    setEditorError(null);
    setCustomOrderRefMode(false);
    setQuickAddItemRowIdx(null);
    setEditorKind('INVOICE');
    setEditingId(inv.id);
    setIsTaxInvoice(Boolean(inv.isTaxInvoice));
    setCustomerTaxNo(inv.customerTaxNo || '');
    setSupplierTaxNo(inv.supplierTaxNo || supplierTaxProfile.supplierTin);
    setDateOfSupply(inv.dateOfSupply || inv.invoiceDate || todayIso);
    setPlaceOfSupply(
      inv.placeOfSupply || supplierTaxProfile.defaultPlaceOfSupply || 'Weliweriya'
    );
    setExchangeRateLkr(inv.exchangeRateLkr ? String(inv.exchangeRateLkr) : '295.00');
    setDocNumber(inv.invoiceNumber);
    setRefOrOrderNumber(inv.orderNumber);
    setLinkedQuoteNumber(inv.quoteNumber);
    setCustomerId(inv.customerId);
    setCustomerName(inv.customerName);
    setCompanyName(inv.companyName);
    setBillingAddress(inv.billingAddress);
    setShippingAddress(inv.shippingAddress);
    setCustomerPhone(inv.customerPhone || '');
    setCustomerEmail(inv.customerEmail || '');
    setPaymentMethod(
      inv.paymentMethod === 'Bank Transfer' ? 'Bank Draft' : inv.paymentMethod || 'Cash'
    );
    setPaymentReference(inv.paymentReference || '');
    setDocDate(inv.invoiceDate);
    setPaymentTerms(inv.paymentTerms);
    setDueOrExpiryDate(inv.dueDate);
    setSalesperson(inv.salesperson);
    setSubject(inv.subject);
    setDocStatus(inv.status);
    setDocCurrency(normalizeBillingCurrency(inv.currency || inv.lineItems[0]?.currency));
    setLineItems(inv.lineItems.map((l) => ({ ...l })));
    setDiscountValue(inv.discountValue);
    setDiscountType(inv.discountType);
    setShippingCharges(inv.shippingCharges);
    setAdjustmentLabel(inv.adjustmentLabel);
    setAdjustmentAmount(inv.adjustmentAmount);
    setAmountPaid(inv.amountPaid);
    setCustomerNotes(inv.customerNotes);
    setTermsAndConditions(inv.termsAndConditions);
  };

  const openEditQuote = (qt: BillingQuote) => {
    setPreviewDoc(null);
    setEditorError(null);
    setCustomOrderRefMode(false);
    setQuickAddItemRowIdx(null);
    setEditorKind('QUOTE');
    setEditingId(qt.id);
    setIsTaxInvoice(Boolean(qt.isTaxInvoice));
    setCustomerTaxNo(qt.customerTaxNo || '');
    setSupplierTaxNo(qt.supplierTaxNo || '');
    setDocNumber(qt.quoteNumber);
    setRefOrOrderNumber(qt.referenceNumber);
    setLinkedQuoteNumber('');
    setCustomerId(qt.customerId);
    setCustomerName(qt.customerName);
    setCompanyName(qt.companyName);
    setBillingAddress(qt.billingAddress);
    setCustomerPhone(qt.customerPhone || '');
    setCustomerEmail(qt.customerEmail || '');
    setShippingAddress('');
    setDocDate(qt.quoteDate);
    setDueOrExpiryDate(qt.expiryDate);
    setSalesperson(qt.salesperson);
    setSubject(qt.subject);
    setDocStatus(qt.status);
    setDocCurrency(normalizeBillingCurrency(qt.currency || qt.lineItems[0]?.currency));
    setLineItems(qt.lineItems.map((l) => ({ ...l })));
    setDiscountValue(qt.discountValue);
    setDiscountType(qt.discountType);
    setShippingCharges(qt.shippingCharges);
    setAdjustmentLabel(qt.adjustmentLabel);
    setAdjustmentAmount(qt.adjustmentAmount);
    setAmountPaid(0);
    setCustomerNotes(qt.customerNotes);
    setTermsAndConditions(qt.termsAndConditions);
  };

  const updateLineItem = (idx: number, patch: Partial<BillingLineItem>) => {
    setEditorError(null);
    setLineItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        next.orderQty = Number(next.qty) || 0;
        const base = (Number(next.qty) || 0) * (Number(next.rate) || 0);
        const tax = (base * (Number(next.taxPercent) || 0)) / 100;
        next.amount = Math.round((base + tax) * 100) / 100;
        return next;
      })
    );
  };

  const handleSelectCatalogOrStyleOnRow = (idx: number, skuOrId: string) => {
    const rawMatchedStyle = (productionBundle?.styles || []).find(
      (s) => s.id === skuOrId || (s.code && s.code === skuOrId) || s.name === skuOrId
    );
    const telemetry =
      styleTelemetryMap.get(skuOrId) ||
      (rawMatchedStyle?.code ? styleTelemetryMap.get(rawMatchedStyle.code) : undefined);

    if (rawMatchedStyle || telemetry) {
      const styleCode = rawMatchedStyle?.code || telemetry?.code || '';
      const styleName = rawMatchedStyle?.name || telemetry?.name || '';
      const styleCompany = rawMatchedStyle?.company || telemetry?.company || '';
      const orderQty = Number(rawMatchedStyle?.qty) || telemetry?.orderQty || 100;
      const producedQty = telemetry?.producedQty || 0;
      const styleRate =
        Number(rawMatchedStyle?.price) || Number(telemetry?.rawPrice) || 0;
      const styleCurrency = normalizeBillingCurrency(
        rawMatchedStyle?.currency || telemetry?.currency
      );

      setDocCurrency(styleCurrency);
      updateLineItem(idx, {
        styleCode,
        itemName: styleCode ? `${styleCode} — ${styleName}` : styleName,
        description: `Company: ${styleCompany} | Prod Output: ${producedQty} pcs`,
        qty: orderQty > 0 ? orderQty : 100,
        unit: 'pcs',
        rate: styleRate,
        currency: styleCurrency,
      });
      if (!customerName && styleCompany) {
        setCustomerName(styleCompany);
        setCompanyName(styleCompany);
      }
      if (!refOrOrderNumber) {
        setRefOrOrderNumber(styleCode || styleName);
      }
      return;
    }

    const item = allCatalogItems.find((it) => it.id === skuOrId || it.name === skuOrId);
    if (item) {
      const defaultQty = item.defaultOrderQty || 1;
      const itemCurrency = normalizeBillingCurrency(item.currency);
      setDocCurrency(itemCurrency);
      updateLineItem(idx, {
        styleCode: item.sku || '',
        itemName: item.name,
        description: item.description || '',
        qty: defaultQty,
        unit: item.unit || 'pcs',
        rate: item.rate,
        currency: itemCurrency,
      });
    }
  };

  const handleToggleTaxInvoiceMode = (checked: boolean) => {
    setIsTaxInvoice(checked);
    const vatRate = supplierTaxProfile.defaultVatRate || 18;
    if (checked) {
      if (!supplierTaxNo.trim()) {
        setSupplierTaxNo(supplierTaxProfile.supplierTin);
      }
      if (!dateOfSupply) setDateOfSupply(docDate || todayIso);
      if (!placeOfSupply) setPlaceOfSupply(supplierTaxProfile.defaultPlaceOfSupply || 'Weliweriya');
      if (editorKind === 'INVOICE' && !editingId) {
        setDocNumber(getNextTaxInvoiceNumber(docDate || todayIso));
      }
    } else if (editorKind === 'INVOICE' && !editingId) {
      setDocNumber(getNextInvoiceNumber());
    }
    setLineItems((prev) =>
      prev.map((row) => {
        const nextTax = checked && row.taxPercent === 0 ? vatRate : !checked ? 0 : row.taxPercent;
        const base = (Number(row.qty) || 0) * (Number(row.rate) || 0);
        const tax = (base * nextTax) / 100;
        return {
          ...row,
          taxPercent: nextTax,
          amount: Math.round((base + tax) * 100) / 100,
        };
      })
    );
  };

  const handleSaveDocument = async (targetStatus?: string) => {
    setEditorError(null);

    if (!customerName.trim()) {
      setEditorError(
        'Please select a Customer from the dropdown list (or click "+ New Customer" to register one).'
      );
      return;
    }

    const normalizedLines = lineItems.map((l, i) => ({
      ...l,
      currency: docCurrency,
      itemName:
        l.itemName.trim() ||
        l.styleCode.trim() ||
        l.description.trim() ||
        `Item #${i + 1}`,
    }));

    if (normalizedLines.length === 0) {
      setEditorError('Please add at least one line item.');
      return;
    }

    const cleanSupTin = normalizeTin9(supplierTaxNo || supplierTaxProfile.supplierTin);
    const cleanCustTin = normalizeTin9(customerTaxNo);
    const parsedFx = docCurrency === 'LKR' ? 1 : parseFloat(exchangeRateLkr) || 0;

    if (isTaxInvoice && editorKind === 'INVOICE') {
      if (!isValidTin9(cleanSupTin)) {
        setEditorError(
          'Gazette 2481/22: Supplier 9-digit TIN eka hariyata danna one (Dinusha TIN: 243252067).'
        );
        return;
      }
      if (!isValidTin9(cleanCustTin)) {
        setEditorError(
          'Gazette 2481/22: Tax Invoice ekak hadanna Customer ge 9-digit TIN eka aniwaryayen danna one.'
        );
        return;
      }
      if (docCurrency !== 'LKR' && parsedFx <= 0) {
        setEditorError(
          `Gazette 2481/22 Sec 4.1(g): ${docCurrency} invoice ekak LKR wලින් pennanna Exchange Rate (1 ${docCurrency} = LKR) danna.`
        );
        return;
      }
      if (normalizedLines.some((l) => (Number(l.taxPercent) || 0) <= 0)) {
        setEditorError(
          'Gazette 2481/22 Sec 4.2: Tax Invoice ekaka athulath kala hakke VAT-applicable (VAT % > 0) items pamanai.'
        );
        return;
      }
    }

    const activeVatRate =
      normalizedLines.find((l) => Number(l.taxPercent) > 0)?.taxPercent ||
      supplierTaxProfile.defaultVatRate ||
      18;
    const totalInLkr = round2(editorTotals.totalAmount * (docCurrency === 'LKR' ? 1 : parsedFx || 1));
    const wordsLkr = isTaxInvoice
      ? docCurrency === 'LKR'
        ? numberToLkrWords(totalInLkr)
        : numberToCurrencyWords(editorTotals.totalAmount, docCurrency)
      : undefined;

    setIsSavingDoc(true);

    try {
      if (editorKind === 'INVOICE') {
        const existingInv = editingId ? invoices.find((i) => i.id === editingId) : undefined;
        let nextPaymentHistory: BillingPaymentRecord[] = existingInv?.paymentHistory
          ? [...existingInv.paymentHistory]
          : [];
        const enteredPaid = Math.max(0, Math.round((Number(amountPaid) || 0) * 100) / 100);
        if (!editingId && enteredPaid > 0) {
          nextPaymentHistory = [
            {
              id: `pmt-${Date.now()}`,
              date: docDate || todayIso,
              recordedAt: new Date().toISOString(),
              amount: enteredPaid,
              method: paymentMethod || 'Cash',
              reference: paymentReference.trim(),
              note: 'Initial / Advance Payment',
            },
          ];
        } else if (editingId && nextPaymentHistory.length === 0 && enteredPaid > 0) {
          nextPaymentHistory = [
            {
              id: `pmt-${Date.now()}`,
              date: docDate || todayIso,
              recordedAt: new Date().toISOString(),
              amount: enteredPaid,
              method: paymentMethod || 'Cash',
              reference: paymentReference.trim(),
              note: 'Recorded Payment',
            },
          ];
        }

        const computedStatus: InvoiceStatusType =
          editorTotals.balanceDue <= 0 && editorTotals.totalAmount > 0
            ? 'PAID'
            : enteredPaid > 0
            ? 'PARTIAL'
            : ((targetStatus || docStatus || 'DRAFT') as InvoiceStatusType);

        const payload: Omit<BillingInvoice, 'id' | 'createdAt'> & { id?: string } = {
          id: editingId || undefined,
          invoiceNumber:
            docNumber.trim() ||
            (isTaxInvoice
              ? getNextTaxInvoiceNumber(docDate || todayIso)
              : getNextInvoiceNumber()),
          orderNumber: refOrOrderNumber.trim(),
          quoteNumber: linkedQuoteNumber.trim(),
          customerId,
          customerName: customerName.trim(),
          companyName: companyName.trim() || customerName.trim(),
          billingAddress: billingAddress.trim(),
          shippingAddress: shippingAddress.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          customerTaxNo: isTaxInvoice ? cleanCustTin : customerTaxNo.trim(),
          supplierTaxNo: isTaxInvoice ? cleanSupTin : supplierTaxNo.trim(),
          isTaxInvoice,
          dateOfSupply: dateOfSupply || docDate || todayIso,
          placeOfSupply:
            placeOfSupply.trim() || supplierTaxProfile.defaultPlaceOfSupply || 'Weliweriya',
          exchangeRateLkr: docCurrency === 'LKR' ? 1 : parsedFx || 295,
          vatRate: isTaxInvoice ? activeVatRate : 0,
          amountInWords: wordsLkr,
          supplierLegalName: supplierTaxProfile.supplierLegalName,
          supplierAddress: supplierTaxProfile.supplierAddress,
          supplierPhone: supplierTaxProfile.supplierPhone,
          usdBankDetails: supplierTaxProfile.usdBankDetails,
          invoiceDate: docDate || todayIso,
          paymentTerms,
          dueDate: dueOrExpiryDate || docDate || todayIso,
          salesperson: salesperson.trim(),
          subject: subject.trim(),
          status: computedStatus,
          currency: docCurrency,
          lineItems: normalizedLines,
          subTotal: editorTotals.subTotal,
          taxTotal: editorTotals.taxTotal,
          discountValue: Number(discountValue) || 0,
          discountType,
          shippingCharges: Number(shippingCharges) || 0,
          adjustmentLabel,
          adjustmentAmount: Number(adjustmentAmount) || 0,
          totalAmount: editorTotals.totalAmount,
          amountPaid: enteredPaid,
          balanceDue: editorTotals.balanceDue,
          paymentMethod,
          paymentReference: paymentReference.trim(),
          paymentHistory: nextPaymentHistory,
          customerNotes,
          termsAndConditions,
        };

        let saved: BillingInvoice | undefined;
        let cloudSaveErr: string | null = null;
        try {
          const res = await saveBillingInvoiceAction(payload);
          if (res.success && res.data) {
            saved = res.data;
            setCloudReady(true);
            setCloudLoadError(null);
          } else {
            cloudSaveErr = res.error || 'Cloud save rejected';
          }
        } catch (err) {
          cloudSaveErr = err instanceof Error ? err.message : 'Cloud request failed';
        }

        const finalInvoice: BillingInvoice = saved || {
          ...payload,
          id: editingId || `local-inv-${Date.now()}`,
          createdAt: new Date().toISOString(),
        };

        setInvoices((prev) => {
          const exists = prev.some((i) => i.id === finalInvoice.id);
          return exists
            ? prev.map((i) => (i.id === finalInvoice.id ? finalInvoice : i))
            : [finalInvoice, ...prev];
        });

        if (linkedQuoteNumber) {
          setQuotes((prev) =>
            prev.map((q) =>
              q.quoteNumber === linkedQuoteNumber
                ? { ...q, status: 'INVOICED', convertedInvoiceId: finalInvoice.id }
                : q
            )
          );
        }

        setEditorKind(null);
        setActiveTab(isTaxInvoice ? 'taxInvoices' : 'invoices');
        setPreviewDoc({ kind: 'INVOICE', data: finalInvoice });
        if (saved) {
          notify(`Invoice ${finalInvoice.invoiceNumber} saved to Cloud!`);
        } else {
          notify(
            `Saved in browser only (Cloud failed: ${cloudSaveErr || 'unknown error'})`,
            'err'
          );
        }
      } else if (editorKind === 'QUOTE') {
        const computedStatus = (targetStatus || docStatus || 'DRAFT') as QuoteStatusType;
        const payload: Omit<BillingQuote, 'id' | 'createdAt'> & { id?: string } = {
          id: editingId || undefined,
          quoteNumber: docNumber.trim() || getNextQuoteNumber(),
          referenceNumber: refOrOrderNumber.trim(),
          customerId,
          customerName: customerName.trim(),
          companyName: companyName.trim() || customerName.trim(),
          billingAddress: billingAddress.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          customerTaxNo: customerTaxNo.trim(),
          supplierTaxNo: supplierTaxNo.trim(),
          isTaxInvoice,
          quoteDate: docDate || todayIso,
          expiryDate: dueOrExpiryDate,
          salesperson: salesperson.trim(),
          subject: subject.trim(),
          status: computedStatus,
          currency: docCurrency,
          lineItems: normalizedLines,
          subTotal: editorTotals.subTotal,
          taxTotal: editorTotals.taxTotal,
          discountValue: Number(discountValue) || 0,
          discountType,
          shippingCharges: Number(shippingCharges) || 0,
          adjustmentLabel,
          adjustmentAmount: Number(adjustmentAmount) || 0,
          totalAmount: editorTotals.totalAmount,
          customerNotes,
          termsAndConditions,
          convertedInvoiceId: null,
        };

        let saved: BillingQuote | undefined;
        let cloudQuoteErr: string | null = null;
        try {
          const res = await saveBillingQuoteAction(payload);
          if (res.success && res.data) {
            saved = res.data;
            setCloudReady(true);
            setCloudLoadError(null);
          } else {
            cloudQuoteErr = res.error || 'Cloud save rejected';
          }
        } catch (err) {
          cloudQuoteErr = err instanceof Error ? err.message : 'Cloud request failed';
        }

        const finalQuote: BillingQuote = saved || {
          ...payload,
          id: editingId || `local-qt-${Date.now()}`,
          createdAt: new Date().toISOString(),
        };

        setQuotes((prev) => {
          const exists = prev.some((q) => q.id === finalQuote.id);
          return exists
            ? prev.map((q) => (q.id === finalQuote.id ? finalQuote : q))
            : [finalQuote, ...prev];
        });

        setEditorKind(null);
        setActiveTab('quotes');
        setPreviewDoc({ kind: 'QUOTE', data: finalQuote });
        if (saved) {
          notify(`Quotation ${finalQuote.quoteNumber} saved to Cloud!`);
        } else {
          notify(
            `Saved in browser only (Cloud failed: ${cloudQuoteErr || 'unknown error'})`,
            'err'
          );
        }
      }
    } finally {
      setIsSavingDoc(false);
    }
  };

  const handleRecordInvoicePayment = async (
    inv: BillingInvoice,
    payment: NewInvoicePaymentInput
  ) => {
    const existingHistory: BillingPaymentRecord[] =
      inv.paymentHistory && inv.paymentHistory.length > 0
        ? [...inv.paymentHistory]
        : inv.amountPaid > 0
        ? [
            {
              id: `pmt-legacy-${inv.id}`,
              date: inv.invoiceDate || todayIso,
              recordedAt: inv.createdAt || new Date().toISOString(),
              amount: inv.amountPaid,
              method: inv.paymentMethod || 'Recorded Payment',
              reference: inv.paymentReference || '',
              note: 'Previously recorded payment',
            },
          ]
        : [];

    const addAmt = Math.min(
      Math.max(0, inv.balanceDue),
      Math.max(0, Math.round((Number(payment.amount) || 0) * 100) / 100)
    );
    if (addAmt <= 0) return;

    const newRecord: BillingPaymentRecord = {
      id: `pmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: payment.date || todayIso,
      recordedAt: new Date().toISOString(),
      amount: addAmt,
      method: payment.method || 'Cash',
      reference: payment.reference.trim(),
      note: payment.note.trim() || undefined,
      exchangeRateLkr: payment.exchangeRateLkr,
    };

    const nextHistory = [...existingHistory, newRecord];
    const activePaidTotal = nextHistory
      .filter((p) => !p.voided)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const newAmountPaid = Math.min(inv.totalAmount, Math.round(activePaidTotal * 100) / 100);
    const balanceDue = Math.max(0, Math.round((inv.totalAmount - newAmountPaid) * 100) / 100);
    const nextStatus: InvoiceStatusType =
      balanceDue <= 0 ? 'PAID' : newAmountPaid > 0 ? 'PARTIAL' : inv.status;

    const updated: BillingInvoice = {
      ...inv,
      amountPaid: newAmountPaid,
      balanceDue,
      paymentMethod: newRecord.method,
      paymentReference: newRecord.reference || inv.paymentReference || '',
      paymentHistory: nextHistory,
      status: nextStatus,
    };

    try {
      await saveBillingInvoiceAction(updated);
    } catch {
      // local fallback
    }
    setInvoices((prev) => prev.map((i) => (i.id === inv.id ? updated : i)));
    setPreviewDoc({ kind: 'INVOICE', data: updated });
    const invCur = normalizeBillingCurrency(inv.currency || inv.lineItems[0]?.currency);
    notify(
      `Payment #${nextHistory.filter((p) => !p.voided).length} (${formatMoney(addAmt, invCur)} via ${newRecord.method}) recorded for ${inv.invoiceNumber}`
    );
  };

  const handleVoidInvoicePayment = async (
    inv: BillingInvoice,
    paymentId: string,
    reason: string
  ) => {
    const nextHistory = (inv.paymentHistory || []).map((p) =>
      p.id === paymentId
        ? {
            ...p,
            voided: true,
            voidReason: reason,
            voidedAt: new Date().toISOString(),
          }
        : p
    );
    const activePaid = nextHistory
      .filter((p) => !p.voided)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const newAmountPaid = Math.min(inv.totalAmount, Math.round(activePaid * 100) / 100);
    const balanceDue = Math.max(0, Math.round((inv.totalAmount - newAmountPaid) * 100) / 100);
    const nextStatus: InvoiceStatusType =
      balanceDue <= 0 && inv.totalAmount > 0
        ? 'PAID'
        : newAmountPaid > 0
        ? 'PARTIAL'
        : 'SENT';

    const updated: BillingInvoice = {
      ...inv,
      amountPaid: newAmountPaid,
      balanceDue,
      paymentHistory: nextHistory,
      status: nextStatus,
    };

    try {
      await saveBillingInvoiceAction(updated);
    } catch {
      // local fallback
    }
    setInvoices((prev) => prev.map((i) => (i.id === inv.id ? updated : i)));
    setPreviewDoc({ kind: 'INVOICE', data: updated });
    notify(`Reversed payment on ${inv.invoiceNumber}`);
  };

  const handleDownloadCustomerStatementPdf = (cust: BillingCustomer) => {
    const custKey = (cust.companyName || cust.customerName).trim().toLowerCase();
    const custInvs = invoices
      .filter(
        (inv) =>
          inv.status !== 'VOID' &&
          ((inv.companyName || inv.customerName).trim().toLowerCase() === custKey ||
            inv.customerName.trim().toLowerCase() === cust.customerName.trim().toLowerCase())
      )
      .sort((a, b) => (a.invoiceDate || '').localeCompare(b.invoiceDate || ''));

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const marginX = 14;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.setTextColor(0, 26, 61);
    pdf.text('DINUSHA EMBROIDERY', marginX, 18);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text('177/5 New Kandy Rd, Weliweriya, Sri Lanka • Tel: (+94) 77 774 8849', marginX, 23);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(15);
    pdf.setTextColor(0, 45, 98);
    pdf.text('CUSTOMER STATEMENT', pageW - marginX, 18, { align: 'right' });
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(`Generated: ${new Date().toISOString().slice(0, 10)}`, pageW - marginX, 23, {
      align: 'right',
    });

    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.5);
    pdf.line(marginX, 27, pageW - marginX, 27);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.setTextColor(15, 23, 42);
    pdf.text(`Account: ${cust.companyName || cust.customerName}`, marginX, 34);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    if (cust.billingAddress) {
      pdf.text(cust.billingAddress.replace(/\n+/g, ', '), marginX, 39);
    }

    const totalsByCur: Record<string, { billed: number; paid: number; due: number }> = {
      LKR: { billed: 0, paid: 0, due: 0 },
      USD: { billed: 0, paid: 0, due: 0 },
    };

    const rows = custInvs.map((inv, idx) => {
      const cur = normalizeBillingCurrency(inv.currency || inv.lineItems[0]?.currency);
      if (!totalsByCur[cur]) totalsByCur[cur] = { billed: 0, paid: 0, due: 0 };
      totalsByCur[cur].billed += Number(inv.totalAmount) || 0;
      totalsByCur[cur].paid += Number(inv.amountPaid) || 0;
      totalsByCur[cur].due += Number(inv.balanceDue) || 0;
      const pmtCount = (inv.paymentHistory || []).filter((p) => !p.voided).length;
      return [
        String(idx + 1),
        inv.invoiceDate || '—',
        inv.invoiceNumber,
        inv.orderNumber || inv.lineItems[0]?.styleCode || '—',
        cur,
        formatMoney(inv.totalAmount, cur),
        `${formatMoney(inv.amountPaid, cur)}${pmtCount > 0 ? ` (${pmtCount})` : ''}`,
        formatMoney(inv.balanceDue, cur),
      ];
    });

    autoTable(pdf, {
      startY: 45,
      margin: { left: marginX, right: marginX },
      head: [['#', 'Date', 'Invoice #', 'Style / Order', 'Cur', 'Billed', 'Paid', 'Balance Due']],
      body:
        rows.length > 0
          ? rows
          : [['—', '—', 'No invoices recorded yet', '—', '—', '0.00', '0.00', '0.00']],
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [0, 26, 61], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 8, halign: 'center' },
        4: { cellWidth: 12, halign: 'center', fontStyle: 'bold' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right', fontStyle: 'bold' },
      },
    });

    let summaryY =
      ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 65) +
      10;
    if (summaryY > 250) {
      pdf.addPage();
      summaryY = 20;
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(0, 26, 61);
    pdf.text('CURRENCY SUMMARY (LKR & USD SEPARATED)', marginX, summaryY);

    autoTable(pdf, {
      startY: summaryY + 3,
      margin: { left: marginX, right: marginX },
      head: [['Currency', 'Total Billed', 'Total Paid', 'Total Balance Due']],
      body: Object.entries(totalsByCur)
        .filter(([cur, t]) => cur === 'LKR' || cur === 'USD' || t.billed > 0)
        .map(([cur, t]) => [
          cur,
          formatMoney(t.billed, cur),
          formatMoney(t.paid, cur),
          formatMoney(t.due, cur),
        ]),
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 2.5, fontStyle: 'bold' },
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255] },
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right', textColor: [4, 120, 87] },
        3: { halign: 'right', textColor: [190, 18, 60] },
      },
    });

    const safeCust = (cust.companyName || cust.customerName).replace(/[^a-zA-Z0-9_-]/g, '_');
    pdf.save(`Statement_${safeCust}.pdf`);
    notify(`Downloaded statement PDF for ${cust.companyName || cust.customerName}`);
  };

  const openQuickAddItemPopup = (rowIdx: number) => {
    const row = lineItems[rowIdx];
    setQuickAddItemRowIdx(rowIdx);
    setQuickItemName(row?.itemName?.trim() || '');
    setQuickItemSku(row?.styleCode?.trim() || '');
    setQuickItemDesc(row?.description?.trim() || '');
    setQuickItemRate(row && Number(row.rate) > 0 ? String(row.rate) : '');
    setQuickItemUnit(row?.unit || 'pcs');
    setQuickItemCurrency(docCurrency);
  };

  const handleSaveQuickCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quickAddItemRowIdx === null) return;
    const trimmedName = quickItemName.trim();
    if (!trimmedName) return;

    setSavingQuickItem(true);
    const payload = {
      name: trimmedName,
      sku: quickItemSku.trim(),
      description: quickItemDesc.trim(),
      rate: parseFloat(quickItemRate) || 0,
      currency: quickItemCurrency,
      unit: quickItemUnit.trim() || 'pcs',
    };
    const res = await saveBillingCatalogItemAction(payload);
    const created: BillingCatalogItem = res.data || {
      id: `local-item-${Date.now()}`,
      ...payload,
      source: 'CUSTOM',
    };
    setCustomItems((prev) => [created, ...prev]);

    const targetIdx = quickAddItemRowIdx;
    setDocCurrency(created.currency);
    updateLineItem(targetIdx, {
      styleCode: created.sku || '',
      itemName: created.name,
      description: created.description || '',
      unit: created.unit || 'pcs',
      rate: created.rate,
      currency: created.currency,
    });

    setSavingQuickItem(false);
    setQuickAddItemRowIdx(null);
    notify(`Item "${created.name}" added and selected on row #${targetIdx + 1}!`);
  };

  const handleMarkInvoiceAsSent = async (inv: BillingInvoice) => {
    if (isInvoicePaid(inv) || inv.status === 'PAID' || inv.status === 'SENT') return;
    const updated: BillingInvoice = {
      ...inv,
      status: 'SENT',
    };
    try {
      await saveBillingInvoiceAction(updated);
    } catch {
      // local fallback
    }
    setInvoices((prev) => prev.map((i) => (i.id === inv.id ? updated : i)));
    if (previewDoc?.kind === 'INVOICE' && previewDoc.data.id === inv.id) {
      setPreviewDoc({ kind: 'INVOICE', data: updated });
    }
    notify(`Invoice ${inv.invoiceNumber} marked as SENT!`);
  };

  const handleDeleteInvoice = (inv: BillingInvoice) => {
    if (isInvoicePaid(inv)) {
      notify('Paid invoices cannot be deleted.', 'err');
      return;
    }
    setPendingDeleteDoc({ kind: 'INVOICE', inv });
  };

  const handleSubmitPaidInvoiceApprovalRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paidInvoiceRequestTarget) return;
    const { inv, actionType } = paidInvoiceRequestTarget;
    const reasonTrim = paidInvoiceRequestReason.trim();
    if (reasonTrim.length < 3) {
      setPaidInvoiceReqError('Please enter a reason (at least 3 characters) for Admin review.');
      return;
    }

    setPaidInvoiceReqError(null);
    setSubmittingApprovalReq(true);

    const targetLabel = `${inv.invoiceNumber} — ${inv.customerName}`;
    const invCur = normalizeBillingCurrency(inv.currency || inv.lineItems[0]?.currency);
    const amountLabel = formatMoney(inv.totalAmount, invCur);

    const res = await submitApprovalRequestAction({
      requestKind: actionType,
      targetId: inv.id,
      targetLabel,
      amountLabel,
      reason: reasonTrim,
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerName: inv.customerName,
    });

    setSubmittingApprovalReq(false);

    const createdReq: ErpApprovalRequestEntity = res.request || {
      id: `local-req-${Date.now()}`,
      requestKind: actionType,
      status: 'PENDING',
      targetId: inv.id,
      targetLabel,
      amountLabel,
      reason: reasonTrim,
      requestedByName: 'Billing User',
      requestedByEmail: '',
      requestedByRole: '',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
      resolvedByName: null,
      adminNote: null,
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerName: inv.customerName,
    };

    setApprovalRequests((prev) => {
      const next = [createdReq, ...prev.filter((r) => r.id !== createdReq.id)];
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(LOCAL_APPROVAL_REQUESTS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });

    setPaidInvoiceRequestTarget(null);
    setPaidInvoiceRequestReason('');
    notify(
      `Request to ${
        actionType === 'INVOICE_DELETE' ? 'delete' : 'update'
      } Paid Invoice ${inv.invoiceNumber} sent to Admin Approval Requests tab!`
    );
  };

  const handleDeleteQuote = (qt: BillingQuote) => {
    setPendingDeleteDoc({ kind: 'QUOTE', qt });
  };

  const handleConfirmDeleteDoc = async () => {
    if (!pendingDeleteDoc || isDeletingDoc) return;
    setIsDeletingDoc(true);
    try {
      if (pendingDeleteDoc.kind === 'INVOICE') {
        const inv = pendingDeleteDoc.inv;
        const res = await deleteBillingDocumentAction('billing_invoices', inv.id);
        if (!res.success) {
          notify(res.error || `Failed to delete invoice ${inv.invoiceNumber}`, 'err');
          return;
        }
        setInvoices((prev) => prev.filter((i) => i.id !== inv.id));
        if (previewDoc?.kind === 'INVOICE' && previewDoc.data.id === inv.id) {
          setPreviewDoc(null);
        }
        setPendingDeleteDoc(null);
        notify(`Deleted invoice ${inv.invoiceNumber}`);
      } else {
        const qt = pendingDeleteDoc.qt;
        const res = await deleteBillingDocumentAction('billing_quotes', qt.id);
        if (!res.success) {
          notify(res.error || `Failed to delete quotation ${qt.quoteNumber}`, 'err');
          return;
        }
        setQuotes((prev) => prev.filter((q) => q.id !== qt.id));
        if (previewDoc?.kind === 'QUOTE' && previewDoc.data.id === qt.id) {
          setPreviewDoc(null);
        }
        setPendingDeleteDoc(null);
        notify(`Deleted quote ${qt.quoteNumber}`);
      }
    } finally {
      setIsDeletingDoc(false);
    }
  };

  const resetCustomerForm = () => {
    setEditingCustomerTarget(null);
    setNewCustName('');
    setNewCustCompany('');
    setNewCustEmail('');
    setNewCustPhone('');
    setNewCustAddress('');
    setNewCustIsTax(false);
    setNewCustTaxTin('');
    setNewCustTaxLegalName('');
    setNewCustTaxAddress('');
    setNewCustTaxPhone('');
  };

  const startEditCustomer = (cust: BillingCustomer) => {
    setEditingCustomerTarget(cust);
    setNewCustName(cust.customerName || '');
    setNewCustCompany(cust.companyName || '');
    setNewCustEmail(cust.email || '');
    setNewCustPhone(cust.phone || '');
    setNewCustAddress(cust.billingAddress || '');
    setNewCustIsTax(Boolean(cust.isTaxCustomer));
    setNewCustTaxTin(normalizeTin9(cust.taxTin));
    setNewCustTaxLegalName(cust.taxLegalName || cust.companyName || cust.customerName || '');
    setNewCustTaxAddress(cust.taxAddress || cust.billingAddress || '');
    setNewCustTaxPhone(cust.taxPhone || cust.phone || '');
  };

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) return;

    const cleanTin = newCustIsTax ? normalizeTin9(newCustTaxTin) : '';
    if (newCustIsTax && !isValidTin9(cleanTin)) {
      notify('Error: Tax Customer kenek nam 9-digit Purchaser TIN eka hariyata danna.');
      return;
    }

    const taxProfile: CustomerTaxProfile = {
      isTaxCustomer: newCustIsTax,
      taxTin: cleanTin,
      taxLegalName: newCustIsTax
        ? newCustTaxLegalName.trim() || newCustCompany.trim() || newCustName.trim()
        : '',
      taxAddress: newCustIsTax ? newCustTaxAddress.trim() || newCustAddress.trim() : '',
      taxPhone: newCustIsTax ? newCustTaxPhone.trim() || newCustPhone.trim() : '',
      defaultVatRate: newCustIsTax ? supplierTaxProfile.defaultVatRate || 18 : 0,
    };

    const payload = {
      customerName: newCustName.trim(),
      companyName: newCustCompany.trim() || newCustName.trim(),
      email: newCustEmail.trim(),
      phone: newCustPhone.trim(),
      billingAddress: newCustAddress.trim(),
      shippingAddress: '',
      notes: editingCustomerTarget?.notes || '',
      ...taxProfile,
    };

    setSavingCustomerForm(true);

    if (editingCustomerTarget) {
      if (editingCustomerTarget.id.startsWith('erp-comp-')) {
        const rawCompId = editingCustomerTarget.id.slice('erp-comp-'.length);
        const compRes = await saveCompanyAction(
          {
            name: payload.companyName,
            contactPerson: payload.customerName,
            email: payload.email,
            phone: payload.phone,
            address: payload.billingAddress,
            colorScheme: 'indigo',
            ...taxProfile,
          },
          rawCompId
        );

        const updatedComp = compRes.company;
        setErpCompanies((prev) =>
          prev.map((c) =>
            c.id === rawCompId
              ? updatedComp || {
                  ...c,
                  name: payload.companyName,
                  contactPerson: payload.customerName,
                  email: payload.email,
                  phone: payload.phone,
                  address: payload.billingAddress,
                  ...taxProfile,
                }
              : c
          )
        );
      } else {
        const res = await saveBillingCustomerAction({
          ...payload,
          id: editingCustomerTarget.id,
        });
        const updatedCust: BillingCustomer = res.data || {
          ...editingCustomerTarget,
          ...payload,
        };
        setCustomCustomers((prev) =>
          prev.map((c) => (c.id === editingCustomerTarget.id ? updatedCust : c))
        );
      }

      saveCustomerTaxProfileAction({
        keys: [
          editingCustomerTarget.id,
          editingCustomerTarget.companyName,
          payload.companyName,
          payload.customerName,
          taxProfile.taxLegalName,
        ],
        profile: taxProfile,
      }).catch(() => {});

      setCustomerTaxProfiles((prev) => ({
        ...prev,
        [normalizeCustomerTaxKey(editingCustomerTarget.id)]: taxProfile,
        [normalizeCustomerTaxKey(payload.companyName)]: taxProfile,
        [normalizeCustomerTaxKey(payload.customerName)]: taxProfile,
        ...(taxProfile.taxLegalName
          ? { [normalizeCustomerTaxKey(taxProfile.taxLegalName)]: taxProfile }
          : {}),
      }));

      setSavingCustomerForm(false);
      notify(
        `Customer "${payload.companyName}" updated${
          taxProfile.isTaxCustomer ? ` (Tax Customer • TIN: ${taxProfile.taxTin})` : ''
        }!`
      );
      resetCustomerForm();
      return;
    }

    // Create New Customer & Sync to ERP Partner Companies (clients table) in Supabase
    try {
      const compRes = await saveCompanyAction({
        name: payload.companyName,
        contactPerson: payload.customerName,
        email: payload.email,
        phone: payload.phone,
        address: payload.billingAddress,
        colorScheme: 'indigo',
        ...taxProfile,
      });
      if (compRes.success && compRes.company) {
        setErpCompanies((prev) => [
          compRes.company!,
          ...prev.filter((c) => c.id !== compRes.company!.id),
        ]);
      }
    } catch {
      // ignore if duplicate
    }

    const res = await saveBillingCustomerAction(payload);
    const created: BillingCustomer = res.data || {
      id: `local-cust-${Date.now()}`,
      ...payload,
      source: 'CUSTOM',
    };

    saveCustomerTaxProfileAction({
      keys: [created.id, created.companyName, created.customerName],
      profile: taxProfile,
    }).catch(() => {});

    setCustomerTaxProfiles((prev) => ({
      ...prev,
      [normalizeCustomerTaxKey(created.id)]: taxProfile,
      [normalizeCustomerTaxKey(created.companyName)]: taxProfile,
      [normalizeCustomerTaxKey(created.customerName)]: taxProfile,
    }));

    setCustomCustomers((prev) => [created, ...prev]);
    setSavingCustomerForm(false);
    resetCustomerForm();
    notify(
      `Customer "${created.customerName}" registered${
        taxProfile.isTaxCustomer ? ` (Tax Customer • TIN: ${taxProfile.taxTin})` : ''
      }`
    );
  };

  const openCustomerTaxSetupModal = (cust: BillingCustomer) => {
    setEditingCustTaxTarget(cust);
    setCustModalIsTax(Boolean(cust.isTaxCustomer));
    setCustModalTin(normalizeTin9(cust.taxTin));
    setCustModalLegalName(cust.taxLegalName || cust.companyName || cust.customerName);
    setCustModalAddress(cust.taxAddress || cust.billingAddress || '');
    setCustModalPhone(cust.taxPhone || cust.phone || '');
  };

  const handleSaveCustomerTaxSetupModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustTaxTarget) return;
    const cleanTin = custModalIsTax ? normalizeTin9(custModalTin) : '';
    if (custModalIsTax && !isValidTin9(cleanTin)) {
      notify('Error: Please enter a valid 9-digit Customer TIN.');
      return;
    }

    const nextProfile: CustomerTaxProfile = {
      isTaxCustomer: custModalIsTax,
      taxTin: cleanTin,
      taxLegalName: custModalIsTax
        ? custModalLegalName.trim() || editingCustTaxTarget.companyName
        : '',
      taxAddress: custModalIsTax
        ? custModalAddress.trim() || editingCustTaxTarget.billingAddress
        : '',
      taxPhone: custModalIsTax ? custModalPhone.trim() || editingCustTaxTarget.phone : '',
      defaultVatRate: custModalIsTax ? supplierTaxProfile.defaultVatRate || 18 : 0,
    };

    setSavingCustTax(true);
    await saveCustomerTaxProfileAction({
      keys: [
        editingCustTaxTarget.id,
        editingCustTaxTarget.companyName,
        editingCustTaxTarget.customerName,
        nextProfile.taxLegalName,
      ],
      profile: nextProfile,
    });
    setSavingCustTax(false);

    setCustomerTaxProfiles((prev) => ({
      ...prev,
      [normalizeCustomerTaxKey(editingCustTaxTarget.id)]: nextProfile,
      [normalizeCustomerTaxKey(editingCustTaxTarget.companyName)]: nextProfile,
      [normalizeCustomerTaxKey(editingCustTaxTarget.customerName)]: nextProfile,
    }));

    setEditingCustTaxTarget(null);
    notify(
      nextProfile.isTaxCustomer
        ? `Marked "${editingCustTaxTarget.companyName}" as Tax Customer (TIN: ${nextProfile.taxTin})`
        : `Marked "${editingCustTaxTarget.companyName}" as Normal (Non-Tax) Customer`
    );
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName.trim()) return;
    const payload = {
      name: newItemName.trim(),
      sku: newItemSku.trim(),
      description: newItemDesc.trim(),
      rate: parseFloat(newItemRate) || 0,
      currency: 'LKR' as const,
      unit: newItemUnit || 'pcs',
    };
    const res = await saveBillingCatalogItemAction(payload);
    const created: BillingCatalogItem = res.data || {
      id: `local-item-${Date.now()}`,
      ...payload,
      source: 'CUSTOM',
    };
    setCustomItems((prev) => [created, ...prev]);
    setNewItemName('');
    setNewItemSku('');
    setNewItemDesc('');
    setNewItemRate('');
    notify(`Item "${created.name}" added to catalog`);
  };

  // Filtered lists
  const filteredInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    return invoices.filter((inv) => {
      const overdueDays = computeOverdueDays(inv.dueDate, inv.balanceDue);
      if (invoiceStatusFilter === 'OVERDUE' && overdueDays <= 0) return false;
      if (
        invoiceStatusFilter !== 'ALL' &&
        invoiceStatusFilter !== 'OVERDUE' &&
        inv.status !== invoiceStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.orderNumber.toLowerCase().includes(q) ||
        inv.subject.toLowerCase().includes(q)
      );
    });
  }, [invoices, invoiceSearch, invoiceStatusFilter]);

  const taxInvoicesOnly = useMemo(
    () =>
      invoices.filter(
        (inv) => Boolean(inv.isTaxInvoice) || isGazetteTaxInvoiceNo(inv.invoiceNumber)
      ),
    [invoices]
  );

  const filteredTaxInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    return taxInvoicesOnly.filter((inv) => {
      const overdueDays = computeOverdueDays(inv.dueDate, inv.balanceDue);
      if (invoiceStatusFilter === 'OVERDUE' && overdueDays <= 0) return false;
      if (
        invoiceStatusFilter !== 'ALL' &&
        invoiceStatusFilter !== 'OVERDUE' &&
        inv.status !== invoiceStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.companyName.toLowerCase().includes(q) ||
        (inv.customerTaxNo || '').toLowerCase().includes(q) ||
        inv.orderNumber.toLowerCase().includes(q) ||
        inv.subject.toLowerCase().includes(q)
      );
    });
  }, [taxInvoicesOnly, invoiceSearch, invoiceStatusFilter]);

  const taxInvoicesSummaryLkr = useMemo(() => {
    let count = 0;
    let supplyLkr = 0;
    let vatLkr = 0;
    let inclVatLkr = 0;
    taxInvoicesOnly.forEach((inv) => {
      if (inv.status === 'VOID') return;
      count += 1;
      const calc = computeTaxInvoiceBreakdownLkr(inv);
      supplyLkr += calc.totalValueSupplyLkr;
      vatLkr += calc.vatAmountLkr;
      inclVatLkr += calc.totalInclVatLkr;
    });
    return {
      count,
      supplyLkr: round2(supplyLkr),
      vatLkr: round2(vatLkr),
      inclVatLkr: round2(inclVatLkr),
    };
  }, [taxInvoicesOnly]);

  const sampleSpecimenInvoice: BillingInvoice = useMemo(() => {
    if (taxInvoicesOnly[0]) return taxInvoicesOnly[0];
    const taxCust = allCustomers.find((c) => c.isTaxCustomer) || allCustomers[0];
    const vatRate = supplierTaxProfile.defaultVatRate || 18;
    const base = 150000;
    const vatAmt = round2((base * vatRate) / 100);
    return {
      id: 'specimen-preview',
      invoiceNumber: getNextTaxInvoiceNumber(todayIso),
      orderNumber: 'PO-2026/001',
      quoteNumber: '',
      customerId: taxCust?.id || '',
      customerName: taxCust?.customerName || 'Sample Apparel (Pvt) Ltd',
      companyName: taxCust?.taxLegalName || taxCust?.companyName || 'Sample Apparel (Pvt) Ltd',
      billingAddress:
        taxCust?.taxAddress || taxCust?.billingAddress || 'No. 45, Industrial Zone, Katunayake',
      shippingAddress: '',
      customerPhone: taxCust?.taxPhone || taxCust?.phone || '0112255000',
      customerEmail: taxCust?.email || '',
      customerTaxNo: normalizeTin9(taxCust?.taxTin) || '114000000',
      supplierTaxNo: supplierTaxProfile.supplierTin,
      isTaxInvoice: true,
      dateOfSupply: todayIso,
      placeOfSupply: supplierTaxProfile.defaultPlaceOfSupply || 'Weliweriya',
      exchangeRateLkr: 1,
      vatRate,
      amountInWords: numberToLkrWords(base + vatAmt),
      supplierLegalName: supplierTaxProfile.supplierLegalName,
      supplierAddress: supplierTaxProfile.supplierAddress,
      supplierPhone: supplierTaxProfile.supplierPhone,
      usdBankDetails: supplierTaxProfile.usdBankDetails,
      invoiceDate: todayIso,
      paymentTerms: 'Due On Receipt',
      dueDate: todayIso,
      salesperson: '',
      subject: 'Garment Embroidery Services',
      status: 'DRAFT',
      currency: 'LKR',
      lineItems: [
        {
          id: 'spec-1',
          styleCode: 'ST-001',
          itemName: 'Logo Chest Embroidery (Bulk Production)',
          description: '6-color satin stitch embroidery',
          orderQty: 1000,
          missingPanelsQty: 0,
          damagedQty: 0,
          freeSampleQty: 0,
          qty: 1000,
          unit: 'pcs',
          rate: 150,
          currency: 'LKR',
          taxPercent: vatRate,
          amount: base + vatAmt,
        },
      ],
      subTotal: base,
      taxTotal: vatAmt,
      discountValue: 0,
      discountType: 'PERCENT',
      shippingCharges: 0,
      adjustmentLabel: '',
      adjustmentAmount: 0,
      totalAmount: base + vatAmt,
      amountPaid: 0,
      balanceDue: base + vatAmt,
      paymentMethod: 'Bank Transfer',
      paymentReference: '',
      paymentHistory: [],
      customerNotes: '',
      termsAndConditions: '',
      createdAt: todayIso,
    };
  }, [taxInvoicesOnly, allCustomers, supplierTaxProfile, todayIso]);

  const filteredQuotes = useMemo(() => {
    const q = quoteSearch.trim().toLowerCase();
    if (!q) return quotes;
    return quotes.filter(
      (qt) =>
        qt.quoteNumber.toLowerCase().includes(q) ||
        qt.customerName.toLowerCase().includes(q) ||
        qt.referenceNumber.toLowerCase().includes(q)
    );
  }, [quotes, quoteSearch]);

  // Web Inquiry helpers
  const selectedWeb = useMemo(
    () => webQuotations.find((q) => q.id === selectedWebId) || null,
    [webQuotations, selectedWebId]
  );

  const filteredWeb = useMemo(() => {
    const q = webSearch.trim().toLowerCase();
    return webQuotations.filter((item) => {
      if (webStatusFilter !== 'ALL' && item.status !== webStatusFilter) return false;
      if (!q) return true;
      return (
        item.customerName.toLowerCase().includes(q) ||
        item.companyName.toLowerCase().includes(q) ||
        item.serviceType.toLowerCase().includes(q)
      );
    });
  }, [webQuotations, webSearch, webStatusFilter]);

  const handleSaveWebInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWeb) return;
    setSavingWeb(true);
    const res = await updateQuotationStatusAction({
      id: selectedWeb.id,
      status: editWebStatus,
      adminNotes: editWebNotes,
    });
    setSavingWeb(false);
    if (res.success && res.quotation) {
      const updated = res.quotation;
      setWebQuotations((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
      notify('Web inquiry updated.');
    }
  };

  return (
    <div className="space-y-6">
      {/* TOP ZOHO-STYLE BILLING HEADER */}
      <div className="rounded-3xl bg-gradient-to-br from-[#001a3d] via-[#002d62] to-[#132ea0] p-5 sm:p-6 text-white shadow-lg border border-blue-900/40">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-white/10 text-blue-200 border border-white/15">
                <FileSpreadsheet className="w-3 h-3 text-emerald-300" />
                Dinusha Commercial &amp; Tax Billing
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                  loading
                    ? 'bg-blue-500/20 text-blue-100 border-blue-400/30'
                    : cloudReady
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30'
                    : 'bg-amber-500/20 text-amber-200 border-amber-400/30'
                }`}
                title={cloudLoadError || undefined}
              >
                {loading ? (
                  <>
                    <Cloud className="w-3 h-3 animate-pulse" /> Connecting Cloud...
                  </>
                ) : cloudReady ? (
                  <>
                    <Cloud className="w-3 h-3" /> Cloud Synced
                  </>
                ) : (
                  <>
                    <HardDrive className="w-3 h-3" /> Browser Storage Mode
                  </>
                )}
              </span>
              {!loading && !cloudReady && (
                <button
                  type="button"
                  onClick={() => void loadBillingBundle()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/15 hover:bg-white/25 text-white border border-white/25 cursor-pointer"
                >
                  Retry Cloud
                </button>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight">
              Invoices, Gazette Tax Invoices &amp; Quotations
            </h2>
            <p className="text-xs text-blue-200/80">
              DINUSHA EMBROIDERY INTERNATIONAL (PVT) LTD • TIN: {supplierTaxProfile.supplierTin} • Tax Invoices ({supplierTaxProfile.branchCode} • 26DEC_DINUE_00001), Normal Invoices (INV-0000001+) &amp; Quotations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => openNewQuote()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold border border-white/20 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New Quote (QT)
            </button>
            <button
              type="button"
              onClick={() => openNewInvoice(undefined, false)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black shadow-md transition cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4" />
              + New Invoice (INV)
            </button>
            <button
              type="button"
              onClick={() => openNewInvoice(undefined, true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-500 hover:bg-violet-400 text-white text-xs font-black shadow-md transition cursor-pointer"
            >
              <Receipt className="w-4 h-4" />
              + New Tax Invoice
            </button>
          </div>
        </div>

        {/* NAVIGATION PILLS */}
        <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-white/15">
          {[
            { id: 'invoices', label: `All Invoices (${invoices.length})`, icon: FileCheck2 },
            { id: 'taxInvoices', label: `Tax Invoices (${taxInvoicesOnly.length})`, icon: Receipt },
            { id: 'quotes', label: `All Quotes (${quotes.length})`, icon: FileText },
            { id: 'customers', label: `Customers (${allCustomers.length})`, icon: Users },
            { id: 'items', label: `Items & Styles (${allCatalogItems.length})`, icon: Package },
            {
              id: 'webInquiries',
              label: `Website Quote Requests (${webQuotations.length})`,
              icon: Mail,
            },
            {
              id: 'taxSummary',
              label: 'Monthly Tax Summary (VAT)',
              icon: Layers,
            },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as BillingWorkspaceTab)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  active
                    ? 'bg-white text-[#001a3d] shadow-md'
                    : 'bg-white/10 text-blue-100 hover:bg-white/20 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* =========================================================
          TAB 1: ALL INVOICES
      ========================================================= */}
      {activeTab === 'invoices' && (
        <div className="space-y-5">
          {/* ZOHO PAYMENT SUMMARY BANNER — SEPARATED BY CURRENCY (LKR / USD) */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Payment Summary (LKR &amp; USD Separated)
              </p>
              <div className="flex items-center gap-1.5">
                {invoiceSummary.currencies.map((cur) => (
                  <span
                    key={cur}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                      cur === 'USD'
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : cur === 'LKR'
                        ? 'bg-slate-100 text-slate-700 border border-slate-200'
                        : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                    }`}
                  >
                    {cur}
                  </span>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
              {[
                {
                  key: 'totalOutstanding' as const,
                  label: 'Total Outstanding Receivables',
                  activeColor: 'text-slate-900',
                  padClass: 'pr-4',
                },
                {
                  key: 'dueToday' as const,
                  label: 'Due Today',
                  activeColor: 'text-amber-600',
                  padClass: 'pt-3 sm:pt-0 sm:px-4',
                },
                {
                  key: 'dueWithin30Days' as const,
                  label: 'Due Within 30 Days',
                  activeColor: 'text-slate-800',
                  padClass: 'pt-3 sm:pt-0 sm:px-4',
                },
                {
                  key: 'overdueTotal' as const,
                  label: 'Overdue Invoices',
                  activeColor: 'text-rose-600',
                  padClass: 'pt-3 sm:pt-0 sm:px-4',
                },
                {
                  key: 'collectedTotal' as const,
                  label: 'Total Collected (Income)',
                  activeColor: 'text-emerald-700',
                  padClass: 'pt-3 sm:pt-0 sm:pl-4',
                },
              ].map((metric) => (
                <div key={metric.key} className={metric.padClass}>
                  <p className="text-xs font-semibold text-slate-500">{metric.label}</p>
                  <div className="mt-1.5 space-y-1">
                    {invoiceSummary.currencies.map((cur) => {
                      const val = invoiceSummary.byCurrency[cur]?.[metric.key] || 0;
                      const isNonZero = val > 0;
                      return (
                        <div
                          key={cur}
                          className="flex items-baseline justify-between gap-2 tabular-nums"
                        >
                          <span
                            className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded uppercase shrink-0 ${
                              cur === 'USD'
                                ? 'bg-blue-50 text-blue-700'
                                : cur === 'LKR'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-indigo-50 text-indigo-700'
                            }`}
                          >
                            {cur}
                          </span>
                          <span
                            className={`${
                              metric.key === 'totalOutstanding' || metric.key === 'collectedTotal'
                                ? 'text-base font-black'
                                : 'text-sm font-extrabold'
                            } ${isNonZero ? metric.activeColor : 'text-slate-300 font-bold'}`}
                          >
                            {val.toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* FILTER & SEARCH BAR */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={invoiceSearch}
                  onChange={(e) => setInvoiceSearch(e.target.value)}
                  placeholder="Search Invoice#, Customer, Style..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium outline-none focus:bg-white focus:border-blue-600"
                />
              </div>
              {(['ALL', 'DRAFT', 'SENT', 'PARTIAL', 'PAID', 'OVERDUE'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setInvoiceStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                    invoiceStatusFilter === st
                      ? 'bg-[#002d62] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => openNewInvoice()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#132ea0] hover:bg-[#002d62] text-white text-xs font-bold transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Invoice
            </button>
          </div>

          {/* INVOICES LIST (FULL TABLE OR ZOHO-STYLE SIDE-BY-SIDE SPLIT VIEW) */}
          {previewDoc?.kind === 'INVOICE' ? (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Left Sidebar: Compact Scrollable Invoice List */}
              <div className="xl:col-span-4 bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                    All Invoices ({filteredInvoices.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="text-[11px] font-bold text-[#1c39bb] hover:underline cursor-pointer"
                  >
                    Full Table View
                  </button>
                </div>
                <div className="divide-y divide-slate-100 max-h-[calc(100vh-14.5rem)] overflow-y-auto scrollbar-thin">
                  {filteredInvoices.length > 0 ? (
                    filteredInvoices.map((inv) => {
                      const isSelected = previewDoc.data.id === inv.id;
                      const invCur = inv.currency || inv.lineItems[0]?.currency || 'LKR';
                      const overdueDays = computeOverdueDays(inv.dueDate, inv.balanceDue);
                      return (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => setPreviewDoc({ kind: 'INVOICE', data: inv })}
                          className={`w-full text-left p-3.5 transition cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50/90 border-l-4 border-l-[#1c39bb]'
                              : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-extrabold text-xs text-slate-900 truncate">
                                {inv.customerName}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[11px]">
                                <span className="font-bold text-[#1c39bb]">{inv.invoiceNumber}</span>
                                <span className="text-slate-300">•</span>
                                <span className="text-slate-500">{inv.invoiceDate}</span>
                              </div>
                              {(inv.orderNumber || inv.lineItems[0]?.styleCode) && (
                                <div className="text-[10px] font-semibold text-slate-500 mt-0.5 truncate">
                                  Style: {inv.orderNumber || inv.lineItems[0]?.styleCode}
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-black text-xs text-slate-900 tabular-nums">
                                {formatMoney(inv.totalAmount, invCur)}
                              </div>
                              <div className="mt-1 flex items-center justify-end gap-1">
                                {isInvoicePaid(inv) ? (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[9px] uppercase">
                                    PAID
                                    {(inv.paymentHistory?.length || 0) > 1
                                      ? ` (${inv.paymentHistory!.length} pmts)`
                                      : ''}
                                  </span>
                                ) : overdueDays > 0 ? (
                                  <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 font-extrabold text-[9px] uppercase">
                                    OVERDUE {overdueDays}D
                                  </span>
                                ) : inv.amountPaid > 0 ? (
                                  <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-extrabold text-[9px] uppercase">
                                    PARTIAL
                                    {(inv.paymentHistory?.length || 0) > 0
                                      ? ` • ${inv.paymentHistory!.length} ${
                                          inv.paymentHistory!.length === 1 ? 'pmt' : 'pmts'
                                        }`
                                      : ''}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-extrabold text-[9px] uppercase">
                                    {inv.status}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No matching invoices.
                    </div>
                  )}
                </div>
              </div>

              {/* Right Side: Inline Live Invoice Preview & Direct PDF Download */}
              <div className="xl:col-span-8">
                <DocumentPreviewModal
                  inline
                  doc={previewDoc}
                  isPaidLocked={isInvoicePaid(previewDoc.data)}
                  isEditApproved={hasApprovedInvoiceEdit(previewDoc.data)}
                  isSuperAdmin={userRole === 'SUPER_ADMIN'}
                  onClose={() => setPreviewDoc(null)}
                  onEdit={() => openEditInvoice(previewDoc.data)}
                  onRecordPayment={handleRecordInvoicePayment}
                  onVoidPayment={handleVoidInvoicePayment}
                  onMarkAsSent={handleMarkInvoiceAsSent}
                />
              </div>
            </div>
          ) : (
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
            <div tabIndex={0} role="region" aria-label="All Invoices Table" className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                  <tr>
                    <th className="p-3.5">Date</th>
                    <th className="p-3.5">Invoice#</th>
                    <th className="p-3.5">Order / Style</th>
                    <th className="p-3.5">Customer Name</th>
                    <th className="p-3.5">Type</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5">Due Date</th>
                    <th className="p-3.5 text-right">Amount</th>
                    <th className="p-3.5 text-right">Balance Due</th>
                    <th className="p-3.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredInvoices.length > 0 ? (
                    filteredInvoices.map((inv) => {
                      const overdueDays = computeOverdueDays(inv.dueDate, inv.balanceDue);
                      return (
                        <tr
                          key={inv.id}
                          onClick={() => setPreviewDoc({ kind: 'INVOICE', data: inv })}
                          className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                        >
                          <td className="p-3.5 text-slate-600 font-medium">{inv.invoiceDate}</td>
                          <td className="p-3.5 font-extrabold text-[#1c39bb] hover:underline">
                            {inv.invoiceNumber}
                          </td>
                          <td className="p-3.5 text-slate-600 font-semibold">
                            {inv.orderNumber || inv.lineItems[0]?.styleCode || '—'}
                          </td>
                          <td className="p-3.5 font-bold text-slate-900">{inv.customerName}</td>
                          <td className="p-3.5">
                            {inv.isTaxInvoice ? (
                              <span className="px-2 py-0.5 rounded bg-violet-100 text-violet-800 font-extrabold text-[10px]">
                                TAX INVOICE
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-bold text-[10px]">
                                COMMERCIAL
                              </span>
                            )}
                          </td>
                          <td className="p-3.5">
                            {isInvoicePaid(inv) ? (
                              <div className="inline-flex flex-wrap items-center gap-1">
                                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[10px] inline-flex items-center gap-1">
                                  <Lock className="w-2.5 h-2.5" /> PAID &amp; LOCKED
                                </span>
                                {hasApprovedInvoiceEdit(inv) && (
                                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-extrabold text-[10px] inline-flex items-center gap-1">
                                    <Unlock className="w-2.5 h-2.5" /> Edit Approved
                                  </span>
                                )}
                                {getPendingInvoiceRequest(inv) && (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-extrabold text-[10px] inline-flex items-center gap-1">
                                    <Clock className="w-2.5 h-2.5" /> Pending Admin
                                  </span>
                                )}
                              </div>
                            ) : overdueDays > 0 ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-orange-100 text-orange-800 font-extrabold text-[10px]">
                                OVERDUE BY {overdueDays} DAYS
                              </span>
                            ) : inv.amountPaid > 0 ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 font-extrabold text-[10px]">
                                PARTIALLY PAID
                                {(inv.paymentHistory?.length || 0) > 0
                                  ? ` (${inv.paymentHistory!.length} ${
                                      inv.paymentHistory!.length === 1 ? 'pmt' : 'pmts'
                                    })`
                                  : ''}
                              </span>
                            ) : (
                              <span
                                className={`px-2.5 py-0.5 rounded-full font-extrabold text-[10px] ${
                                  inv.status === 'SENT'
                                    ? 'bg-sky-100 text-sky-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {inv.status}
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 text-slate-600">{inv.dueDate}</td>
                          <td className="p-3.5 text-right font-bold text-slate-900 tabular-nums">
                            {formatMoney(
                              inv.totalAmount,
                              inv.currency || inv.lineItems[0]?.currency || 'LKR'
                            )}
                          </td>
                          <td className="p-3.5 text-right font-black text-slate-900 tabular-nums">
                            {formatMoney(
                              inv.balanceDue,
                              inv.currency || inv.lineItems[0]?.currency || 'LKR'
                            )}
                          </td>
                          <td
                            className="p-3.5 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                title="View & Download PDF"
                                onClick={() => setPreviewDoc({ kind: 'INVOICE', data: inv })}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3 h-3" /> View / PDF
                              </button>
                              <button
                                type="button"
                                title={
                                  isInvoicePaid(inv) && !hasApprovedInvoiceEdit(inv)
                                    ? 'Request Admin Approval to Edit Paid Invoice'
                                    : 'Edit Invoice'
                                }
                                onClick={() => openEditInvoice(inv)}
                                className={`px-2 py-1 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                                  isInvoicePaid(inv) && !hasApprovedInvoiceEdit(inv)
                                    ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                                    : 'bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-800'
                                }`}
                              >
                                {isInvoicePaid(inv) && !hasApprovedInvoiceEdit(inv) ? (
                                  <>
                                    <Lock className="w-3 h-3" /> Request Edit
                                  </>
                                ) : (
                                  <>
                                    <Pencil className="w-3 h-3" /> Edit
                                  </>
                                )}
                              </button>
                              {inv.status === 'DRAFT' && !isInvoicePaid(inv) && (
                                <button
                                  type="button"
                                  title="Mark Invoice as Sent"
                                  onClick={() => handleMarkInvoiceAsSent(inv)}
                                  className="px-2 py-1 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Send className="w-3 h-3" /> Mark Sent
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isInvoicePaid(inv)}
                                aria-label={
                                  isInvoicePaid(inv)
                                    ? 'Paid invoices cannot be deleted'
                                    : 'Delete invoice'
                                }
                                title={
                                  isInvoicePaid(inv)
                                    ? 'Paid invoices cannot be deleted'
                                    : 'Delete Invoice'
                                }
                                onClick={() => handleDeleteInvoice(inv)}
                                className={`p-1.5 ${
                                  isInvoicePaid(inv)
                                    ? 'text-slate-300 cursor-not-allowed opacity-50'
                                    : 'text-slate-400 hover:text-rose-600 cursor-pointer'
                                }`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={10} className="p-8 text-center text-slate-400">
                        No invoices found. Click <strong>+ New Invoice</strong> to create `INV-0000001`.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          )}
        </div>
      )}

      {/* =========================================================
          TAB 1B: DEDICATED TAX INVOICES (GAZETTE 2481/22)
      ========================================================= */}
      {activeTab === 'taxInvoices' && (
        <div className="space-y-5">
          {/* LKR TAX INVOICES KPI BANNER */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-violet-200 p-4 shadow-xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-violet-700">
                Gazette Tax Invoices
              </p>
              <p className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
                {taxInvoicesSummaryLkr.count}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Format: <span className="font-mono font-bold">YYMMM_{supplierTaxProfile.branchCode}_XXXXX</span>
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                Total Value of Supply (LKR)
              </p>
              <p className="text-xl font-black text-slate-900 mt-1 tabular-nums">
                {formatMoney(taxInvoicesSummaryLkr.supplyLkr, 'LKR')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Excl. VAT (All Active Tax Inv.)</p>
            </div>
            <div className="bg-white rounded-2xl border border-violet-200 bg-violet-50/30 p-4 shadow-xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-violet-700">
                Total Output VAT (18% LKR)
              </p>
              <p className="text-xl font-black text-violet-900 mt-1 tabular-nums">
                {formatMoney(taxInvoicesSummaryLkr.vatLkr, 'LKR')}
              </p>
              <p className="text-[11px] text-violet-700 mt-0.5">
                Supplier TIN: <span className="font-mono font-bold">{supplierTaxProfile.supplierTin}</span>
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-emerald-200 p-4 shadow-xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                Total Consideration Incl. VAT
              </p>
              <p className="text-xl font-black text-emerald-800 mt-1 tabular-nums">
                {formatMoney(taxInvoicesSummaryLkr.inclVatLkr, 'LKR')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Gazette 2481/22 Statutory LKR</p>
            </div>
          </div>

          {/* TAX FILTER & ACTION BAR */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={invoiceSearch}
                  onChange={(e) => setInvoiceSearch(e.target.value)}
                  placeholder="Search Tax Inv#, TIN, Customer..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium outline-none focus:bg-white focus:border-violet-600"
                />
              </div>
              {(['ALL', 'DRAFT', 'SENT', 'PARTIAL', 'PAID', 'OVERDUE'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setInvoiceStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                    invoiceStatusFilter === st
                      ? 'bg-violet-800 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTaxSpecimenPreview((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  showTaxSpecimenPreview
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                {showTaxSpecimenPreview ? 'Hide Gazette Layout Preview' : 'Gazette Format Preview'}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('taxSummary')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" /> Monthly VAT Summary
              </button>
              <button
                type="button"
                onClick={() => openNewInvoice(undefined, true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-black shadow-xs transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> + New Tax Invoice
              </button>
            </div>
          </div>

          {/* LIVE GAZETTE SPECIMEN FORMAT COMPARISON PREVIEW */}
          {showTaxSpecimenPreview && (
            <div className="rounded-2xl border-2 border-slate-900 bg-slate-100 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-900">
                    Gazette Extraordinary No. 2481/22 (Annexure I — EOG 03-0219) Layout Preview
                  </h4>
                  <p className="text-[11px] text-slate-600">
                    {taxInvoicesOnly.length > 0
                      ? `Showing live preview for ${sampleSpecimenInvoice.invoiceNumber}`
                      : 'Sample live preview with DINUSHA EMBROIDERY INTERNATIONAL (PVT) LTD particulars'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewDoc({ kind: 'INVOICE', data: sampleSpecimenInvoice })}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800 cursor-pointer"
                >
                  Open Full Print / PDF Preview
                </button>
              </div>
              <div className="max-w-[794px] mx-auto shadow-lg border border-slate-300 bg-white">
                <GazetteTaxInvoicePreview inv={sampleSpecimenInvoice} />
              </div>
            </div>
          )}

          {/* TAX INVOICES SPLIT-VIEW OR TABLE */}
          {previewDoc?.kind === 'INVOICE' &&
          (previewDoc.data.isTaxInvoice || isGazetteTaxInvoiceNo(previewDoc.data.invoiceNumber)) ? (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              <div className="xl:col-span-4 bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
                <div className="px-4 py-3 bg-violet-50 border-b border-violet-200 flex items-center justify-between">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-violet-900">
                    Tax Invoices ({filteredTaxInvoices.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="text-[11px] font-bold text-violet-800 hover:underline cursor-pointer"
                  >
                    Full Table View
                  </button>
                </div>
                <div className="divide-y divide-slate-100 max-h-[calc(100vh-14.5rem)] overflow-y-auto scrollbar-thin">
                  {filteredTaxInvoices.length > 0 ? (
                    filteredTaxInvoices.map((inv) => {
                      const isSelected = previewDoc.data.id === inv.id;
                      const calc = computeTaxInvoiceBreakdownLkr(inv);
                      return (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => setPreviewDoc({ kind: 'INVOICE', data: inv })}
                          className={`w-full text-left p-3.5 transition cursor-pointer ${
                            isSelected
                              ? 'bg-violet-50 border-l-4 border-l-violet-700'
                              : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-extrabold text-xs text-slate-900 truncate">
                                {inv.companyName || inv.customerName}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[11px]">
                                <span className="font-mono font-bold text-violet-800">
                                  {inv.invoiceNumber}
                                </span>
                                <span className="text-slate-300">•</span>
                                <span className="text-slate-500">{inv.invoiceDate}</span>
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                                Purchaser TIN: {inv.customerTaxNo || 'Missing'}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-black text-xs text-slate-900 tabular-nums">
                                {formatMoney(calc.totalInclVatLkr, 'LKR')}
                              </div>
                              <div className="text-[10px] font-bold text-violet-700 tabular-nums">
                                VAT: {formatMoney(calc.vatAmountLkr, 'LKR')}
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No matching Tax Invoices.
                    </div>
                  )}
                </div>
              </div>

              <div className="xl:col-span-8">
                <DocumentPreviewModal
                  inline
                  doc={previewDoc}
                  isPaidLocked={isInvoicePaid(previewDoc.data)}
                  isEditApproved={hasApprovedInvoiceEdit(previewDoc.data)}
                  isSuperAdmin={userRole === 'SUPER_ADMIN'}
                  onClose={() => setPreviewDoc(null)}
                  onEdit={() => openEditInvoice(previewDoc.data)}
                  onRecordPayment={handleRecordInvoicePayment}
                  onVoidPayment={handleVoidInvoicePayment}
                  onMarkAsSent={handleMarkInvoiceAsSent}
                />
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
              <div tabIndex={0} role="region" aria-label="Tax Invoices Table" className="overflow-x-auto">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="bg-violet-50/70 text-violet-950 uppercase text-[10px] font-extrabold border-b border-violet-200">
                    <tr>
                      <th className="p-3.5">Date</th>
                      <th className="p-3.5">Tax Invoice No.</th>
                      <th className="p-3.5">Purchaser (Customer)</th>
                      <th className="p-3.5">Purchaser TIN</th>
                      <th className="p-3.5">Status</th>
                      <th className="p-3.5 text-right">Supply (LKR)</th>
                      <th className="p-3.5 text-right">VAT 18% (LKR)</th>
                      <th className="p-3.5 text-right">Total Incl. VAT (LKR)</th>
                      <th className="p-3.5 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTaxInvoices.length > 0 ? (
                      filteredTaxInvoices.map((inv) => {
                        const calc = computeTaxInvoiceBreakdownLkr(inv);
                        return (
                          <tr
                            key={inv.id}
                            onClick={() => setPreviewDoc({ kind: 'INVOICE', data: inv })}
                            className="hover:bg-violet-50/40 transition-colors cursor-pointer"
                          >
                            <td className="p-3.5 text-slate-600 font-medium">{inv.invoiceDate}</td>
                            <td className="p-3.5 font-mono font-extrabold text-violet-800 hover:underline">
                              {inv.invoiceNumber}
                            </td>
                            <td className="p-3.5 font-bold text-slate-900">
                              <div>{inv.companyName || inv.customerName}</div>
                              {calc.isForeign && (
                                <span className="text-[10px] font-semibold text-blue-700">
                                  {calc.currency} {calc.totalForeign.toLocaleString(undefined, { minimumFractionDigits: 2 })} @ {calc.fx.toFixed(2)}
                                </span>
                              )}
                            </td>
                            <td className="p-3.5 font-mono font-bold text-slate-700">
                              {inv.customerTaxNo || '—'}
                            </td>
                            <td className="p-3.5">
                              <span
                                className={`px-2 py-0.5 rounded-full font-extrabold text-[10px] ${
                                  isInvoicePaid(inv)
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : inv.amountPaid > 0
                                    ? 'bg-blue-100 text-blue-800'
                                    : inv.status === 'SENT'
                                    ? 'bg-sky-100 text-sky-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {isInvoicePaid(inv) ? 'PAID' : inv.status}
                              </span>
                            </td>
                            <td className="p-3.5 text-right font-semibold text-slate-700 tabular-nums">
                              {formatMoney(calc.totalValueSupplyLkr, 'LKR')}
                            </td>
                            <td className="p-3.5 text-right font-bold text-violet-800 tabular-nums">
                              {formatMoney(calc.vatAmountLkr, 'LKR')}
                            </td>
                            <td className="p-3.5 text-right font-black text-slate-900 tabular-nums">
                              {formatMoney(calc.totalInclVatLkr, 'LKR')}
                            </td>
                            <td
                              className="p-3.5 text-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPreviewDoc({ kind: 'INVOICE', data: inv })}
                                  className="px-2.5 py-1 rounded-lg bg-violet-100 hover:bg-violet-200 text-violet-900 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" /> Gazette Sheet
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditInvoice(inv)}
                                  className={`px-2 py-1 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                                    isInvoicePaid(inv) && !hasApprovedInvoiceEdit(inv)
                                      ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                                      : 'bg-slate-100 hover:bg-indigo-100 text-slate-700'
                                  }`}
                                >
                                  {isInvoicePaid(inv) && !hasApprovedInvoiceEdit(inv) ? (
                                    <>
                                      <Lock className="w-3 h-3" /> Request Edit
                                    </>
                                  ) : (
                                    <>
                                      <Pencil className="w-3 h-3" /> Edit
                                    </>
                                  )}
                                </button>
                                {inv.status === 'DRAFT' && !isInvoicePaid(inv) && (
                                  <button
                                    type="button"
                                    title="Mark Tax Invoice as Sent"
                                    onClick={() => handleMarkInvoiceAsSent(inv)}
                                    className="px-2 py-1 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Send className="w-3 h-3" /> Mark Sent
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isInvoicePaid(inv)}
                                  aria-label={
                                    isInvoicePaid(inv)
                                      ? 'Paid tax invoices cannot be deleted'
                                      : 'Delete tax invoice'
                                  }
                                  title={
                                    isInvoicePaid(inv)
                                      ? 'Paid invoices cannot be deleted'
                                      : 'Delete Tax Invoice'
                                  }
                                  onClick={() => handleDeleteInvoice(inv)}
                                  className={`p-1.5 ${
                                    isInvoicePaid(inv)
                                      ? 'text-slate-300 cursor-not-allowed opacity-50'
                                      : 'text-slate-400 hover:text-rose-600 cursor-pointer'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={9} className="p-8 text-center text-slate-500">
                          No Gazette Tax Invoices found yet. Click{' '}
                          <button
                            type="button"
                            onClick={() => openNewInvoice(undefined, true)}
                            className="font-black text-violet-700 hover:underline cursor-pointer"
                          >
                            + New Tax Invoice
                          </button>{' '}
                          to issue{' '}
                          <span className="font-mono font-bold">
                            {getNextTaxInvoiceNumber(todayIso)}
                          </span>
                          , or click <strong>Gazette Format Preview</strong> above to inspect the official sheet layout.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =========================================================
          TAB 2: ALL QUOTES
      ========================================================= */}
      {activeTab === 'quotes' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quoteSearch}
                onChange={(e) => setQuoteSearch(e.target.value)}
                placeholder="Search Quote#, Customer, Reference..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium outline-none focus:bg-white focus:border-blue-600"
              />
            </div>
            <button
              type="button"
              onClick={() => openNewQuote()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#132ea0] hover:bg-[#002d62] text-white text-xs font-bold transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Quote
            </button>
          </div>

          {previewDoc?.kind === 'QUOTE' ? (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Left Sidebar: Compact Scrollable Quotes List */}
              <div className="xl:col-span-4 bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                    All Quotes ({filteredQuotes.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="text-[11px] font-bold text-[#1c39bb] hover:underline cursor-pointer"
                  >
                    Full Table View
                  </button>
                </div>
                <div className="divide-y divide-slate-100 max-h-[calc(100vh-14.5rem)] overflow-y-auto scrollbar-thin">
                  {filteredQuotes.length > 0 ? (
                    filteredQuotes.map((qt) => {
                      const isSelected = previewDoc.data.id === qt.id;
                      const qtCur = qt.currency || qt.lineItems[0]?.currency || 'LKR';
                      return (
                        <button
                          key={qt.id}
                          type="button"
                          onClick={() => setPreviewDoc({ kind: 'QUOTE', data: qt })}
                          className={`w-full text-left p-3.5 transition cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50/90 border-l-4 border-l-[#1c39bb]'
                              : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-extrabold text-xs text-slate-900 truncate">
                                {qt.customerName}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[11px]">
                                <span className="font-bold text-[#1c39bb]">{qt.quoteNumber}</span>
                                <span className="text-slate-300">•</span>
                                <span className="text-slate-500">{qt.quoteDate}</span>
                              </div>
                              {(qt.referenceNumber || qt.lineItems[0]?.styleCode) && (
                                <div className="text-[10px] font-semibold text-slate-500 mt-0.5 truncate">
                                  Ref: {qt.referenceNumber || qt.lineItems[0]?.styleCode}
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-black text-xs text-slate-900 tabular-nums">
                                {formatMoney(qt.totalAmount, qtCur)}
                              </div>
                              <span className="mt-1 inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-extrabold text-[9px] uppercase">
                                {qt.status}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No matching quotes.
                    </div>
                  )}
                </div>
              </div>

              {/* Right Side: Inline Live Quote Preview & Direct PDF Download */}
              <div className="xl:col-span-8">
                <DocumentPreviewModal
                  inline
                  doc={previewDoc}
                  onClose={() => setPreviewDoc(null)}
                  onEdit={() => openEditQuote(previewDoc.data)}
                  onConvertToInvoice={(qt) => {
                    setPreviewDoc(null);
                    openNewInvoice(qt);
                  }}
                />
              </div>
            </div>
          ) : (
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
            <div tabIndex={0} role="region" aria-label="All Quotes Table" className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                  <tr>
                    <th className="p-3.5">Date</th>
                    <th className="p-3.5">Quote Number</th>
                    <th className="p-3.5">Reference Number</th>
                    <th className="p-3.5">Customer Name</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 text-right">Amount</th>
                    <th className="p-3.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredQuotes.length > 0 ? (
                    filteredQuotes.map((qt) => (
                      <tr
                        key={qt.id}
                        onClick={() => setPreviewDoc({ kind: 'QUOTE', data: qt })}
                        className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                      >
                        <td className="p-3.5 text-slate-600 font-medium">{qt.quoteDate}</td>
                        <td className="p-3.5 font-extrabold text-[#1c39bb] hover:underline">
                          {qt.quoteNumber}
                        </td>
                        <td className="p-3.5 text-slate-600">
                          {qt.referenceNumber || qt.lineItems[0]?.styleCode || '—'}
                        </td>
                        <td className="p-3.5 font-bold text-slate-900">{qt.customerName}</td>
                        <td className="p-3.5">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                              qt.status === 'INVOICED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : qt.status === 'SENT'
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {qt.status}
                          </span>
                        </td>
                        <td className="p-3.5 text-right font-black text-slate-900 tabular-nums">
                          {formatMoney(
                            qt.totalAmount,
                            qt.currency || qt.lineItems[0]?.currency || 'LKR'
                          )}
                        </td>
                        <td
                          className="p-3.5 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc({ kind: 'QUOTE', data: qt })}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" /> View / PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => openNewInvoice(qt)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              Convert to Invoice <ArrowRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Delete quote"
                              onClick={() => handleDeleteQuote(qt)}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-400">
                        No quotes created yet. Click <strong>New Quote</strong> to prepare `QT-0000001`.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          )}
        </div>
      )}

      {/* =========================================================
          TAB 3: ALL CUSTOMERS
      ========================================================= */}
      {activeTab === 'customers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div
            className={`bg-white p-5 rounded-2xl shadow-xs h-fit space-y-4 border ${
              editingCustomerTarget
                ? 'border-indigo-400 ring-2 ring-indigo-100'
                : 'border-slate-200/90'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-xs uppercase text-slate-600 flex items-center gap-2">
                <Users className="w-4 h-4 text-[#1c39bb]" />{' '}
                {editingCustomerTarget ? 'Edit Customer' : 'Register Customer'}
              </h3>
              {editingCustomerTarget ? (
                <button
                  type="button"
                  onClick={resetCustomerForm}
                  className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                >
                  Cancel Edit
                </button>
              ) : (
                onOpenCustomerRegistration && (
                  <button
                    type="button"
                    onClick={onOpenCustomerRegistration}
                    className="text-[11px] font-bold text-[#1c39bb] hover:underline cursor-pointer"
                  >
                    Open Partner Companies →
                  </button>
                )
              )}
            </div>
            <form onSubmit={handleAddCustomer} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Customer / Contact Name *
                </label>
                <input
                  type="text"
                  required
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  placeholder="e.g. Healthy way / Lyceum Wattala"
                  className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold outline-none focus:bg-white focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Company Name</label>
                <input
                  type="text"
                  value={newCustCompany}
                  onChange={(e) => setNewCustCompany(e.target.value)}
                  placeholder="e.g. Quick Tea (Pvt) Limited"
                  className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold outline-none focus:bg-white focus:border-blue-600"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={newCustEmail}
                    onChange={(e) => setNewCustEmail(e.target.value)}
                    className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Work Phone</label>
                  <input
                    type="text"
                    value={newCustPhone}
                    onChange={(e) => setNewCustPhone(e.target.value)}
                    className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Billing Address
                </label>
                <textarea
                  rows={2}
                  value={newCustAddress}
                  onChange={(e) => setNewCustAddress(e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs outline-none focus:bg-white focus:border-blue-600"
                />
              </div>

              {/* Conditional Gazette 2481/22 Tax Customer Section */}
              <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3 space-y-2.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newCustIsTax}
                    onChange={(e) => setNewCustIsTax(e.target.checked)}
                    className="rounded text-violet-600"
                  />
                  <span className="text-[11px] font-black text-violet-900">
                    Tax Invoice Customer (VAT / IRD Registered)
                  </span>
                </label>

                {newCustIsTax ? (
                  <div className="space-y-2 pt-1 border-t border-violet-200/70">
                    <div>
                      <label className="block text-[10px] font-extrabold text-violet-800 uppercase mb-0.5">
                        Purchaser 9-Digit TIN *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={9}
                        value={newCustTaxTin}
                        onChange={(e) => setNewCustTaxTin(normalizeTin9(e.target.value))}
                        placeholder="9 digits e.g. 114000000"
                        className="w-full p-2 rounded-lg border border-violet-300 bg-white text-xs font-mono font-bold outline-none focus:border-violet-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-violet-800 uppercase mb-0.5">
                        Registered Tax Legal Name
                      </label>
                      <input
                        type="text"
                        value={newCustTaxLegalName}
                        onChange={(e) => setNewCustTaxLegalName(e.target.value)}
                        placeholder={newCustCompany || newCustName || 'Legal Name on VAT Cert'}
                        className="w-full p-2 rounded-lg border border-violet-300 bg-white text-xs font-semibold outline-none focus:border-violet-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-violet-800 uppercase mb-0.5">
                        Registered Tax Address
                      </label>
                      <input
                        type="text"
                        value={newCustTaxAddress}
                        onChange={(e) => setNewCustTaxAddress(e.target.value)}
                        placeholder={newCustAddress || 'Tax invoice billing address'}
                        className="w-full p-2 rounded-lg border border-violet-300 bg-white text-xs outline-none focus:border-violet-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-violet-800 uppercase mb-0.5">
                        Tax Contact Telephone
                      </label>
                      <input
                        type="text"
                        value={newCustTaxPhone}
                        onChange={(e) => setNewCustTaxPhone(e.target.value)}
                        placeholder={newCustPhone || '011xxxxxxx'}
                        className="w-full p-2 rounded-lg border border-violet-300 bg-white text-xs outline-none focus:border-violet-600"
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-500">
                    Leave unchecked for Normal (Non-Tax) Commercial Invoice customers.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={savingCustomerForm}
                  className="flex-1 py-2.5 rounded-xl bg-[#132ea0] hover:bg-[#002d62] text-white text-xs font-bold transition cursor-pointer disabled:opacity-60"
                >
                  {savingCustomerForm
                    ? 'Saving...'
                    : editingCustomerTarget
                    ? 'Update Customer'
                    : 'Save Customer'}
                </button>
                {editingCustomerTarget && (
                  <button
                    type="button"
                    onClick={resetCustomerForm}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs lg:col-span-2">
            <h3 className="font-extrabold text-xs uppercase text-slate-600 mb-4">
              All Customers (Synced with Production Partner Companies)
            </h3>
            <div tabIndex={0} role="region" aria-label="All Customers" className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                  <tr>
                    <th className="p-3">Name</th>
                    <th className="p-3">Company Name</th>
                    <th className="p-3">Tax Profile (TIN)</th>
                    <th className="p-3">Email</th>
                    <th className="p-3">Work Phone</th>
                    <th className="p-3 text-right">Receivables</th>
                    <th className="p-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allCustomers.length > 0 ? (
                    allCustomers.map((c) => {
                      const key = (c.companyName || c.customerName).trim().toLowerCase();
                      const recByCur = customerReceivables.get(key) || {};
                      const entries = Object.entries(recByCur).filter(([, amt]) => amt > 0);
                      return (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="p-3 font-bold text-[#1c39bb]">{c.customerName}</td>
                          <td className="p-3 text-slate-700 font-semibold">{c.companyName}</td>
                          <td className="p-3">
                            <div className="flex items-center gap-2">
                              {c.isTaxCustomer ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-violet-100 text-violet-900 font-mono text-[10px] font-extrabold">
                                  TAX • TIN: {c.taxTin || 'Missing'}
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[10px] font-bold">
                                  Normal (Non-Tax)
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => openCustomerTaxSetupModal(c)}
                                className="px-2 py-0.5 rounded-md border border-violet-200 bg-white hover:bg-violet-50 text-violet-700 text-[10px] font-bold transition cursor-pointer"
                              >
                                {c.isTaxCustomer ? 'Edit Tax' : 'Mark Tax'}
                              </button>
                            </div>
                          </td>
                          <td className="p-3 text-slate-500">{c.email || '—'}</td>
                          <td className="p-3 text-slate-500">{c.phone || '—'}</td>
                          <td className="p-3 text-right font-black text-slate-900 tabular-nums">
                            {entries.length > 0 ? (
                              <div className="space-y-0.5">
                                {entries.map(([cur, amt]) => (
                                  <div key={cur}>{formatMoney(amt, cur)}</div>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400 font-semibold">—</span>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => startEditCustomer(c)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold transition cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadCustomerStatementPdf(c)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-800 text-[11px] font-bold transition cursor-pointer"
                              >
                                <Download className="w-3 h-3" /> Statement PDF
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-400">
                        No customers yet. Add a customer on the left or in Production Management.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4: ALL ITEMS & PRODUCTION STYLES
      ========================================================= */}
      {activeTab === 'items' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs h-fit">
            <h3 className="font-extrabold text-xs uppercase text-slate-600 mb-4 flex items-center gap-2">
              <Package className="w-4 h-4 text-[#1c39bb]" /> Add Billing Item / Service
            </h3>
            <form onSubmit={handleAddItem} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Item Name *</label>
                <input
                  type="text"
                  required
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="e.g. Cap with Front Embroidery / BABY PIQUE"
                  className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold outline-none focus:bg-white focus:border-blue-600"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    SKU / Style Code
                  </label>
                  <input
                    type="text"
                    value={newItemSku}
                    onChange={(e) => setNewItemSku(e.target.value)}
                    placeholder="e.g. CAP-01"
                    className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Usage Unit</label>
                  <input
                    type="text"
                    value={newItemUnit}
                    onChange={(e) => setNewItemUnit(e.target.value)}
                    placeholder="pcs / pass / lot"
                    className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Selling Rate (LKR) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={newItemRate}
                  onChange={(e) => setNewItemRate(e.target.value)}
                  placeholder="e.g. 550.00"
                  className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold outline-none focus:bg-white focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  value={newItemDesc}
                  onChange={(e) => setNewItemDesc(e.target.value)}
                  placeholder="e.g. 2 pass / 220 GSM material"
                  className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs outline-none focus:bg-white focus:border-blue-600"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#132ea0] hover:bg-[#002d62] text-white text-xs font-bold transition cursor-pointer"
              >
                Save Item to Catalog
              </button>
            </form>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs lg:col-span-2">
            <h3 className="font-extrabold text-xs uppercase text-slate-600 mb-4">
              All Items &amp; Live Production Styles
            </h3>
            <div tabIndex={0} role="region" aria-label="All Items" className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                  <tr>
                    <th className="p-3">Name</th>
                    <th className="p-3">SKU / Style</th>
                    <th className="p-3">Description / Production Telemetry</th>
                    <th className="p-3 text-right">Rate</th>
                    <th className="p-3 text-center">Usage Unit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allCatalogItems.length > 0 ? (
                    allCatalogItems.map((it) => (
                      <tr key={it.id} className="hover:bg-slate-50">
                        <td className="p-3 font-bold text-slate-900">{it.name}</td>
                        <td className="p-3">
                          {it.sku ? (
                            <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 font-bold text-[10px]">
                              {it.sku}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="p-3 text-slate-500 text-[11px]">{it.description || '—'}</td>
                        <td className="p-3 text-right font-black text-slate-900 tabular-nums">
                          {formatMoney(it.rate, it.currency || 'LKR')}
                        </td>
                        <td className="p-3 text-center text-slate-600">{it.unit}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        No items yet. Add items on the left or add styles in Production Management.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 5: WEBSITE QUOTATION INQUIRIES
      ========================================================= */}
      {activeTab === 'webInquiries' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={webSearch}
                  onChange={(e) => setWebSearch(e.target.value)}
                  placeholder="Search website quote requests..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs outline-none focus:bg-white"
                />
              </div>
              <select
                value={webStatusFilter}
                onChange={(e) => setWebStatusFilter(e.target.value as 'ALL' | QuotationStatus)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                <option value="ALL">All Statuses</option>
                <option value="New">New</option>
                <option value="Reviewed">Reviewed</option>
                <option value="Quoted">Quoted</option>
                <option value="Converted">Converted</option>
              </select>
            </div>
            <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
              {filteredWeb.length > 0 ? (
                filteredWeb.map((q) => (
                  <div
                    key={q.id}
                    onClick={() => {
                      setSelectedWebId(q.id);
                      setEditWebStatus(q.status);
                      setEditWebNotes(q.adminNotes || '');
                    }}
                    className={`p-4 cursor-pointer hover:bg-slate-50 flex items-start justify-between gap-3 ${
                      selectedWebId === q.id ? 'bg-indigo-50/60' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-xs text-slate-900">
                          {q.customerName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${WEB_STATUS_BADGE[q.status]}`}
                        >
                          {q.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1">
                        {q.serviceType} {q.estimatedQty ? `• Est. ${q.estimatedQty} pcs` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openNewQuote(q);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-[#132ea0] hover:bg-[#002d62] text-white text-[10px] font-bold cursor-pointer shrink-0"
                    >
                      + Create Official Quote
                    </button>
                  </div>
                ))
              ) : (
                <div className="p-8 text-center text-xs text-slate-400">
                  No website quotation requests found.
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5">
            {selectedWeb ? (
              <form onSubmit={handleSaveWebInquiry} className="space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="font-extrabold text-sm text-slate-900">
                      {selectedWeb.customerName}
                    </h4>
                    <p className="text-xs text-slate-500">{selectedWeb.companyName}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openNewQuote(selectedWeb)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Prepare QT Quote →
                  </button>
                </div>
                <div className="bg-slate-50 rounded-xl p-3 text-xs space-y-1">
                  <p>
                    <strong>Email:</strong> {selectedWeb.email}
                  </p>
                  <p>
                    <strong>Phone:</strong> {selectedWeb.phone}
                  </p>
                  <p>
                    <strong>Service:</strong> {selectedWeb.serviceType}
                  </p>
                  <p>
                    <strong>Requirements:</strong> {selectedWeb.requirements || '—'}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Status</label>
                  <select
                    value={editWebStatus}
                    onChange={(e) => setEditWebStatus(e.target.value as QuotationStatus)}
                    className="w-full p-2 rounded-xl border border-slate-300 text-xs font-bold"
                  >
                    <option value="New">New</option>
                    <option value="Reviewed">Reviewed</option>
                    <option value="Quoted">Quoted</option>
                    <option value="Converted">Converted</option>
                    <option value="Archived">Archived</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Admin Notes</label>
                  <textarea
                    rows={3}
                    value={editWebNotes}
                    onChange={(e) => setEditWebNotes(e.target.value)}
                    className="w-full p-2 rounded-xl border border-slate-300 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingWeb}
                  className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                >
                  {savingWeb ? 'Saving...' : 'Save Inquiry Status'}
                </button>
              </form>
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">
                Select a website inquiry to view details.
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 6: MONTHLY TAX SUMMARY & GAZETTE COMPLIANCE (VAT)
      ========================================================= */}
      {activeTab === 'taxSummary' && (
        <MonthlyVatSummaryTab
          invoices={invoices}
          supplierProfile={supplierTaxProfile}
          onSupplierProfileSaved={(next) => {
            setSupplierTaxProfile(next);
            if (isTaxInvoice && !supplierTaxNo) {
              setSupplierTaxNo(next.supplierTin);
            }
          }}
          inputVatRecords={inputVatRecords}
          onInputVatAdded={(rec) =>
            setInputVatRecords((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)])
          }
          onInputVatDeleted={(id) =>
            setInputVatRecords((prev) => prev.filter((r) => r.id !== id))
          }
          onPreviewInvoice={(inv) => setPreviewDoc({ kind: 'INVOICE', data: inv })}
          notify={notify}
        />
      )}

      {/* =========================================================
          CUSTOMER TAX PROFILE SETUP MODAL (GAZETTE 2481/22)
      ========================================================= */}
      {editingCustTaxTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCustomerTaxSetupModal}
            className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black tracking-tight">Customer Tax Profile Setup</h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {editingCustTaxTarget.companyName || editingCustTaxTarget.customerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCustTaxTarget(null)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-600 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-violet-200 bg-violet-50/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={custModalIsTax}
                  onChange={(e) => setCustModalIsTax(e.target.checked)}
                  className="rounded text-violet-600"
                />
                <span className="text-xs font-black text-violet-950">
                  Tax Invoice Customer (VAT / IRD Gazette 2481/22)
                </span>
              </label>

              {custModalIsTax ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-extrabold text-violet-800 uppercase mb-1">
                      Purchaser 9-Digit TIN *
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={9}
                      required={custModalIsTax}
                      value={custModalTin}
                      onChange={(e) => setCustModalTin(normalizeTin9(e.target.value))}
                      placeholder="9-digit IRD TIN e.g. 114000000"
                      className="w-full p-2.5 rounded-xl border border-violet-300 bg-white text-xs font-mono font-bold outline-none focus:border-violet-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      VAT Registered Legal Name
                    </label>
                    <input
                      type="text"
                      value={custModalLegalName}
                      onChange={(e) => setCustModalLegalName(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-300 text-xs font-semibold outline-none focus:border-violet-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Registered Tax Address
                    </label>
                    <textarea
                      rows={2}
                      value={custModalAddress}
                      onChange={(e) => setCustModalAddress(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-300 text-xs outline-none focus:border-violet-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Tax Contact Telephone
                    </label>
                    <input
                      type="text"
                      value={custModalPhone}
                      onChange={(e) => setCustModalPhone(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-300 text-xs outline-none focus:border-violet-600"
                    />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  This customer will default to <strong>Normal Commercial Invoices</strong> (`INV-...`) with 0% VAT unless Tax Invoice mode is manually enabled on a specific invoice.
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCustTaxTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCustTax}
                  className="px-5 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-black transition cursor-pointer disabled:opacity-60"
                >
                  {savingCustTax ? 'Saving...' : 'Save Tax Profile'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* =========================================================
          ZOHO-STYLE NEW / EDIT INVOICE & QUOTE MODAL
      ========================================================= */}
      <dialog
        ref={editorDialogRef}
        aria-labelledby="billing-editor-title"
        onClose={() => setEditorKind(null)}
        className="m-auto w-full max-w-5xl rounded-3xl bg-white p-0 shadow-2xl border border-slate-300 backdrop:bg-slate-950/60 backdrop:backdrop-blur-xs"
      >
        {editorKind && (
          <div className="relative flex flex-col max-h-[92vh]">
            {/* MODAL HEADER */}
            <div className="bg-slate-900 text-white px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                <h3 id="billing-editor-title" className="text-base font-black tracking-tight">
                  {editingId
                    ? `Edit ${editorKind === 'INVOICE' ? 'Invoice' : 'Quote'} (${docNumber})`
                    : `New ${editorKind === 'INVOICE' ? 'Invoice' : 'Quote'}`}
                </h3>
              </div>

              <div className="flex items-center gap-3">
                {/* TAX INVOICE TOGGLE */}
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-emerald-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isTaxInvoice}
                    onChange={(e) => handleToggleTaxInvoiceMode(e.target.checked)}
                    className="rounded text-emerald-500"
                  />
                  Tax Invoice (VAT / TIN)
                </label>

                <button
                  type="button"
                  aria-label="Close editor"
                  onClick={() => setEditorKind(null)}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-600 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* MODAL BODY */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {editorError && (
                <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3.5 flex items-center gap-2.5 text-xs font-bold text-rose-800">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{editorError}</span>
                </div>
              )}

              {/* CUSTOMER DROPDOWN & DOCUMENT NUMBER FIELDS */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div className="md:col-span-1">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-extrabold text-rose-600 uppercase">
                      Customer Name *
                    </label>
                    <button
                      type="button"
                      onClick={forwardToCustomerRegistration}
                      className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[#1c39bb] hover:underline cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" /> + New Customer
                    </button>
                  </div>
                  <select
                    value={customerName}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__REGISTER_NEW_CUSTOMER__') {
                        forwardToCustomerRegistration();
                        return;
                      }
                      setEditorError(null);
                      setCustomerName(val);
                      const found = allCustomers.find(
                        (c) =>
                          c.customerName === val ||
                          c.companyName === val
                      );
                      if (found) {
                        setCustomerId(found.id);
                        const custIsTax = Boolean(found.isTaxCustomer);
                        setCompanyName(
                          (custIsTax && found.taxLegalName) || found.companyName
                        );
                        setBillingAddress(
                          (custIsTax && found.taxAddress) || found.billingAddress || ''
                        );
                        setCustomerPhone((custIsTax && found.taxPhone) || found.phone || '');
                        setCustomerEmail(found.email || '');

                        if (editorKind === 'INVOICE') {
                          setIsTaxInvoice(custIsTax);
                          setCustomerTaxNo(custIsTax ? normalizeTin9(found.taxTin) : '');
                          setSupplierTaxNo(
                            custIsTax ? normalizeTin9(supplierTaxProfile.supplierTin) : ''
                          );
                          if (!editingId) {
                            setDocNumber(
                              custIsTax
                                ? getNextTaxInvoiceNumber(docDate || todayIso)
                                : getNextInvoiceNumber()
                            );
                          }
                          const vatPct = custIsTax
                            ? supplierTaxProfile.defaultVatRate || 18
                            : 0;
                          setLineItems((prev) =>
                            prev.map((row) => {
                              const base = (Number(row.qty) || 0) * (Number(row.rate) || 0);
                              return {
                                ...row,
                                taxPercent: vatPct,
                                amount: round2(base + (base * vatPct) / 100),
                              };
                            })
                          );
                        }
                      } else {
                        setCustomerId('');
                        setCompanyName(val);
                      }
                      // Reset selected Style Number when switching to a different company
                      const nextTarget = (found?.companyName || val || '').trim().toLowerCase();
                      const nextCompId = found?.id.startsWith('erp-comp-')
                        ? found.id.slice('erp-comp-'.length)
                        : '';
                      const stillValid = (productionBundle?.styles || []).some(
                        (st) =>
                          (st.code === refOrOrderNumber || st.name === refOrOrderNumber) &&
                          ((nextCompId && st.clientId === nextCompId) ||
                            st.company.trim().toLowerCase() === nextTarget)
                      );
                      if (!stillValid) {
                        setRefOrOrderNumber('');
                      }
                    }}
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900 outline-none focus:border-blue-600 cursor-pointer"
                  >
                    <option value="">— Select Customer —</option>
                    {allCustomers.map((c) => {
                      const label = c.companyName || c.customerName;
                      return (
                        <option key={c.id} value={label}>
                          {label}
                          {c.isTaxCustomer ? ` [TAX • TIN: ${c.taxTin || 'Required'}]` : ''}
                        </option>
                      );
                    })}
                    <option value="__REGISTER_NEW_CUSTOMER__">
                      + Register New Customer (Go to Customer Registration)...
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-rose-600 uppercase mb-1">
                    {editorKind === 'INVOICE' ? 'Invoice# *' : 'Quote# *'}
                  </label>
                  <input
                    type="text"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-black text-[#002d62] outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-slate-700 uppercase">
                      {editorKind === 'INVOICE' ? 'Order / Style Number' : 'Reference / Style #'}{' '}
                      <span className="font-semibold normal-case text-slate-400">(Optional)</span>
                    </label>
                    {selectedCustomerStyles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCustomOrderRefMode((v) => !v)}
                        className="text-[10px] font-bold text-[#1c39bb] hover:underline cursor-pointer"
                      >
                        {customOrderRefMode ? 'Pick Style List' : 'Type Custom'}
                      </button>
                    )}
                  </div>
                  {selectedCustomerStyles.length > 0 && !customOrderRefMode ? (
                    <select
                      value={refOrOrderNumber}
                      onChange={(e) => {
                        const chosenCode = e.target.value;
                        if (chosenCode === '__CUSTOM_ORDER_REF__') {
                          setCustomOrderRefMode(true);
                          return;
                        }
                        setRefOrOrderNumber(chosenCode);
                        if (!chosenCode) return;
                        const matchedStyle = selectedCustomerStyles.find(
                          (st) => (st.code || st.name) === chosenCode
                        );
                        if (matchedStyle) {
                          const styleCur = normalizeBillingCurrency(matchedStyle.currency);
                          setDocCurrency(styleCur);
                          const firstRow = lineItems[0];
                          const shouldAutoFillFirstRow =
                            lineItems.length === 1 &&
                            firstRow &&
                            (!firstRow.itemName.trim() ||
                              Number(firstRow.rate) === 0 ||
                              Boolean(firstRow.styleCode));
                          if (shouldAutoFillFirstRow) {
                            handleSelectCatalogOrStyleOnRow(0, matchedStyle.id);
                          }
                        }
                      }}
                      className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900 outline-none focus:border-blue-600 cursor-pointer"
                    >
                      <option value="">
                        — Optional / None ({selectedCustomerStyles.length} Styles) —
                      </option>
                      {refOrOrderNumber &&
                        !selectedCustomerStyles.some(
                          (st) => (st.code || st.name) === refOrOrderNumber
                        ) && <option value={refOrOrderNumber}>{refOrOrderNumber}</option>}
                      {selectedCustomerStyles.map((st) => {
                        const val = st.code || st.name;
                        return (
                          <option key={st.id} value={val}>
                            {st.code ? `${st.code} — ${st.name}` : st.name} (Qty:{' '}
                            {st.qty.toLocaleString()})
                            {st.isCompleted ? ' [Done]' : ''}
                          </option>
                        );
                      })}
                      <option value="__CUSTOM_ORDER_REF__">
                        + Type Custom Order / PO Number...
                      </option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={refOrOrderNumber}
                      onChange={(e) => setRefOrOrderNumber(e.target.value)}
                      placeholder="Optional — type Order / PO / Style Code (or leave blank)"
                      className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold outline-none focus:border-blue-600"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-rose-600 uppercase mb-1">
                    {editorKind === 'INVOICE' ? 'Invoice Date *' : 'Quote Date *'}
                  </label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setDocDate(nextDate);
                      if (!dateOfSupply || dateOfSupply === docDate) {
                        setDateOfSupply(nextDate);
                      }
                      if (
                        !editingId &&
                        editorKind === 'INVOICE' &&
                        isTaxInvoice &&
                        (!docNumber.trim() || isGazetteTaxInvoiceNo(docNumber))
                      ) {
                        setDocNumber(getNextTaxInvoiceNumber(nextDate));
                      }
                    }}
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold outline-none focus:border-blue-600"
                  />
                </div>

                {editorKind === 'INVOICE' && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Terms
                    </label>
                    <select
                      value={paymentTerms}
                      onChange={(e) => setPaymentTerms(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold outline-none focus:border-blue-600"
                    >
                      <option value="Due On Receipt">Due On Receipt</option>
                      <option value="50% Advance Required">50% Advance Required</option>
                      <option value="Net 15">Net 15</option>
                      <option value="Net 30">Net 30</option>
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                    {editorKind === 'INVOICE' ? 'Due Date' : 'Expiry Date'}
                  </label>
                  <input
                    type="date"
                    value={dueOrExpiryDate}
                    onChange={(e) => setDueOrExpiryDate(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold outline-none focus:border-blue-600"
                  />
                </div>

                {isTaxInvoice && (
                  <>
                    <div>
                      <label className="block text-[11px] font-extrabold text-violet-700 uppercase mb-1">
                        Customer 9-Digit TIN *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={9}
                        value={customerTaxNo}
                        onChange={(e) => setCustomerTaxNo(normalizeTin9(e.target.value))}
                        placeholder="9-digit IRD TIN (e.g. 114000000)"
                        className="w-full p-2.5 rounded-xl border border-violet-300 bg-white text-xs font-mono font-bold outline-none focus:border-violet-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-extrabold text-violet-700 uppercase mb-1">
                        Dinusha 9-Digit TIN *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={9}
                        value={supplierTaxNo}
                        onChange={(e) => setSupplierTaxNo(normalizeTin9(e.target.value))}
                        placeholder="243252067"
                        className="w-full p-2.5 rounded-xl border border-violet-300 bg-white text-xs font-mono font-bold outline-none focus:border-violet-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-extrabold text-violet-700 uppercase mb-1">
                        Date of Supply *
                      </label>
                      <input
                        type="date"
                        value={dateOfSupply}
                        onChange={(e) => setDateOfSupply(e.target.value)}
                        className="w-full p-2.5 rounded-xl border border-violet-300 bg-white text-xs font-bold outline-none focus:border-violet-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-extrabold text-violet-700 uppercase mb-1">
                        Place of Supply
                      </label>
                      <input
                        type="text"
                        value={placeOfSupply}
                        onChange={(e) => setPlaceOfSupply(e.target.value)}
                        placeholder={supplierTaxProfile.defaultPlaceOfSupply || 'Weliweriya'}
                        className="w-full p-2.5 rounded-xl border border-violet-300 bg-white text-xs font-semibold outline-none focus:border-violet-600"
                      />
                    </div>
                  </>
                )}

                {(isTaxInvoice || docCurrency !== 'LKR') && docCurrency !== 'LKR' && (
                  <div>
                    <label className="block text-[11px] font-extrabold text-amber-700 uppercase mb-1">
                      Exchange Rate (1 {docCurrency} = LKR) {isTaxInvoice ? '*' : ''}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={exchangeRateLkr}
                      onChange={(e) => setExchangeRateLkr(e.target.value)}
                      placeholder="e.g. 295.00"
                      className="w-full p-2.5 rounded-xl border border-amber-300 bg-amber-50/50 text-xs font-black text-amber-950 outline-none focus:border-amber-600"
                    />
                  </div>
                )}

                <div className={isTaxInvoice ? 'md:col-span-1' : 'md:col-span-2'}>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                    Subject
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder={`Let your customer know what this ${
                      editorKind === 'INVOICE' ? 'Invoice' : 'Quote'
                    } is for`}
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                    Billing Address
                  </label>
                  <input
                    type="text"
                    value={billingAddress}
                    onChange={(e) => setBillingAddress(e.target.value)}
                    placeholder="Customer address..."
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* CLEAN ZOHO-STYLE ITEM TABLE (WITHOUT THE 4 EXTRA COLUMNS) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-extrabold text-xs uppercase text-slate-800 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#1c39bb]" />
                    Item Table
                  </h4>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-bold text-slate-600 uppercase">
                      Currency:
                    </label>
                    <select
                      value={docCurrency}
                      onChange={(e) =>
                        setDocCurrency(normalizeBillingCurrency(e.target.value))
                      }
                      className="px-2.5 py-1 rounded-lg border border-indigo-300 bg-indigo-50 text-xs font-black text-indigo-900 outline-none cursor-pointer"
                    >
                      <option value="LKR">LKR</option>
                      <option value="USD">USD</option>
                      <option value="EUR">EUR</option>
                      <option value="GBP">GBP</option>
                    </select>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-300 overflow-x-auto">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] font-extrabold border-b border-slate-300">
                      <tr>
                        <th className="p-3 min-w-[280px]">Item Details</th>
                        <th className="p-3 text-center w-32">Quantity</th>
                        <th className="p-3 text-right w-36">Rate ({docCurrency})</th>
                        <th className="p-3 text-center w-36">Tax</th>
                        <th className="p-3 text-right w-36">Amount ({docCurrency})</th>
                        <th className="p-3 text-center w-12"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {lineItems.map((row, idx) => (
                        <tr key={row.id} className="align-top bg-white">
                          <td className="p-3 space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              <select
                                aria-label="Select Production Style or Catalog Item"
                                value=""
                                onChange={(e) => {
                                  if (e.target.value === '__QUICK_ADD_ITEM__') {
                                    openQuickAddItemPopup(idx);
                                    return;
                                  }
                                  if (e.target.value) {
                                    handleSelectCatalogOrStyleOnRow(idx, e.target.value);
                                  }
                                }}
                                className="p-1.5 rounded-lg border border-slate-300 bg-slate-50 text-[11px] font-bold text-[#1c39bb] outline-none max-w-[165px] cursor-pointer"
                              >
                                <option value="">+ Pick Style / Item</option>
                                <option value="__QUICK_ADD_ITEM__">
                                  + Add New Item (Quick Popup)...
                                </option>
                                {selectedCustomerStyles.length > 0 && (
                                  <optgroup label={`${companyName || customerName} Styles`}>
                                    {selectedCustomerStyles.map((st) => (
                                      <option key={st.id} value={st.id}>
                                        {st.code ? `${st.code} — ${st.name}` : st.name} (
                                        {normalizeBillingCurrency(st.currency)}{' '}
                                        {Number(st.price || 0).toLocaleString()})
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                <optgroup label="All Production Styles">
                                  {(productionBundle?.styles || []).map((st) => (
                                    <option key={st.id} value={st.id}>
                                      {st.code ? `${st.code} — ${st.name}` : st.name} (
                                      {normalizeBillingCurrency(st.currency)}{' '}
                                      {Number(st.price || 0).toLocaleString()})
                                    </option>
                                  ))}
                                </optgroup>
                                <optgroup label="Catalog Items">
                                  {customItems.map((ci) => (
                                    <option key={ci.id} value={ci.id}>
                                      {ci.name} ({ci.currency || 'LKR'} {ci.rate})
                                    </option>
                                  ))}
                                </optgroup>
                              </select>
                              <button
                                type="button"
                                title="Create & Add New Catalog Item"
                                onClick={() => openQuickAddItemPopup(idx)}
                                className="px-2 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[10px] font-extrabold text-indigo-800 whitespace-nowrap cursor-pointer"
                              >
                                + New Item
                              </button>
                              <input
                                type="text"
                                value={row.itemName}
                                onChange={(e) =>
                                  updateLineItem(idx, { itemName: e.target.value })
                                }
                                placeholder="Type or select an item..."
                                className="flex-1 p-1.5 rounded-lg border border-slate-300 text-xs font-bold outline-none focus:border-blue-600"
                              />
                            </div>
                            <input
                              type="text"
                              value={row.description}
                              onChange={(e) =>
                                updateLineItem(idx, { description: e.target.value })
                              }
                              placeholder="Add description (e.g. 2 pass / Front Left Chest)..."
                              className="w-full p-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] text-slate-600 outline-none focus:bg-white"
                            />
                            {row.styleCode && styleTelemetryMap.has(row.styleCode) && (() => {
                              const tel = styleTelemetryMap.get(row.styleCode)!;
                              const qcPassed = Math.max(0, tel.qcCheckedQty - tel.qcDefectQty);
                              return (
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                                    Order: {tel.orderQty.toLocaleString()}
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 font-bold">
                                    Prod Done: {tel.producedQty.toLocaleString()}
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold">
                                    QC Passed: {qcPassed.toLocaleString()}
                                  </span>
                                  {tel.qcDefectQty > 0 && (
                                    <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-bold">
                                      Defects: {tel.qcDefectQty}
                                    </span>
                                  )}
                                  {qcPassed > 0 && row.qty !== qcPassed && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateLineItem(idx, {
                                          qty: qcPassed,
                                          damagedQty: tel.qcDefectQty,
                                          missingPanelsQty: Math.max(0, tel.orderQty - tel.qcCheckedQty),
                                        })
                                      }
                                      className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer"
                                    >
                                      Use QC Passed ({qcPassed})
                                    </button>
                                  )}
                                  {tel.producedQty > 0 && qcPassed === 0 && row.qty !== tel.producedQty && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateLineItem(idx, {
                                          qty: tel.producedQty,
                                        })
                                      }
                                      className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold cursor-pointer"
                                    >
                                      Use Prod Done ({tel.producedQty})
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          <td className="p-3">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.qty}
                              onChange={(e) =>
                                updateLineItem(idx, { qty: parseFloat(e.target.value) || 0 })
                              }
                              className="w-full p-2 rounded-lg border border-slate-300 text-center font-mono text-xs font-black text-slate-900"
                            />
                          </td>

                          <td className="p-3">
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              value={row.rate}
                              onChange={(e) =>
                                updateLineItem(idx, { rate: parseFloat(e.target.value) || 0 })
                              }
                              className="w-full p-2 rounded-lg border border-slate-300 text-right font-mono text-xs font-bold"
                            />
                          </td>

                          <td className="p-3">
                            <select
                              value={row.taxPercent}
                              onChange={(e) => {
                                const pct = parseFloat(e.target.value) || 0;
                                if (pct > 0) setIsTaxInvoice(true);
                                updateLineItem(idx, { taxPercent: pct });
                              }}
                              className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
                            >
                              <option value={0}>No Tax (0%)</option>
                              <option value={18}>VAT (18%)</option>
                              <option value={2.5}>SSCL (2.5%)</option>
                              <option value={15}>VAT (15%)</option>
                            </select>
                          </td>

                          <td className="p-3 text-right font-black text-slate-900 tabular-nums pt-4">
                            {row.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>

                          <td className="p-3 text-center pt-3.5">
                            {lineItems.length > 1 && (
                              <button
                                type="button"
                                aria-label="Remove row"
                                onClick={() =>
                                  setLineItems((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setLineItems((prev) => [...prev, createEmptyLineItem(isTaxInvoice ? 18 : 0)])
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-blue-600" /> Add New Row
                </button>
              </div>

              {/* NOTES, TERMS & ZOHO SUMMARY TOTALS BOX */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-6 space-y-4">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Customer Notes
                    </label>
                    <textarea
                      rows={2}
                      value={customerNotes}
                      onChange={(e) => setCustomerNotes(e.target.value)}
                      placeholder="Will be displayed on the invoice/quote..."
                      className="w-full p-2.5 rounded-xl border border-slate-300 text-xs outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Terms &amp; Conditions
                    </label>
                    <textarea
                      rows={4}
                      value={termsAndConditions}
                      onChange={(e) => setTermsAndConditions(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-300 text-xs outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="lg:col-span-6 bg-slate-50 rounded-2xl p-5 border border-slate-200 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-600">Sub Total</span>
                    <span className="font-black text-slate-900 tabular-nums">
                      {formatMoney(editorTotals.subTotal, docCurrency)}
                    </span>
                  </div>

                  {(isTaxInvoice || editorTotals.taxTotal > 0) && (
                    <div className="flex items-center justify-between text-violet-800">
                      <span className="font-bold">Total Tax (VAT / SSCL)</span>
                      <span className="font-black tabular-nums">
                        + {formatMoney(editorTotals.taxTotal, docCurrency)}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-600">Discount</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={discountValue}
                        onChange={(e) => setDiscountValue(parseFloat(e.target.value) || 0)}
                        className="w-24 p-1.5 rounded-lg border border-slate-300 bg-white text-right font-bold"
                      />
                      <select
                        value={discountType}
                        onChange={(e) =>
                          setDiscountType(e.target.value as 'PERCENT' | 'AMOUNT')
                        }
                        className="p-1.5 rounded-lg border border-slate-300 bg-white font-bold"
                      >
                        <option value="PERCENT">%</option>
                        <option value="AMOUNT">{docCurrency}</option>
                      </select>
                      <span className="w-28 text-right font-bold text-rose-600 tabular-nums">
                        - {formatMoney(editorTotals.discAmt, docCurrency)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-600">Shipping Charges</span>
                    <input
                      type="number"
                      step="0.01"
                      value={shippingCharges}
                      onChange={(e) => setShippingCharges(parseFloat(e.target.value) || 0)}
                      className="w-32 p-1.5 rounded-lg border border-slate-300 bg-white text-right font-bold"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <input
                      type="text"
                      value={adjustmentLabel}
                      onChange={(e) => setAdjustmentLabel(e.target.value)}
                      className="p-1.5 rounded-lg border border-dashed border-slate-400 bg-white text-xs font-semibold w-48"
                      placeholder="Free T-shirt"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={adjustmentAmount}
                      onChange={(e) => setAdjustmentAmount(parseFloat(e.target.value) || 0)}
                      className="w-32 p-1.5 rounded-lg border border-slate-300 bg-white text-right font-bold"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-300 text-sm">
                    <span className="font-black text-slate-900">Total ( {docCurrency} )</span>
                    <span className="font-black text-[#001a3d] text-base tabular-nums">
                      {formatMoney(editorTotals.totalAmount, docCurrency)}
                    </span>
                  </div>

                  {isTaxInvoice && docCurrency !== 'LKR' && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-1 text-[11px]">
                      <div className="flex items-center justify-between font-extrabold text-amber-900">
                        <span>
                          Gazette Sec 4.1(g) LKR Conversion (1 {docCurrency} = Rs.{' '}
                          {(parseFloat(exchangeRateLkr) || 0).toFixed(2)})
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-700">
                        <span>Value of Supply Excl. VAT (LKR)</span>
                        <span className="font-bold tabular-nums">
                          Rs.{' '}
                          {round2(
                            Math.max(0, editorTotals.subTotal - editorTotals.discAmt + Number(shippingCharges || 0) + Number(adjustmentAmount || 0)) *
                              (parseFloat(exchangeRateLkr) || 0)
                          ).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-violet-800">
                        <span>VAT Amount ({supplierTaxProfile.defaultVatRate || 18}% LKR)</span>
                        <span className="font-bold tabular-nums">
                          Rs.{' '}
                          {round2(
                            editorTotals.taxTotal * (parseFloat(exchangeRateLkr) || 0)
                          ).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-black text-slate-900 pt-1 border-t border-amber-200">
                        <span>Total Incl. VAT (LKR)</span>
                        <span className="tabular-nums">
                          Rs.{' '}
                          {round2(
                            editorTotals.totalAmount * (parseFloat(exchangeRateLkr) || 0)
                          ).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  )}

                  {editorKind === 'INVOICE' && (
                    <>
                      <div className="pt-2 border-t border-slate-200 space-y-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-emerald-800">
                              Advance / Amount Received
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setAmountPaid(
                                  Math.round(editorTotals.totalAmount * 0.5 * 100) / 100
                                )
                              }
                              className="px-2 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-[10px] font-extrabold cursor-pointer"
                            >
                              Set 50% Advance
                            </button>
                          </div>
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={amountPaid}
                            onChange={(e) => setAmountPaid(parseFloat(e.target.value) || 0)}
                            className="w-32 p-1.5 rounded-lg border border-emerald-400 bg-white text-right font-bold text-emerald-800"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                              Payment Method
                            </label>
                            <select
                              value={paymentMethod}
                              onChange={(e) => setPaymentMethod(e.target.value)}
                              className="w-full p-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
                            >
                              <option value="Cash">Cash</option>
                              <option value="Bank Draft">Bank Draft</option>
                              <option value="Bank Transfer">Bank Transfer</option>
                              <option value="Cheque">Cheque</option>
                              <option value="Card / Online">Card / Online</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                              Cheque # / Transfer Ref
                            </label>
                            <input
                              type="text"
                              value={paymentReference}
                              onChange={(e) => setPaymentReference(e.target.value)}
                              placeholder="e.g. Cheque #458920 / BOC"
                              className="w-full p-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200 text-sm">
                        <span className="font-black text-slate-900">Balance Due ({docCurrency})</span>
                        <span className="font-black text-rose-700 tabular-nums">
                          {formatMoney(editorTotals.balanceDue, docCurrency)}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* MODAL FOOTER ACTIONS */}
            <div className="bg-slate-100 px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSavingDoc}
                  onClick={() => handleSaveDocument('DRAFT')}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                >
                  {isSavingDoc ? 'Saving...' : 'Save as Draft'}
                </button>
                <button
                  type="button"
                  disabled={isSavingDoc}
                  onClick={() => handleSaveDocument('SENT')}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  {isSavingDoc ? 'Saving...' : 'Save and Send / Preview PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditorKind(null)}
                  className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-200 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="text-xs font-bold text-slate-700">
                Total Amount: <span className="font-black text-slate-950">{formatMoney(editorTotals.totalAmount, docCurrency)}</span>
              </div>
            </div>

            {/* QUICK ADD ITEM POPUP INSIDE EDITOR DIALOG */}
            {quickAddItemRowIdx !== null && (
              <div className="absolute inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
                <form
                  onSubmit={handleSaveQuickCatalogItem}
                  className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
                >
                  <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-black tracking-tight flex items-center gap-2">
                        <Package className="w-4 h-4 text-emerald-400" />
                        Add New Item (Row #{quickAddItemRowIdx + 1})
                      </h4>
                      <p className="text-[11px] text-slate-300 mt-0.5">
                        Saves to Catalog &amp; auto-fills this invoice line immediately
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQuickAddItemRowIdx(null)}
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-600 text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-5 space-y-3 text-xs">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Item Name *
                      </label>
                      <input
                        type="text"
                        required
                        autoFocus
                        value={quickItemName}
                        onChange={(e) => setQuickItemName(e.target.value)}
                        placeholder="e.g. Custom Chest Embroidery / Woven Label"
                        className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 font-semibold outline-none focus:bg-white focus:border-blue-600"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          SKU / Reference Code
                        </label>
                        <input
                          type="text"
                          value={quickItemSku}
                          onChange={(e) => setQuickItemSku(e.target.value)}
                          placeholder="e.g. EMB-L01"
                          className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 font-semibold outline-none focus:bg-white focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Unit
                        </label>
                        <input
                          type="text"
                          value={quickItemUnit}
                          onChange={(e) => setQuickItemUnit(e.target.value)}
                          placeholder="pcs"
                          className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 font-semibold outline-none focus:bg-white focus:border-blue-600"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Currency
                        </label>
                        <select
                          value={quickItemCurrency}
                          onChange={(e) =>
                            setQuickItemCurrency(normalizeBillingCurrency(e.target.value))
                          }
                          className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 font-bold outline-none focus:bg-white focus:border-blue-600"
                        >
                          <option value="LKR">LKR</option>
                          <option value="USD">USD</option>
                          <option value="EUR">EUR</option>
                          <option value="GBP">GBP</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Rate ({quickItemCurrency}) *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          required
                          value={quickItemRate}
                          onChange={(e) => setQuickItemRate(e.target.value)}
                          placeholder="0.00"
                          className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 font-black outline-none focus:bg-white focus:border-blue-600"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Description
                      </label>
                      <textarea
                        rows={2}
                        value={quickItemDesc}
                        onChange={(e) => setQuickItemDesc(e.target.value)}
                        placeholder="Optional item specification..."
                        className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 outline-none focus:bg-white focus:border-blue-600"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setQuickAddItemRowIdx(null)}
                        className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingQuickItem}
                        className="px-4 py-2 rounded-xl bg-[#132ea0] hover:bg-[#002d62] text-white font-black cursor-pointer disabled:opacity-60"
                      >
                        {savingQuickItem ? 'Saving...' : 'Save & Use Item'}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}
      </dialog>

      {/* FALLBACK DOCUMENT VIEWER MODAL (Only outside Invoices/Tax Invoices/Quotes split-view) */}
      {previewDoc &&
        !(activeTab === 'invoices' && previewDoc.kind === 'INVOICE') &&
        !(
          activeTab === 'taxInvoices' &&
          previewDoc.kind === 'INVOICE' &&
          (previewDoc.data.isTaxInvoice || isGazetteTaxInvoiceNo(previewDoc.data.invoiceNumber))
        ) &&
        !(activeTab === 'quotes' && previewDoc.kind === 'QUOTE') && (
          <DocumentPreviewModal
            doc={previewDoc}
            isPaidLocked={
              previewDoc.kind === 'INVOICE' ? isInvoicePaid(previewDoc.data) : false
            }
            isEditApproved={
              previewDoc.kind === 'INVOICE' ? hasApprovedInvoiceEdit(previewDoc.data) : false
            }
            onClose={() => setPreviewDoc(null)}
            onEdit={() => {
              if (previewDoc.kind === 'INVOICE') openEditInvoice(previewDoc.data);
              else openEditQuote(previewDoc.data);
            }}
            onConvertToInvoice={(qt) => {
              setPreviewDoc(null);
              openNewInvoice(qt);
            }}
            onRecordPayment={handleRecordInvoicePayment}
            onVoidPayment={handleVoidInvoicePayment}
            onMarkAsSent={handleMarkInvoiceAsSent}
          />
        )}

      {/* PAID INVOICE ADMIN APPROVAL REQUEST MODAL */}
      <dialog
        ref={paidReqDialogRef}
        aria-labelledby="paid-inv-req-title"
        onClose={() => setPaidInvoiceRequestTarget(null)}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-amber-200/90 bg-white p-0 shadow-2xl text-slate-900 backdrop:bg-slate-950/60 backdrop:backdrop-blur-xs"
      >
        {paidInvoiceRequestTarget && (
          <form
            onSubmit={handleSubmitPaidInvoiceApprovalRequest}
            className="flex flex-col overflow-hidden rounded-2xl"
          >
            <div className="bg-gradient-to-r from-slate-900 via-amber-950 to-slate-900 text-white p-5 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="paid-inv-req-title" className="text-base font-bold text-white">
                    Paid Invoice Locked — Admin Approval Required
                  </h3>
                  <p className="text-xs text-amber-200/90 mt-0.5">
                    Paid invoices cannot be deleted and require Admin approval to modify
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPaidInvoiceRequestTarget(null)}
                aria-label="Close approval request dialog"
                className="p-1.5 rounded-lg text-slate-300 hover:bg-white/15 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-800">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-extrabold text-[10px]">
                    PAID INVOICE
                  </span>
                  <span className="font-mono text-slate-500">
                    {paidInvoiceRequestTarget.inv.invoiceDate}
                  </span>
                </div>
                <div className="text-sm font-black text-slate-900">
                  {paidInvoiceRequestTarget.inv.invoiceNumber} —{' '}
                  {paidInvoiceRequestTarget.inv.customerName}
                </div>
                <div className="font-mono font-bold text-emerald-700">
                  Paid Amount:{' '}
                  {formatMoney(
                    paidInvoiceRequestTarget.inv.totalAmount,
                    paidInvoiceRequestTarget.inv.currency ||
                      paidInvoiceRequestTarget.inv.lineItems[0]?.currency ||
                      'LKR'
                  )}
                </div>
              </div>

              {getPendingInvoiceRequest(paidInvoiceRequestTarget.inv) && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                  ⏳ A request for this invoice is already <strong>PENDING</strong> in the Admin&apos;s{' '}
                  <strong>Approval Requests</strong> tab.
                </div>
              )}

              <div>
                <span className="block font-bold text-slate-700 mb-1.5">
                  Requested Action
                </span>
                <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 font-bold">
                  Unlock to Update / Edit Paid Invoice (Paid invoices cannot be deleted)
                </div>
              </div>

              {paidInvoiceReqError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2 font-semibold">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{paidInvoiceReqError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="paid-inv-req-reason"
                  className="block font-bold text-slate-700 mb-1"
                >
                  Reason for Admin Approval Request *
                </label>
                <textarea
                  id="paid-inv-req-reason"
                  rows={3}
                  required
                  value={paidInvoiceRequestReason}
                  onChange={(e) => {
                    setPaidInvoiceRequestReason(e.target.value);
                    setPaidInvoiceReqError(null);
                  }}
                  placeholder="Explain why this PAID invoice needs to be updated or deleted..."
                  className="w-full p-2.5 rounded-xl border border-slate-300 text-xs outline-none focus:border-amber-600"
                />
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-5 py-3.5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                autoFocus
                onClick={() => setPaidInvoiceRequestTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingApprovalReq}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {submittingApprovalReq
                  ? 'Sending Request...'
                  : 'Send Request to Admin Approval Tab'}
              </button>
            </div>
          </form>
        )}
      </dialog>

      {/* DELETE CONFIRMATION MODAL (INVOICES, TAX INVOICES & QUOTATIONS) */}
      <dialog
        ref={deleteConfirmDialogRef}
        aria-labelledby="billing-delete-confirm-title"
        onClose={() => {
          if (!isDeletingDoc) setPendingDeleteDoc(null);
        }}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-rose-200/90 bg-white p-0 shadow-2xl text-slate-900 backdrop:bg-slate-950/60 backdrop:backdrop-blur-xs"
      >
        {pendingDeleteDoc && (() => {
          const isInv = pendingDeleteDoc.kind === 'INVOICE';
          const doc = isInv ? pendingDeleteDoc.inv : pendingDeleteDoc.qt;
          const docNumber = isInv
            ? pendingDeleteDoc.inv.invoiceNumber
            : pendingDeleteDoc.qt.quoteNumber;
          const docLabel = isInv
            ? pendingDeleteDoc.inv.isTaxInvoice
              ? 'Tax Invoice'
              : 'Invoice'
            : 'Quotation';
          const docCur = normalizeBillingCurrency(doc.currency || doc.lineItems[0]?.currency);
          return (
            <div className="flex flex-col overflow-hidden rounded-2xl">
              <div className="bg-gradient-to-r from-slate-900 via-rose-950 to-slate-900 text-white p-5 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-300 flex items-center justify-center shrink-0">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 id="billing-delete-confirm-title" className="text-base font-bold text-white">
                      Delete {docLabel}?
                    </h3>
                    <p className="text-xs text-rose-200/90 mt-0.5">
                      Please confirm before permanently removing this record
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isDeletingDoc}
                  onClick={() => setPendingDeleteDoc(null)}
                  aria-label="Close delete confirmation"
                  className="p-1.5 rounded-lg text-slate-300 hover:bg-white/15 hover:text-white transition cursor-pointer disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-3 text-xs text-slate-800">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-extrabold text-[10px] uppercase">
                      {docLabel}
                    </span>
                    <span className="font-mono text-slate-500">
                      {isInv ? pendingDeleteDoc.inv.invoiceDate : pendingDeleteDoc.qt.quoteDate}
                    </span>
                  </div>
                  <div className="text-sm font-black text-slate-900">
                    {docNumber} — {doc.customerName}
                  </div>
                  <div className="font-mono font-bold text-slate-700">
                    Amount: {formatMoney(doc.totalAmount, docCur)}
                  </div>
                </div>

                <p className="text-slate-600 leading-relaxed">
                  Are you sure you want to permanently delete <strong>{docNumber}</strong>? This cannot be undone.
                </p>
              </div>

              <div className="bg-slate-50 border-t border-slate-200 px-5 py-3.5 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  autoFocus
                  disabled={isDeletingDoc}
                  onClick={() => setPendingDeleteDoc(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  Cancel (Keep)
                </button>
                <button
                  type="button"
                  disabled={isDeletingDoc}
                  onClick={() => void handleConfirmDeleteDoc()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {isDeletingDoc ? 'Deleting...' : `Yes, Delete ${docLabel}`}
                </button>
              </div>
            </div>
          );
        })()}
      </dialog>

      {/* TOAST NOTIFICATION */}
      {toastMsg && (
        <div
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl shadow-lg border-l-4 text-xs font-bold ${
            toastMsg.tone === 'ok'
              ? 'bg-slate-900 text-white border-emerald-400'
              : 'bg-rose-800 text-white border-rose-300'
          }`}
        >
          {toastMsg.text}
        </div>
      )}
    </div>
  );
}
