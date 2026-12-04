'use client';

import React, { useMemo, useState } from 'react';
import type { BillingInvoice } from '@/actions/billing';
import {
  deleteInputVatRecordAction,
  saveInputVatRecordAction,
  saveSupplierTaxProfileAction,
} from '@/actions/tax-compliance';
import {
  DEFAULT_SUPPLIER_TAX_PROFILE,
  InputVatPurchaseRecord,
  SupplierTaxProfile,
  formatGazetteDateMmDdYyyy,
  isValidTin9,
  normalizeTin9,
  round2,
} from '@/lib/tax-invoice-utils';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Plus,
  Receipt,
  Settings2,
  Trash2,
} from 'lucide-react';

interface MonthlyVatSummaryTabProps {
  invoices: BillingInvoice[];
  supplierProfile: SupplierTaxProfile;
  onSupplierProfileSaved: (next: SupplierTaxProfile) => void;
  inputVatRecords: InputVatPurchaseRecord[];
  onInputVatAdded: (rec: InputVatPurchaseRecord) => void;
  onInputVatDeleted: (id: string) => void;
  onPreviewInvoice: (inv: BillingInvoice) => void;
  notify: (msg: string) => void;
}

function getInvoiceLkrAmounts(inv: BillingInvoice): {
  exclVatLkr: number;
  vatLkr: number;
  inclVatLkr: number;
  currency: string;
  fx: number;
} {
  const cur = String(inv.currency || inv.lineItems[0]?.currency || 'LKR').toUpperCase();
  const fx = cur === 'LKR' ? 1 : Number(inv.exchangeRateLkr) > 0 ? Number(inv.exchangeRateLkr) : 1;

  const baseSub = inv.lineItems.reduce(
    (s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0),
    0
  );
  const discAmt =
    inv.discountType === 'PERCENT'
      ? (baseSub * (Number(inv.discountValue) || 0)) / 100
      : Number(inv.discountValue) || 0;
  const taxableForeign = Math.max(
    0,
    baseSub - discAmt + (Number(inv.shippingCharges) || 0) + (Number(inv.adjustmentAmount) || 0)
  );
  const taxForeign =
    inv.taxTotal !== undefined
      ? Number(inv.taxTotal) || 0
      : inv.lineItems.reduce(
          (s, l) =>
            s + ((Number(l.qty) || 0) * (Number(l.rate) || 0) * (Number(l.taxPercent) || 0)) / 100,
          0
        );
  const totalForeign = Number(inv.totalAmount) || taxableForeign + taxForeign;

  return {
    exclVatLkr: round2(taxableForeign * fx),
    vatLkr: round2(taxForeign * fx),
    inclVatLkr: round2(totalForeign * fx),
    currency: cur,
    fx,
  };
}

function formatLkr(val: number): string {
  return `LKR ${Number(val || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function MonthlyVatSummaryTab({
  invoices,
  supplierProfile,
  onSupplierProfileSaved,
  inputVatRecords,
  onInputVatAdded,
  onInputVatDeleted,
  onPreviewInvoice,
  notify,
}: MonthlyVatSummaryTabProps) {
  const currentMonth = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [showSupplierSettings, setShowSupplierSettings] = useState<boolean>(false);

  // Supplier Tax Profile editor states
  const [spForm, setSpForm] = useState<SupplierTaxProfile>(supplierProfile);
  const [savingSupplier, setSavingSupplier] = useState(false);

  // Input VAT quick-entry states
  const [inVatDate, setInVatDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [inVatSupplierName, setInVatSupplierName] = useState('');
  const [inVatSupplierTin, setInVatSupplierTin] = useState('');
  const [inVatInvNo, setInVatInvNo] = useState('');
  const [inVatDesc, setInVatDesc] = useState('');
  const [inVatExcl, setInVatExcl] = useState('');
  const [inVatRate, setInVatRate] = useState('18');
  const [savingInputVat, setSavingInputVat] = useState(false);

  const monthTaxInvoices = useMemo(
    () =>
      invoices
        .filter((inv) => {
          if (inv.status === 'VOID') return false;
          const isTax =
            Boolean(inv.isTaxInvoice) ||
            inv.lineItems.some((l) => (Number(l.taxPercent) || 0) > 0);
          if (!isTax) return false;
          return String(inv.invoiceDate || '').startsWith(selectedMonth);
        })
        .sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber)),
    [invoices, selectedMonth]
  );

  const monthNonTaxInvoices = useMemo(
    () =>
      invoices.filter((inv) => {
        if (inv.status === 'VOID') return false;
        const isTax =
          Boolean(inv.isTaxInvoice) ||
          inv.lineItems.some((l) => (Number(l.taxPercent) || 0) > 0);
        if (isTax) return false;
        return String(inv.invoiceDate || '').startsWith(selectedMonth);
      }),
    [invoices, selectedMonth]
  );

  const monthInputVatList = useMemo(
    () =>
      inputVatRecords.filter(
        (r) => r.month === selectedMonth || r.date.startsWith(selectedMonth)
      ),
    [inputVatRecords, selectedMonth]
  );

  const totals = useMemo(() => {
    let taxableExclLkr = 0;
    let outputVatLkr = 0;
    let inclVatLkr = 0;
    let paidVatLkr = 0;

    for (const inv of monthTaxInvoices) {
      const m = getInvoiceLkrAmounts(inv);
      taxableExclLkr += m.exclVatLkr;
      outputVatLkr += m.vatLkr;
      inclVatLkr += m.inclVatLkr;
      const paidRatio =
        inv.totalAmount > 0 ? Math.min(1, Math.max(0, (inv.amountPaid || 0) / inv.totalAmount)) : 0;
      paidVatLkr += m.vatLkr * paidRatio;
    }

    const nonTaxLkr = monthNonTaxInvoices.reduce((s, inv) => s + getInvoiceLkrAmounts(inv).inclVatLkr, 0);
    const inputVatLkr = monthInputVatList.reduce((s, r) => s + (Number(r.vatAmountLkr) || 0), 0);
    const netVatPayableLkr = round2(outputVatLkr - inputVatLkr);

    return {
      taxableExclLkr: round2(taxableExclLkr),
      outputVatLkr: round2(outputVatLkr),
      inclVatLkr: round2(inclVatLkr),
      paidVatLkr: round2(paidVatLkr),
      unpaidVatLkr: round2(Math.max(0, outputVatLkr - paidVatLkr)),
      nonTaxLkr: round2(nonTaxLkr),
      inputVatLkr: round2(inputVatLkr),
      netVatPayableLkr,
    };
  }, [monthTaxInvoices, monthNonTaxInvoices, monthInputVatList]);

  const customerSchedule = useMemo(() => {
    const map = new Map<
      string,
      {
        tin: string;
        customerName: string;
        invoiceCount: number;
        exclVatLkr: number;
        vatLkr: number;
        inclVatLkr: number;
      }
    >();

    for (const inv of monthTaxInvoices) {
      const tin = normalizeTin9(inv.customerTaxNo) || 'NO-TIN';
      const name = (inv.companyName || inv.customerName || 'Unknown').trim();
      const key = `${tin}::${name.toLowerCase()}`;
      const m = getInvoiceLkrAmounts(inv);
      const ex = map.get(key);
      if (ex) {
        ex.invoiceCount += 1;
        ex.exclVatLkr = round2(ex.exclVatLkr + m.exclVatLkr);
        ex.vatLkr = round2(ex.vatLkr + m.vatLkr);
        ex.inclVatLkr = round2(ex.inclVatLkr + m.inclVatLkr);
      } else {
        map.set(key, {
          tin,
          customerName: name,
          invoiceCount: 1,
          exclVatLkr: m.exclVatLkr,
          vatLkr: m.vatLkr,
          inclVatLkr: m.inclVatLkr,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => b.vatLkr - a.vatLkr);
  }, [monthTaxInvoices]);

  const handleSaveSupplierProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidTin9(spForm.supplierTin)) {
      notify('Error: Supplier TIN must be exactly 9 digits (e.g. 243252067).');
      return;
    }
    setSavingSupplier(true);
    const res = await saveSupplierTaxProfileAction(spForm);
    setSavingSupplier(false);
    if (!res.success || !res.data) {
      notify(res.error || 'Failed to save supplier tax settings.');
      return;
    }
    onSupplierProfileSaved(res.data);
    setSpForm(res.data);
    setShowSupplierSettings(false);
    notify(
      `Saved Supplier VAT Settings (${res.data.supplierLegalName} • TIN: ${res.data.supplierTin}).`
    );
  };

  const handleAddInputVat = async (e: React.FormEvent) => {
    e.preventDefault();
    const excl = parseFloat(inVatExcl) || 0;
    const rate = Math.max(0, parseFloat(inVatRate) || 0);
    if (!inVatSupplierName.trim() || excl <= 0) return;

    const vatAmt = round2((excl * rate) / 100);
    const inclAmt = round2(excl + vatAmt);

    setSavingInputVat(true);
    const res = await saveInputVatRecordAction({
      month: inVatDate.slice(0, 7) || selectedMonth,
      date: inVatDate,
      supplierName: inVatSupplierName.trim(),
      supplierTin: normalizeTin9(inVatSupplierTin),
      taxInvoiceNo: inVatInvNo.trim(),
      description: inVatDesc.trim() || 'Supplier Tax Invoice',
      valueExclVatLkr: round2(excl),
      vatRate: rate,
      vatAmountLkr: vatAmt,
      totalInclVatLkr: inclAmt,
    });
    setSavingInputVat(false);

    if (res.success && res.data) {
      onInputVatAdded(res.data);
      setInVatSupplierName('');
      setInVatSupplierTin('');
      setInVatInvNo('');
      setInVatDesc('');
      setInVatExcl('');
      notify(`Added Supplier Input VAT bill (${formatLkr(vatAmt)})`);
    }
  };

  const handleDeleteInputVat = async (id: string) => {
    await deleteInputVatRecordAction(id);
    onInputVatDeleted(id);
    notify('Removed Input VAT entry');
  };

  const handleExportVatCsv = () => {
    const esc = (v: string | number) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const rows: string[][] = [
      ['DINUSHA EMBROIDERY INTERNATIONAL (PVT) LTD — MONTHLY VAT RETURN SCHEDULE'],
      ['Supplier TIN', supplierProfile.supplierTin, 'Company Reg', supplierProfile.companyRegNo, 'Period', selectedMonth],
      [],
      [
        'Tax Invoice No',
        'Date of Invoice (MM/DD/YYYY)',
        'Date of Supply (MM/DD/YYYY)',
        'Purchaser Name',
        'Purchaser 9-Digit TIN',
        'Orig Currency',
        'Excl. VAT (LKR)',
        'Output VAT (LKR)',
        'Total Incl. VAT (LKR)',
        'Status',
      ],
      ...monthTaxInvoices.map((inv) => {
        const m = getInvoiceLkrAmounts(inv);
        return [
          inv.invoiceNumber,
          formatGazetteDateMmDdYyyy(inv.invoiceDate),
          formatGazetteDateMmDdYyyy(inv.dateOfSupply || inv.invoiceDate),
          inv.companyName || inv.customerName,
          normalizeTin9(inv.customerTaxNo),
          m.currency,
          m.exclVatLkr.toFixed(2),
          m.vatLkr.toFixed(2),
          m.inclVatLkr.toFixed(2),
          inv.status,
        ];
      }),
      [],
      ['SUMMARY TOTALS (LKR)'],
      ['Taxable Supply (Excl. VAT)', totals.taxableExclLkr.toFixed(2)],
      ['Total Output VAT Payable', totals.outputVatLkr.toFixed(2)],
      ['Total Input VAT Claimed', totals.inputVatLkr.toFixed(2)],
      ['Net VAT Payable to IRD', totals.netVatPayableLkr.toFixed(2)],
      ['Non-Tax Invoices Total', totals.nonTaxLkr.toFixed(2)],
    ];
    const csv = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Dinusha-VAT-Return-${selectedMonth}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportVatPdf = () => {
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const marginX = 14;
    let y = 15;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.setTextColor(0, 26, 61);
    pdf.text(supplierProfile.supplierLegalName, marginX, y);
    y += 5;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(71, 85, 105);
    pdf.text(
      `Reg No: ${supplierProfile.companyRegNo}   |   Supplier 9-Digit TIN: ${supplierProfile.supplierTin}   |   Tax Period: ${selectedMonth}`,
      marginX,
      y
    );
    y += 6;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.setTextColor(15, 23, 42);
    pdf.text('MONTHLY VAT PAYMENT SUMMARY & OUTPUT TAX REGISTER (IRD GAZETTE 2481/22)', marginX, y);
    y += 6;

    autoTable(pdf, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['Monthly Tax Summary Metric', 'Count / Ref', 'Amount (LKR)']],
      body: [
        ['Total Tax Invoices Issued (Non-Void)', `${monthTaxInvoices.length} Invoices`, formatLkr(totals.taxableExclLkr) + ' (Excl. VAT)'],
        ['Total Output VAT Collected / Billed', `${supplierProfile.defaultVatRate}% VAT`, formatLkr(totals.outputVatLkr)],
        ['Total Supplier Input VAT Claimed', `${monthInputVatList.length} Bills`, `(-) ${formatLkr(totals.inputVatLkr)}`],
        ['NET VAT PAYABLE TO IRD', selectedMonth, formatLkr(totals.netVatPayableLkr)],
        ['Non-Tax Invoices (Normal Customers)', `${monthNonTaxInvoices.length} Invoices`, formatLkr(totals.nonTaxLkr)],
      ],
      theme: 'grid',
      headStyles: { fillColor: [0, 26, 61], textColor: 255, fontSize: 9 },
      bodyStyles: { fontSize: 8.5 },
      columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } },
    });

    const afterSummaryY =
      ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 30) + 8;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.text('1. Customer-Wise Output VAT Schedule (By 9-Digit TIN)', marginX, afterSummaryY);

    autoTable(pdf, {
      startY: afterSummaryY + 3,
      margin: { left: marginX, right: marginX },
      head: [['Customer Name', 'Purchaser TIN', 'Invoices', 'Excl. VAT (LKR)', 'Output VAT (LKR)', 'Incl. VAT (LKR)']],
      body:
        customerSchedule.length > 0
          ? customerSchedule.map((c) => [
              c.customerName,
              c.tin,
              String(c.invoiceCount),
              c.exclVatLkr.toLocaleString(undefined, { minimumFractionDigits: 2 }),
              c.vatLkr.toLocaleString(undefined, { minimumFractionDigits: 2 }),
              c.inclVatLkr.toLocaleString(undefined, { minimumFractionDigits: 2 }),
            ])
          : [['No Tax Invoices issued for this month', '-', '0', '0.00', '0.00', '0.00']],
      theme: 'grid',
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      columnStyles: {
        2: { halign: 'center' },
        3: { halign: 'right' },
        4: { halign: 'right', fontStyle: 'bold' },
        5: { halign: 'right' },
      },
    });

    const afterCustY =
      ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || afterSummaryY + 30) + 8;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.text('2. Invoice-by-Invoice Tax Register', marginX, afterCustY);

    autoTable(pdf, {
      startY: afterCustY + 3,
      margin: { left: marginX, right: marginX },
      head: [['Tax Invoice No.', 'Date (MM/DD/YY)', 'Customer', 'TIN', 'Excl. VAT', 'VAT (LKR)', 'Total (LKR)']],
      body:
        monthTaxInvoices.length > 0
          ? monthTaxInvoices.map((inv) => {
              const m = getInvoiceLkrAmounts(inv);
              return [
                inv.invoiceNumber,
                formatGazetteDateMmDdYyyy(inv.invoiceDate),
                inv.companyName || inv.customerName,
                normalizeTin9(inv.customerTaxNo) || '-',
                m.exclVatLkr.toLocaleString(undefined, { minimumFractionDigits: 2 }),
                m.vatLkr.toLocaleString(undefined, { minimumFractionDigits: 2 }),
                m.inclVatLkr.toLocaleString(undefined, { minimumFractionDigits: 2 }),
              ];
            })
          : [['No Tax Invoices in selected month', '-', '-', '-', '0.00', '0.00', '0.00']],
      theme: 'grid',
      headStyles: { fillColor: [0, 45, 98], textColor: 255, fontSize: 7.8 },
      bodyStyles: { fontSize: 7.5 },
      columnStyles: {
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
        6: { halign: 'right' },
      },
    });

    const footerY =
      ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 240) + 10;
    if (footerY < 280) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `Generated ${new Date().toLocaleString()} • Compliant with IRD Gazette Extraordinary No. 2481/22`,
        pageW / 2,
        Math.min(286, footerY),
        { align: 'center' }
      );
    }

    pdf.save(`Dinusha-Monthly-VAT-Summary-${selectedMonth}.pdf`);
  };

  return (
    <div className="space-y-5">
      {/* Top Month Filter + Supplier Tax Settings Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-violet-100 text-violet-900 border border-violet-200 text-[10px] font-black uppercase tracking-wider">
                IRD Gazette 2481/22 Compliant
              </span>
              <span className="text-xs font-mono font-bold text-slate-600">
                {supplierProfile.supplierLegalName} • TIN: {supplierProfile.supplierTin} • BR: {supplierProfile.companyRegNo}
              </span>
            </div>
            <h3 className="text-base font-black text-slate-900 mt-1">
              Monthly VAT Tax Summary &amp; IRD Filing Register
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase">Tax Month:</span>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value || currentMonth)}
                className="bg-transparent text-xs font-black text-slate-900 outline-none cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setSpForm(supplierProfile);
                setShowSupplierSettings((prev) => !prev);
              }}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-persian-700" />
              <span>Dinusha TIN &amp; USD Bank Settings</span>
            </button>

            <button
              type="button"
              onClick={handleExportVatCsv}
              className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel / RAMIS (.csv)</span>
            </button>

            <button
              type="button"
              onClick={handleExportVatPdf}
              className="px-3.5 py-2 rounded-xl bg-[#001a3d] hover:bg-[#002d62] text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Download className="w-3.5 h-3.5 text-amber-300" />
              <span>Monthly Tax PDF</span>
            </button>
          </div>
        </div>

        {/* Collapsible Supplier Tax Settings & USD Bank Account Editor */}
        {showSupplierSettings && (
          <form
            onSubmit={handleSaveSupplierProfile}
            className="rounded-2xl border border-violet-200 bg-violet-50/40 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 border-b border-violet-200 pb-2">
              <div className="flex items-center gap-2 text-xs font-black uppercase text-violet-950">
                <Building2 className="w-4 h-4 text-violet-700" />
                Dinusha Official Tax Certificate &amp; USD Bank Account Details
              </div>
              <button
                type="button"
                onClick={() => setSpForm(DEFAULT_SUPPLIER_TAX_PROFILE)}
                className="text-[11px] font-bold text-violet-700 hover:underline cursor-pointer"
              >
                Reset to BR/TIN Defaults
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                  Registered Legal Name (As per BR &amp; VAT Certificate) *
                </label>
                <input
                  type="text"
                  required
                  value={spForm.supplierLegalName}
                  onChange={(e) => setSpForm((p) => ({ ...p, supplierLegalName: e.target.value }))}
                  className="w-full p-2 rounded-lg border border-slate-300 bg-white font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-violet-800 mb-1">
                  Supplier 9-Digit TIN *
                </label>
                <input
                  type="text"
                  required
                  value={spForm.supplierTin}
                  onChange={(e) =>
                    setSpForm((p) => ({ ...p, supplierTin: normalizeTin9(e.target.value) }))
                  }
                  className="w-full p-2 rounded-lg border border-violet-400 bg-white font-mono font-black"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                  Company Reg No (BR)
                </label>
                <input
                  type="text"
                  value={spForm.companyRegNo}
                  onChange={(e) => setSpForm((p) => ({ ...p, companyRegNo: e.target.value }))}
                  className="w-full p-2 rounded-lg border border-slate-300 bg-white font-mono font-bold"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                  Registered VAT Address *
                </label>
                <input
                  type="text"
                  required
                  value={spForm.supplierAddress}
                  onChange={(e) => setSpForm((p) => ({ ...p, supplierAddress: e.target.value }))}
                  className="w-full p-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                  Telephone No.
                </label>
                <input
                  type="text"
                  value={spForm.supplierPhone}
                  onChange={(e) => setSpForm((p) => ({ ...p, supplierPhone: e.target.value }))}
                  className="w-full p-2 rounded-lg border border-slate-300 bg-white font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                    Branch Code (QQQQ)
                  </label>
                  <input
                    type="text"
                    maxLength={15}
                    value={spForm.branchCode}
                    onChange={(e) =>
                      setSpForm((p) => ({
                        ...p,
                        branchCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                      }))
                    }
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                    VAT %
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={spForm.defaultVatRate}
                    onChange={(e) =>
                      setSpForm((p) => ({ ...p, defaultVatRate: parseFloat(e.target.value) || 0 }))
                    }
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-center"
                  />
                </div>
              </div>

              <div className="md:col-span-4">
                <label className="block text-[10px] font-bold uppercase text-blue-800 mb-1">
                  USD Bank Account / Remittance Instructions (Printed on USD Tax Invoices for Foreign Currency Settlement)
                </label>
                <textarea
                  rows={2}
                  value={spForm.usdBankDetails}
                  onChange={(e) => setSpForm((p) => ({ ...p, usdBankDetails: e.target.value }))}
                  placeholder="e.g. Bank: Commercial Bank of Ceylon PLC | Account Name: Dinusha Embroidery International (Pvt) Ltd | USD A/C No: XXXXXXXXXX | SWIFT: CCEYLKLX"
                  className="w-full p-2 rounded-lg border border-blue-200 bg-white text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSupplierSettings(false)}
                className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSupplier}
                className="px-5 py-2 rounded-lg bg-violet-700 hover:bg-violet-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {savingSupplier ? 'Saving...' : 'Save Dinusha Tax Settings'}
              </button>
            </div>
          </form>
        )}

        {/* 5 KPI Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="text-[10px] font-extrabold uppercase text-slate-500">
              Tax Invoices Issued
            </div>
            <div className="text-xl font-black font-mono text-slate-900 mt-1">
              {monthTaxInvoices.length}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              + {monthNonTaxInvoices.length} Non-Tax Invoices
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="text-[10px] font-extrabold uppercase text-slate-500">
              Taxable Supply (Excl. VAT)
            </div>
            <div className="text-lg font-black font-mono text-slate-900 mt-1">
              {formatLkr(totals.taxableExclLkr)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Incl. VAT: {formatLkr(totals.inclVatLkr)}
            </div>
          </div>

          <div className="rounded-xl border border-violet-300 bg-violet-50/60 p-3.5">
            <div className="text-[10px] font-extrabold uppercase text-violet-800">
              Output VAT Billed ({supplierProfile.defaultVatRate}%)
            </div>
            <div className="text-lg font-black font-mono text-violet-950 mt-1">
              {formatLkr(totals.outputVatLkr)}
            </div>
            <div className="text-[10px] text-violet-700 mt-0.5 font-semibold">
              Collected: {formatLkr(totals.paidVatLkr)}
            </div>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div className="text-[10px] font-extrabold uppercase text-emerald-800">
              Input VAT Claimable (Purchases)
            </div>
            <div className="text-lg font-black font-mono text-emerald-900 mt-1">
              {formatLkr(totals.inputVatLkr)}
            </div>
            <div className="text-[10px] text-emerald-700 mt-0.5">
              {monthInputVatList.length} Supplier Tax Bill(s)
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#001a3d] bg-[#001a3d] text-white p-3.5">
            <div className="text-[10px] font-extrabold uppercase text-amber-300">
              Net VAT Payable to IRD
            </div>
            <div className="text-lg font-black font-mono text-white mt-1">
              {formatLkr(totals.netVatPayableLkr)}
            </div>
            <div className="text-[10px] text-blue-200 mt-0.5">
              Non-Tax Sales: {formatLkr(totals.nonTaxLkr)}
            </div>
          </div>
        </div>
      </div>

      {/* Customer-Wise Output Tax Schedule (RAMIS) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
            1. Customer-Wise VAT Schedule — {selectedMonth} (Group by 9-Digit TIN)
          </h4>
          <span className="text-[11px] font-bold text-slate-500">
            {customerSchedule.length} Tax Customer(s)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
              <tr>
                <th className="p-3">Purchaser / Customer</th>
                <th className="p-3">Purchaser 9-Digit TIN</th>
                <th className="p-3 text-center">Invoices</th>
                <th className="p-3 text-right">Taxable Value (Excl. VAT)</th>
                <th className="p-3 text-right text-violet-800">Output VAT (LKR)</th>
                <th className="p-3 text-right">Total Incl. VAT (LKR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customerSchedule.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-400">
                    No Tax Invoices issued for {selectedMonth}.
                  </td>
                </tr>
              ) : (
                customerSchedule.map((c) => (
                  <tr key={`${c.tin}-${c.customerName}`} className="hover:bg-slate-50">
                    <td className="p-3 font-bold text-slate-900">{c.customerName}</td>
                    <td className="p-3 font-mono font-bold text-violet-800">
                      {c.tin === 'NO-TIN' ? (
                        <span className="text-rose-600 inline-flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" /> Missing TIN
                        </span>
                      ) : (
                        c.tin
                      )}
                    </td>
                    <td className="p-3 text-center font-mono font-bold">{c.invoiceCount}</td>
                    <td className="p-3 text-right font-mono font-semibold">
                      {formatLkr(c.exclVatLkr)}
                    </td>
                    <td className="p-3 text-right font-mono font-black text-violet-900">
                      {formatLkr(c.vatLkr)}
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-slate-900">
                      {formatLkr(c.inclVatLkr)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invoice-by-Invoice Tax Register */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
            2. Tax Invoice Register — {selectedMonth}
          </h4>
          <span className="text-[11px] font-bold text-slate-500">
            Gazette Serials (`YYMMM_DINUE_XXXXX`) &amp; LKR Equivalents
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
              <tr>
                <th className="p-3">Tax Invoice No.</th>
                <th className="p-3">Date of Invoice</th>
                <th className="p-3">Date of Supply</th>
                <th className="p-3">Customer &amp; TIN</th>
                <th className="p-3 text-right">Excl. VAT (LKR)</th>
                <th className="p-3 text-right text-violet-800">VAT (LKR)</th>
                <th className="p-3 text-right">Incl. VAT (LKR)</th>
                <th className="p-3 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {monthTaxInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-slate-400">
                    No Tax Invoices found for {selectedMonth}.
                  </td>
                </tr>
              ) : (
                monthTaxInvoices.map((inv) => {
                  const m = getInvoiceLkrAmounts(inv);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => onPreviewInvoice(inv)}
                          className="font-mono font-black text-[#1c39bb] hover:underline cursor-pointer"
                        >
                          {inv.invoiceNumber}
                        </button>
                      </td>
                      <td className="p-3 font-mono text-slate-700">
                        {formatGazetteDateMmDdYyyy(inv.invoiceDate)}
                      </td>
                      <td className="p-3 font-mono text-slate-600">
                        {formatGazetteDateMmDdYyyy(inv.dateOfSupply || inv.invoiceDate)}
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900">
                          {inv.companyName || inv.customerName}
                        </div>
                        <div className="text-[10px] font-mono text-violet-700">
                          TIN: {normalizeTin9(inv.customerTaxNo) || 'Missing'}
                          {m.currency !== 'LKR' ? ` • ${m.currency} @ ${m.fx}` : ''}
                        </div>
                      </td>
                      <td className="p-3 text-right font-mono">{formatLkr(m.exclVatLkr)}</td>
                      <td className="p-3 text-right font-mono font-black text-violet-900">
                        {formatLkr(m.vatLkr)}
                      </td>
                      <td className="p-3 text-right font-mono font-bold">
                        {formatLkr(m.inclVatLkr)}
                      </td>
                      <td className="p-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                            inv.status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800'
                              : inv.status === 'PARTIAL'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {inv.status}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Optional Supplier Input VAT Tracker (Deduct Input VAT from Output VAT) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-emerald-600" />
              3. Optional Input VAT Purchases (Deduct from Monthly VAT Payable)
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Thread, spare parts, ho utility walata oya gewapu Supplier Tax Invoices methana dammoth Net VAT Payable auto adu wenawa.
            </p>
          </div>
          <span className="text-xs font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
            {selectedMonth} Input VAT: {formatLkr(totals.inputVatLkr)}
          </span>
        </div>

        <form onSubmit={handleAddInputVat} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2 items-end bg-slate-50 p-3 rounded-xl border border-slate-200">
          <div>
            <label className="block text-[10px] font-bold text-slate-600 mb-1">Date *</label>
            <input
              type="date"
              required
              value={inVatDate}
              onChange={(e) => setInVatDate(e.target.value)}
              className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 mb-1">Supplier Name *</label>
            <input
              type="text"
              required
              value={inVatSupplierName}
              onChange={(e) => setInVatSupplierName(e.target.value)}
              placeholder="e.g. A&E Thread Lanka"
              className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 mb-1">Supplier TIN</label>
            <input
              type="text"
              value={inVatSupplierTin}
              onChange={(e) => setInVatSupplierTin(normalizeTin9(e.target.value))}
              placeholder="9 digits"
              className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 mb-1">Tax Inv No.</label>
            <input
              type="text"
              value={inVatInvNo}
              onChange={(e) => setInVatInvNo(e.target.value)}
              placeholder="e.g. 26DEC_AE_001"
              className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 mb-1">Value Excl. VAT (LKR) *</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={inVatExcl}
              onChange={(e) => setInVatExcl(e.target.value)}
              placeholder="e.g. 50000"
              className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 mb-1">VAT %</label>
            <input
              type="number"
              step="0.1"
              min="0"
              value={inVatRate}
              onChange={(e) => setInVatRate(e.target.value)}
              className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs font-mono text-center font-bold"
            />
          </div>
          <button
            type="submit"
            disabled={savingInputVat}
            className="p-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Input VAT</span>
          </button>
        </form>

        {monthInputVatList.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                <tr>
                  <th className="p-2.5">Date</th>
                  <th className="p-2.5">Supplier</th>
                  <th className="p-2.5">TIN</th>
                  <th className="p-2.5">Supplier Tax Inv #</th>
                  <th className="p-2.5 text-right">Excl. VAT</th>
                  <th className="p-2.5 text-right">Input VAT</th>
                  <th className="p-2.5 text-right">Total Incl. VAT</th>
                  <th className="p-2.5 text-center">Del</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthInputVatList.map((r) => (
                  <tr key={r.id}>
                    <td className="p-2.5 font-mono">{r.date}</td>
                    <td className="p-2.5 font-bold">{r.supplierName}</td>
                    <td className="p-2.5 font-mono">{r.supplierTin || '-'}</td>
                    <td className="p-2.5 font-mono">{r.taxInvoiceNo || '-'}</td>
                    <td className="p-2.5 text-right font-mono">{formatLkr(r.valueExclVatLkr)}</td>
                    <td className="p-2.5 text-right font-mono font-bold text-emerald-700">
                      {formatLkr(r.vatAmountLkr)}
                    </td>
                    <td className="p-2.5 text-right font-mono">{formatLkr(r.totalInclVatLkr)}</td>
                    <td className="p-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => handleDeleteInputVat(r.id)}
                        className="text-rose-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
