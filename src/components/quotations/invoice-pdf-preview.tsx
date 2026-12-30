'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  History,
  Loader2,
  Lock,
  Printer,
  Send,
  Unlock,
  X,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BillingInvoice, BillingPaymentRecord, BillingQuote } from '@/actions/billing';
import {
  GazetteTaxInvoicePreview,
  downloadGazetteTaxInvoicePdf,
} from './gazette-tax-invoice-sheet';

export interface NewInvoicePaymentInput {
  amount: number;
  date: string;
  method: string;
  reference: string;
  note: string;
  exchangeRateLkr?: number;
}

interface DocumentPreviewModalProps {
  doc:
    | { kind: 'INVOICE'; data: BillingInvoice }
    | { kind: 'QUOTE'; data: BillingQuote }
    | null;
  inline?: boolean;
  isPaidLocked?: boolean;
  isEditApproved?: boolean;
  isSuperAdmin?: boolean;
  onClose: () => void;
  onEdit: () => void;
  onConvertToInvoice?: (quote: BillingQuote) => void;
  onRecordPayment?: (invoice: BillingInvoice, payment: NewInvoicePaymentInput) => void;
  onVoidPayment?: (invoice: BillingInvoice, paymentId: string, reason: string) => void;
  onMarkAsSent?: (invoice: BillingInvoice) => void;
}

function formatMoney(val: number, currency = 'LKR'): string {
  return `${currency} ${Number(val || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function loadImageAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export function DocumentPreviewModal({
  doc,
  inline = false,
  isPaidLocked = false,
  isEditApproved = false,
  isSuperAdmin = false,
  onClose,
  onEdit,
  onConvertToInvoice,
  onRecordPayment,
  onVoidPayment,
  onMarkAsSent,
}: DocumentPreviewModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const printAreaRef = useRef<HTMLDivElement>(null);

  const todayIso = new Date().toISOString().slice(0, 10);
  const [paymentInput, setPaymentInput] = useState('');
  const [payDate, setPayDate] = useState(todayIso);
  const [payMethod, setPayMethod] = useState('Cash');
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');
  const [payExchangeRate, setPayExchangeRate] = useState('300');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [pendingPayment, setPendingPayment] = useState<
    (NewInvoicePaymentInput & { label?: string }) | null
  >(null);
  const [voidTarget, setVoidTarget] = useState<BillingPaymentRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [showPaymentBox, setShowPaymentBox] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

  useEffect(() => {
    setShowPaymentBox(false);
    setPendingPayment(null);
    setVoidTarget(null);
    setVoidReason('');
    setPaymentError(null);
    if (doc && doc.kind === 'INVOICE') {
      setPaymentInput(String(doc.data.balanceDue > 0 ? doc.data.balanceDue : 0));
      setPayDate(new Date().toISOString().slice(0, 10));
      setPayMethod(doc.data.paymentMethod || 'Cash');
      setPayRef('');
      setPayNote('');
      const invCur = doc.data.currency || doc.data.lineItems[0]?.currency || 'LKR';
      if (invCur !== 'LKR' && typeof window !== 'undefined') {
        try {
          const savedFx = JSON.parse(
            window.localStorage.getItem('dinusha_fx_rates_v3') || '{}'
          ) as { usd?: number; eur?: number; gbp?: number };
          const defRate =
            invCur === 'USD'
              ? savedFx.usd || 300
              : invCur === 'EUR'
              ? savedFx.eur || 330
              : savedFx.gbp || 385;
          setPayExchangeRate(String(defRate));
        } catch {
          setPayExchangeRate(invCur === 'USD' ? '300' : invCur === 'EUR' ? '330' : '385');
        }
      }
    }
    if (inline) return;
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (doc && !dlg.open) {
      dlg.showModal();
    } else if (!doc && dlg.open) {
      dlg.close();
    }
  }, [doc, inline]);

  if (!doc) return null;

  const isInvoice = doc.kind === 'INVOICE';
  const inv = isInvoice ? doc.data : null;
  const qt = !isInvoice ? doc.data : null;
  const item = doc.data;
  const docCurrency = item.currency || item.lineItems[0]?.currency || 'LKR';
  const formatCurrency = (val: number) => formatMoney(val, docCurrency);

  const paymentRecords: BillingPaymentRecord[] =
    isInvoice && inv
      ? inv.paymentHistory && inv.paymentHistory.length > 0
        ? inv.paymentHistory
        : inv.amountPaid > 0
        ? [
            {
              id: 'legacy-pmt-1',
              date: inv.invoiceDate || '—',
              recordedAt: inv.createdAt || '',
              amount: inv.amountPaid,
              method: inv.paymentMethod || 'Recorded Payment',
              reference: inv.paymentReference || '',
              note: 'Previously recorded payment',
            },
          ]
        : []
      : [];

  const isTaxDoc =
    Boolean(item.isTaxInvoice) ||
    item.lineItems.some((l) => (Number(l.taxPercent) || 0) > 0);

  const docNumber = isInvoice ? inv!.invoiceNumber : qt!.quoteNumber;
  const docDate = isInvoice ? inv!.invoiceDate : qt!.quoteDate;
  const secondaryDateLabel = isInvoice ? 'Due Date' : 'Expiry Date';
  const secondaryDate = isInvoice ? inv!.dueDate : qt!.expiryDate || '—';
  const refLabel = isInvoice ? 'Order / Style #' : 'Reference #';
  const refValue = isInvoice ? inv!.orderNumber || '—' : qt!.referenceNumber || '—';

  const baseSubTotal = item.lineItems.reduce(
    (s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0),
    0
  );
  const computedTaxTotal =
    item.taxTotal ??
    item.lineItems.reduce(
      (s, l) =>
        s + ((Number(l.qty) || 0) * (Number(l.rate) || 0) * (Number(l.taxPercent) || 0)) / 100,
      0
    );

  const discountAmt =
    item.discountType === 'PERCENT'
      ? (baseSubTotal * (Number(item.discountValue) || 0)) / 100
      : Number(item.discountValue) || 0;

  const handleDownloadPdf = async () => {
    setIsDownloadingPdf(true);
    try {
      const logoDataUrl = await loadImageAsDataUrl('/images/dinusha-logo.jpg');
      if (isInvoice && isTaxDoc && inv) {
        downloadGazetteTaxInvoicePdf(inv, logoDataUrl);
        return;
      }

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const marginX = 14;
      let cursorY = 14;

      // Logo (optional, never blocks PDF download)
      if (logoDataUrl) {
        try {
          pdf.addImage(logoDataUrl, 'JPEG', marginX, cursorY, 17, 17);
        } catch {
          // ignore logo format fallback
        }
      }

      const textStartX = logoDataUrl ? marginX + 21 : marginX;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(16);
      pdf.setTextColor(0, 26, 61);
      pdf.text('DINUSHA EMBROIDERY', textStartX, cursorY + 5);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.setTextColor(71, 85, 105);
      pdf.text(
        '177/5 New Kandy Rd, Weliweriya, Sri Lanka',
        textStartX,
        cursorY + 10
      );
      pdf.text(
        'Tel: (+94) 77 774 8849  |  Email: dinushaemb@gmail.com',
        textStartX,
        cursorY + 14.5
      );
      if (item.supplierTaxNo) {
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(0, 45, 98);
        pdf.text(`TIN / VAT Reg. No: ${item.supplierTaxNo}`, textStartX, cursorY + 19);
      }

      // Document Title & Number (Top Right)
      const titleText = isInvoice ? (isTaxDoc ? 'TAX INVOICE' : 'INVOICE') : 'QUOTATION';
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(20);
      pdf.setTextColor(0, 45, 98);
      pdf.text(titleText, pageW - marginX, cursorY + 6, { align: 'right' });

      pdf.setFontSize(10.5);
      pdf.setTextColor(15, 23, 42);
      pdf.text(`# ${docNumber}`, pageW - marginX, cursorY + 12, { align: 'right' });

      if (isInvoice && inv) {
        const statusText =
          inv.balanceDue <= 0
            ? 'PAID IN FULL'
            : inv.amountPaid > 0
            ? 'PARTIALLY PAID'
            : inv.status;
        pdf.setFontSize(8.5);
        pdf.setTextColor(inv.balanceDue <= 0 ? 5 : 180, inv.balanceDue <= 0 ? 150 : 83, 9);
        pdf.text(statusText, pageW - marginX, cursorY + 17, { align: 'right' });
      }

      cursorY += item.supplierTaxNo ? 24 : 21;
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.7);
      pdf.line(marginX, cursorY, pageW - marginX, cursorY);
      cursorY += 7;

      // Bill To (Left) & Meta Box (Right)
      const leftStartY = cursorY;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(isInvoice ? 'BILL TO' : 'PREPARED FOR', marginX, cursorY);
      cursorY += 5;

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(15, 23, 42);
      pdf.text(item.customerName || '-', marginX, cursorY);
      cursorY += 4.8;

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.8);
      pdf.setTextColor(71, 85, 105);
      if (item.companyName && item.companyName !== item.customerName) {
        pdf.setFont('helvetica', 'bold');
        pdf.text(item.companyName, marginX, cursorY);
        pdf.setFont('helvetica', 'normal');
        cursorY += 4.3;
      }
      if (item.billingAddress) {
        const addrLines = pdf.splitTextToSize(item.billingAddress, 92);
        pdf.text(addrLines, marginX, cursorY);
        cursorY += addrLines.length * 4;
      }
      if (item.customerPhone || item.customerEmail) {
        const contactStr = [
          item.customerPhone ? `Tel: ${item.customerPhone}` : '',
          item.customerEmail || '',
        ]
          .filter(Boolean)
          .join('  |  ');
        pdf.text(contactStr, marginX, cursorY);
        cursorY += 4.2;
      }
      if (item.customerTaxNo) {
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(15, 23, 42);
        pdf.text(`Customer TIN / VAT No: ${item.customerTaxNo}`, marginX, cursorY);
        cursorY += 4.2;
      }
      if (item.subject) {
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(28, 57, 187);
        const subjLines = pdf.splitTextToSize(`Subject: ${item.subject}`, 95);
        pdf.text(subjLines, marginX, cursorY + 1);
        cursorY += subjLines.length * 4 + 1;
      }

      // Meta Card (Right Side)
      const metaBoxW = 76;
      const metaBoxX = pageW - marginX - metaBoxW;
      const metaRows: Array<[string, string, boolean?]> = [
        [isInvoice ? 'Invoice Date:' : 'Quote Date:', docDate],
        [`${secondaryDateLabel}:`, secondaryDate],
      ];
      if (isInvoice && inv?.paymentTerms) {
        metaRows.push(['Terms:', inv.paymentTerms]);
      }
      metaRows.push([`${refLabel}:`, refValue]);
      if (isInvoice && inv) {
        metaRows.push(['Balance Due:', formatCurrency(inv.balanceDue), true]);
      }

      const metaBoxH = metaRows.length * 5.6 + 6;
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.3);
      pdf.roundedRect(metaBoxX, leftStartY - 2, metaBoxW, metaBoxH, 2.5, 2.5, 'FD');

      let metaY = leftStartY + 3.2;
      metaRows.forEach(([lbl, val, isBoldAccent]) => {
        pdf.setFont('helvetica', isBoldAccent ? 'bold' : 'normal');
        pdf.setFontSize(8.5);
        pdf.setTextColor(isBoldAccent ? 15 : 100, isBoldAccent ? 23 : 116, isBoldAccent ? 42 : 139);
        pdf.text(lbl, metaBoxX + 3.5, metaY);

        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(isBoldAccent ? 0 : 15, isBoldAccent ? 45 : 23, isBoldAccent ? 98 : 42);
        pdf.text(String(val), metaBoxX + metaBoxW - 3.5, metaY, { align: 'right' });
        metaY += 5.5;
      });

      const tableStartY = Math.max(cursorY, leftStartY + metaBoxH) + 6;

      // Line Items Table
      const tableHead = isTaxDoc
        ? [['#', 'Item & Description', 'Qty', `Rate (${docCurrency})`, 'Tax', `Amount (${docCurrency})`]]
        : [['#', 'Item & Description', 'Qty', `Rate (${docCurrency})`, `Amount (${docCurrency})`]];

      const tableBody = item.lineItems.map((line, idx) => {
        const lineBase = (Number(line.qty) || 0) * (Number(line.rate) || 0);
        const lineTaxAmt = (lineBase * (Number(line.taxPercent) || 0)) / 100;
        const itemLabel = [
          line.styleCode ? `[${line.styleCode}] ${line.itemName}` : line.itemName,
          line.description || '',
        ]
          .filter(Boolean)
          .join('\n');
        const qtyStr = `${Number(line.qty).toLocaleString()} ${line.unit || 'pcs'}`;
        const rateStr = Number(line.rate).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const amtStr = Number(line.amount).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        if (isTaxDoc) {
          const taxStr =
            Number(line.taxPercent) > 0
              ? `${line.taxPercent}% (${lineTaxAmt.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })})`
              : '0%';
          return [String(idx + 1), itemLabel, qtyStr, rateStr, taxStr, amtStr];
        }
        return [String(idx + 1), itemLabel, qtyStr, rateStr, amtStr];
      });

      autoTable(pdf, {
        startY: tableStartY,
        margin: { left: marginX, right: marginX },
        head: tableHead,
        body: tableBody,
        theme: 'grid',
        headStyles: {
          fillColor: [0, 26, 61],
          textColor: [255, 255, 255],
          fontSize: 8.5,
          fontStyle: 'bold',
          halign: 'left',
        },
        bodyStyles: {
          fontSize: 8.5,
          textColor: [15, 23, 42],
          cellPadding: 3,
        },
        columnStyles: isTaxDoc
          ? {
              0: { cellWidth: 9, halign: 'center' },
              2: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
              3: { cellWidth: 26, halign: 'right' },
              4: { cellWidth: 25, halign: 'right' },
              5: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
            }
          : {
              0: { cellWidth: 10, halign: 'center' },
              2: { cellWidth: 24, halign: 'center', fontStyle: 'bold' },
              3: { cellWidth: 30, halign: 'right' },
              4: { cellWidth: 34, halign: 'right', fontStyle: 'bold' },
            },
      });

      const lastTableY =
        (pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ||
        tableStartY + 24;

      let totalsStartY = lastTableY + 8;
      if (totalsStartY > 235) {
        pdf.addPage();
        totalsStartY = 20;
      }

      // Left: Customer Notes & Terms
      let notesY = totalsStartY;
      if (item.customerNotes) {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8);
        pdf.setTextColor(100, 116, 139);
        pdf.text('CUSTOMER NOTES', marginX, notesY);
        notesY += 4;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.2);
        pdf.setTextColor(71, 85, 105);
        const noteLines = pdf.splitTextToSize(item.customerNotes, 94);
        pdf.text(noteLines, marginX, notesY);
        notesY += noteLines.length * 3.8 + 4;
      }
      if (item.termsAndConditions) {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8);
        pdf.setTextColor(100, 116, 139);
        pdf.text('TERMS & CONDITIONS', marginX, notesY);
        notesY += 4;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.8);
        pdf.setTextColor(71, 85, 105);
        const termLines = pdf.splitTextToSize(item.termsAndConditions, 94);
        pdf.text(termLines, marginX, notesY);
        notesY += termLines.length * 3.6 + 2;
      }

      // Right: Totals Summary Box
      const sumBoxW = 78;
      const sumBoxX = pageW - marginX - sumBoxW;
      const summaryLines: Array<{ label: string; value: string; bold?: boolean; color?: [number, number, number] }> = [
        { label: 'Sub Total', value: formatCurrency(baseSubTotal) },
      ];
      if (isTaxDoc) {
        summaryLines.push({ label: 'Tax (VAT / SSCL)', value: `+ ${formatCurrency(computedTaxTotal)}` });
      }
      if (discountAmt > 0) {
        summaryLines.push({
          label: `Discount ${item.discountType === 'PERCENT' ? `(${item.discountValue}%)` : ''}`,
          value: `- ${formatCurrency(discountAmt)}`,
          color: [225, 29, 72],
        });
      }
      if (item.shippingCharges > 0) {
        summaryLines.push({ label: 'Shipping Charges', value: formatCurrency(item.shippingCharges) });
      }
      if (item.adjustmentAmount !== 0) {
        summaryLines.push({
          label: item.adjustmentLabel || 'Adjustment',
          value: formatCurrency(item.adjustmentAmount),
        });
      }
      summaryLines.push({
        label: `Total (${docCurrency})`,
        value: formatCurrency(item.totalAmount),
        bold: true,
        color: [0, 26, 61],
      });
      if (isInvoice && inv) {
        summaryLines.push({
          label: `Payments Received${inv.paymentMethod ? ` (${inv.paymentMethod})` : ''}`,
          value: `(-) ${formatCurrency(inv.amountPaid)}`,
          color: [4, 120, 87],
        });
        summaryLines.push({
          label: `Balance Due (${docCurrency})`,
          value: formatCurrency(inv.balanceDue),
          bold: true,
          color: [190, 18, 60],
        });
      }

      const sumBoxH = summaryLines.length * 6.2 + 6;
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(226, 232, 240);
      pdf.roundedRect(sumBoxX, totalsStartY - 3, sumBoxW, sumBoxH, 2.5, 2.5, 'FD');

      let sumY = totalsStartY + 2.5;
      summaryLines.forEach((row) => {
        pdf.setFont('helvetica', row.bold ? 'bold' : 'normal');
        pdf.setFontSize(row.bold ? 9.5 : 8.5);
        pdf.setTextColor(...(row.color || [71, 85, 105]));
        pdf.text(row.label, sumBoxX + 3.5, sumY);

        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(...(row.color || [15, 23, 42]));
        pdf.text(row.value, sumBoxX + sumBoxW - 3.5, sumY, { align: 'right' });
        sumY += 6.2;
      });

      // Optional Payment History Table in PDF (when installments exist)
      let afterSummaryY = Math.max(notesY, totalsStartY + sumBoxH) + 6;
      if (isInvoice && paymentRecords.length > 0) {
        if (afterSummaryY > 235) {
          pdf.addPage();
          afterSummaryY = 20;
        }
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.5);
        pdf.setTextColor(4, 120, 87);
        pdf.text(
          `PAYMENT HISTORY (${paymentRecords.length} ${
            paymentRecords.length === 1 ? 'PAYMENT' : 'PAYMENTS'
          } RECORDED)`,
          marginX,
          afterSummaryY
        );

        autoTable(pdf, {
          startY: afterSummaryY + 2.5,
          margin: { left: marginX, right: marginX },
          head: [['#', 'Date', 'Method', 'Reference / Note', `Amount (${docCurrency})`]],
          body: paymentRecords.map((p, idx) => [
            String(idx + 1),
            p.date || '—',
            p.method || 'Cash',
            [p.reference, p.note].filter(Boolean).join(' — ') || '—',
            formatCurrency(p.amount),
          ]),
          theme: 'grid',
          styles: {
            font: 'helvetica',
            fontSize: 8,
            cellPadding: 2,
            textColor: [30, 41, 59],
            lineColor: [209, 250, 229],
            lineWidth: 0.2,
          },
          headStyles: {
            fillColor: [6, 95, 70],
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            fontSize: 7.5,
          },
          columnStyles: {
            0: { cellWidth: 9, halign: 'center' },
            1: { cellWidth: 24 },
            2: { cellWidth: 28, fontStyle: 'bold' },
            4: { cellWidth: 34, halign: 'right', fontStyle: 'bold' },
          },
        });

        afterSummaryY =
          ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ||
            afterSummaryY + 18) + 8;
      }

      // Signature Footer — anchored to bottom of the A4 page
      const pageH = pdf.internal.pageSize.getHeight();
      if (afterSummaryY > pageH - 26) {
        pdf.addPage();
      }
      const safeFooterY = pageH - 16;
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.3);
      pdf.line(marginX, safeFooterY - 8, pageW - marginX, safeFooterY - 8);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.5);
      pdf.setTextColor(51, 65, 85);
      pdf.text('Thank you for your business!', marginX, safeFooterY - 2);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text('Dinusha Embroidery  •  Weliweriya, Sri Lanka', marginX, safeFooterY + 2.5);

      pdf.setDrawColor(148, 163, 184);
      pdf.line(pageW - marginX - 48, safeFooterY - 1, pageW - marginX, safeFooterY - 1);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.5);
      pdf.setTextColor(51, 65, 85);
      pdf.text('Authorized Signature', pageW - marginX - 24, safeFooterY + 3.5, { align: 'center' });

      const safeFileName = `${docNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      pdf.save(safeFileName);
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handlePrintDocument = () => {
    if (!printAreaRef.current) return;
    const htmlContent = printAreaRef.current.innerHTML;
    const win = window.open('', '_blank', 'width=960,height=800');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${docNumber} - Dinusha Embroidery</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: 'Inter', system-ui, -apple-system, sans-serif; }
    .font-serif { font-family: 'Times New Roman', Times, Georgia, serif; }
  </style>
</head>
<body class="m-0 p-0 bg-white">
  ${htmlContent}
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 350);
    };
  </script>
</body>
</html>`);
    win.document.close();
  };

  const requestPaymentConfirmation = (rawAmount: number, label?: string) => {
    if (!inv || !onRecordPayment) return;
    setPaymentError(null);
    const cleanedAmount = Math.round((Number(rawAmount) || 0) * 100) / 100;
    if (cleanedAmount <= 0) {
      setPaymentError('Please enter a valid payment amount greater than 0.');
      return;
    }
    if (cleanedAmount > inv.balanceDue + 0.01) {
      setPaymentError(
        `Payment amount cannot exceed Balance Due (${formatCurrency(inv.balanceDue)}).`
      );
      return;
    }
    const clampedAmount = Math.min(inv.balanceDue, cleanedAmount);
    const parsedRate =
      docCurrency !== 'LKR' && parseFloat(payExchangeRate) > 0
        ? Math.round(parseFloat(payExchangeRate) * 100) / 100
        : undefined;
    setPendingPayment({
      amount: Math.round(clampedAmount * 100) / 100,
      date: payDate || new Date().toISOString().slice(0, 10),
      method: payMethod || 'Cash',
      reference: payRef.trim(),
      note: payNote.trim(),
      exchangeRateLkr: parsedRate,
      label,
    });
  };

  const handleConfirmPayment = () => {
    if (!inv || !onRecordPayment || !pendingPayment) return;
    onRecordPayment(inv, {
      amount: pendingPayment.amount,
      date: pendingPayment.date,
      method: pendingPayment.method,
      reference: pendingPayment.reference,
      note: pendingPayment.note,
      exchangeRateLkr: pendingPayment.exchangeRateLkr,
    });
    setPendingPayment(null);
    setShowPaymentBox(false);
    setPayRef('');
    setPayNote('');
    setPaymentError(null);
  };

  const content = (
      <div className={inline ? 'flex flex-col' : 'flex flex-col overflow-hidden max-h-[92vh]'}>
        {/* TOP ACTION BAR */}
        <div className="shrink-0 bg-[#001a3d] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-2 py-0.5 rounded-lg bg-white/10 text-[10px] font-black tracking-wider uppercase text-blue-200 shrink-0">
              {isInvoice ? (isTaxDoc ? 'Tax Invoice' : 'Invoice') : 'Quote'}
            </span>
            <h2 id="doc-preview-title" className="text-sm sm:text-base font-black tracking-tight truncate">
              {docNumber} — {item.customerName}
            </h2>
            {isInvoice && inv && !isPaidLocked && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase shrink-0 ${
                  inv.status === 'SENT'
                    ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                    : inv.status === 'PARTIAL'
                    ? 'bg-blue-500/25 text-blue-200 border border-blue-400/40'
                    : 'bg-white/10 text-slate-300 border border-white/15'
                }`}
              >
                {inv.status}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isInvoice && inv && onMarkAsSent && inv.status === 'DRAFT' && !isPaidLocked && (
              <button
                type="button"
                onClick={() => onMarkAsSent(inv)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black transition cursor-pointer shadow-xs"
              >
                <Send className="w-3.5 h-3.5" />
                Mark as Sent
              </button>
            )}

            {isInvoice && onRecordPayment && inv!.balanceDue > 0 && (
              <button
                type="button"
                onClick={() => setShowPaymentBox((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                Record Payment
              </button>
            )}

            {!isInvoice && onConvertToInvoice && qt && (
              <button
                type="button"
                onClick={() => onConvertToInvoice(qt)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
              >
                Convert to Invoice <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onEdit}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                isInvoice && isPaidLocked && !isEditApproved
                  ? 'bg-amber-500/25 hover:bg-amber-500/35 text-amber-200 border border-amber-400/40'
                  : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              {isInvoice && isPaidLocked && !isEditApproved ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  Locked
                </>
              ) : isInvoice && isEditApproved ? (
                <>
                  <Unlock className="w-3.5 h-3.5 text-emerald-300" />
                  Edit
                </>
              ) : (
                <>
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold shadow-xs transition cursor-pointer disabled:opacity-60"
            >
              {isDownloadingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {isDownloadingPdf ? 'Generating...' : 'Download PDF'}
            </button>

            <button
              type="button"
              onClick={handlePrintDocument}
              title="Print Document"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>

            <button
              type="button"
              aria-label="Close document preview"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-600 text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* RECORD PAYMENT DRAWER (FOR INVOICES — SUPPORTS MULTIPLE PARTIAL INSTALLMENTS) */}
        {isInvoice && showPaymentBox && inv && (
          <div className="shrink-0 bg-emerald-950 text-white px-5 py-4 border-b border-emerald-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold text-emerald-300 uppercase tracking-wider flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5" />
                  Record Customer Payment — {inv.invoiceNumber} (Installment #{paymentRecords.length + 1})
                </p>
                <p className="text-[11px] text-emerald-100/85 mt-0.5">
                  Total: <span className="font-bold text-white">{formatCurrency(inv.totalAmount)}</span> •
                  Paid So Far:{' '}
                  <span className="font-bold text-emerald-300">
                    {formatCurrency(inv.amountPaid)} ({paymentRecords.length}{' '}
                    {paymentRecords.length === 1 ? 'payment' : 'payments'})
                  </span>{' '}
                  • Balance Due:{' '}
                  <span className="font-black text-amber-300">{formatCurrency(inv.balanceDue)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPaymentBox(false)}
                className="text-[11px] font-bold text-emerald-200 hover:text-white underline cursor-pointer"
              >
                Hide
              </button>
            </div>

            {/* INPUTS ROW: DATE, METHOD, REF, NOTE, AMOUNT */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <div>
                <label className="block text-[10px] font-bold uppercase text-emerald-300/90 mb-1">
                  Payment Date *
                </label>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-bold outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-emerald-300/90 mb-1">
                  Payment Method *
                </label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-bold outline-none cursor-pointer"
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Draft">Bank Draft</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Card / Online">Card / Online</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-emerald-300/90 mb-1">
                  Cheque # / Bank Ref
                </label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="e.g. BOC-8821 / Chq #45"
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-semibold outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-emerald-300/90 mb-1">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="e.g. 1st Advance / Part Pmt"
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-semibold outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-emerald-300/90 mb-1">
                  Amount ({docCurrency}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={inv.balanceDue}
                  value={paymentInput}
                  onChange={(e) => {
                    setPaymentError(null);
                    setPaymentInput(e.target.value);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-black outline-none"
                  placeholder={`Amount ${docCurrency}`}
                />
              </div>
              {docCurrency !== 'LKR' && (
                <div>
                  <label className="block text-[10px] font-bold uppercase text-amber-300 mb-1">
                    Bank Rate (1 {docCurrency} = LKR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={payExchangeRate}
                    onChange={(e) => setPayExchangeRate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-amber-50 text-slate-900 text-xs font-black outline-none border border-amber-300"
                    placeholder="e.g. 298.50"
                  />
                </div>
              )}
            </div>

            {paymentError && (
              <div className="px-3 py-1.5 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-200 text-xs font-bold">
                {paymentError}
              </div>
            )}

            {/* QUICK ACTION BUTTONS — ALL OPEN CONFIRMATION POPUP FIRST */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {inv.amountPaid === 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      requestPaymentConfirmation(inv.totalAmount * 0.5, '50% Advance Payment')
                    }
                    className="px-3 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-emerald-100 text-xs font-bold border border-emerald-600 cursor-pointer"
                  >
                    + 50% Advance ({formatCurrency(inv.totalAmount * 0.5)})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    requestPaymentConfirmation(inv.balanceDue, 'Full Balance Settlement')
                  }
                  className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold border border-emerald-500/60 cursor-pointer"
                >
                  Pay Full Remaining Balance ({formatCurrency(inv.balanceDue)})
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  requestPaymentConfirmation(parseFloat(paymentInput) || 0, 'Installment Payment')
                }
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-black shadow-xs cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Record Entered Amount ({formatCurrency(parseFloat(paymentInput) || 0)})
              </button>
            </div>
          </div>
        )}

        {/* DOCUMENT SHEET (NO NESTED SCROLLBAR WHEN INLINE) */}
        <div className={inline ? 'p-3 sm:p-4' : 'flex-1 min-h-0 overflow-y-auto p-4 sm:p-6'}>
          <div
            ref={printAreaRef}
            className={`bg-white w-full mx-auto h-fit border border-slate-200 text-slate-800 ${
              isInvoice && isTaxDoc
                ? inline
                  ? 'max-w-[760px] rounded-xl shadow-md'
                  : 'max-w-[794px] rounded-2xl shadow-lg'
                : inline
                ? 'max-w-[760px] rounded-xl shadow-md p-4 sm:p-5'
                : 'max-w-[840px] rounded-2xl shadow-lg p-6 sm:p-8 print:p-0 print:border-0 print:shadow-none'
            }`}
          >
            {isInvoice && isTaxDoc && inv ? (
              <GazetteTaxInvoicePreview inv={inv} inline={inline} />
            ) : (
              <div
                className={`${
                  inline ? 'min-h-[680px]' : 'min-h-[1035px] print:min-h-[268mm]'
                } flex flex-col justify-between gap-6`}
              >
                <div className={inline ? 'space-y-3.5' : 'space-y-6'}>
            {/* LETTERHEAD */}
            <div
              className={`flex flex-col sm:flex-row sm:items-start justify-between border-b-2 border-slate-900 ${
                inline ? 'gap-3 pb-3' : 'gap-6 pb-6'
              }`}
            >
              <div className={`flex items-center ${inline ? 'gap-3' : 'gap-4'}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/dinusha-logo.jpg"
                  alt="Dinusha Embroidery Logo"
                  className={`rounded-full object-cover border-2 border-[#002d62] shrink-0 ${
                    inline ? 'w-11 h-11' : 'w-16 h-16'
                  }`}
                />
                <div>
                  <h1
                    className={`font-black tracking-tight text-[#001a3d] uppercase leading-tight ${
                      inline ? 'text-base' : 'text-xl'
                    }`}
                  >
                    Dinusha Embroidery
                  </h1>
                  <p className={`text-slate-600 ${inline ? 'text-[10.5px] mt-0.5' : 'text-[11.5px] mt-1'}`}>
                    177/5 New Kandy Rd, Weliweriya, Sri Lanka
                  </p>
                  <p className={`text-slate-500 ${inline ? 'text-[10px]' : 'text-[11px]'}`}>
                    Tel: (+94) 77 774 8849 • Email: dinushaemb@gmail.com
                  </p>
                  {item.supplierTaxNo && (
                    <p
                      className={`font-bold text-[#002d62] mt-0.5 ${
                        inline ? 'text-[10px]' : 'text-[11px]'
                      }`}
                    >
                      TIN / VAT Reg. No: {item.supplierTaxNo}
                    </p>
                  )}
                </div>
              </div>

              <div className="sm:text-right shrink-0">
                <span
                  className={`inline-block font-black tracking-tight text-[#002d62] uppercase leading-none ${
                    inline ? 'text-xl' : 'text-2xl sm:text-3xl'
                  }`}
                >
                  {isInvoice ? (isTaxDoc ? 'TAX INVOICE' : 'INVOICE') : 'QUOTATION'}
                </span>
                <p className={`font-black text-slate-900 mt-0.5 ${inline ? 'text-xs' : 'text-sm'}`}>
                  # {docNumber}
                </p>
                {isInvoice && inv && (
                  <div className={inline ? 'mt-1' : 'mt-2'}>
                    <span
                      className={`inline-block rounded-full font-extrabold uppercase ${
                        inline ? 'px-2.5 py-0.5 text-[10px]' : 'px-3 py-0.5 text-[11px]'
                      } ${
                        inv.balanceDue <= 0
                          ? 'bg-emerald-100 text-emerald-800'
                          : inv.amountPaid > 0
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {inv.balanceDue <= 0
                        ? 'PAID IN FULL'
                        : inv.amountPaid > 0
                        ? 'PARTIALLY PAID'
                        : inv.status}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* BILL TO & DOCUMENT META */}
            <div className={`grid grid-cols-1 sm:grid-cols-2 justify-between ${inline ? 'gap-3' : 'gap-6'}`}>
              <div className="space-y-0.5">
                <p className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400">
                  {isInvoice ? 'Bill To' : 'Prepared For'}
                </p>
                <p className={`font-black text-slate-900 ${inline ? 'text-sm' : 'text-base'}`}>
                  {item.customerName}
                </p>
                {item.companyName && item.companyName !== item.customerName && (
                  <p className={`font-bold text-slate-700 ${inline ? 'text-[11px]' : 'text-xs'}`}>
                    {item.companyName}
                  </p>
                )}
                {item.billingAddress && (
                  <p
                    className={`text-slate-600 whitespace-pre-line leading-snug ${
                      inline ? 'text-[11px]' : 'text-xs'
                    }`}
                  >
                    {item.billingAddress}
                  </p>
                )}
                {(item.customerPhone || item.customerEmail) && (
                  <p className={`text-slate-500 ${inline ? 'text-[10px]' : 'text-[11px]'}`}>
                    {item.customerPhone ? `Tel: ${item.customerPhone}` : ''}
                    {item.customerPhone && item.customerEmail ? ' • ' : ''}
                    {item.customerEmail ? item.customerEmail : ''}
                  </p>
                )}
                {item.customerTaxNo && (
                  <p className={`font-bold text-slate-800 pt-0.5 ${inline ? 'text-[11px]' : 'text-xs'}`}>
                    Customer TIN / VAT No: {item.customerTaxNo}
                  </p>
                )}
                {item.subject && (
                  <p className={`font-semibold text-[#1c39bb] pt-0.5 ${inline ? 'text-[11px]' : 'text-xs'}`}>
                    Subject: {item.subject}
                  </p>
                )}
              </div>

              <div
                className={`bg-slate-50 rounded-xl border border-slate-200 ${
                  inline ? 'p-2.5 space-y-1 text-[11px]' : 'p-4 space-y-1.5 text-xs'
                }`}
              >
                <div className="flex justify-between">
                  <span className="text-slate-500 font-semibold">
                    {isInvoice ? 'Invoice Date:' : 'Quote Date:'}
                  </span>
                  <span className="font-bold text-slate-900">{docDate}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 font-semibold">{secondaryDateLabel}:</span>
                  <span className="font-bold text-slate-900">{secondaryDate}</span>
                </div>
                {isInvoice && inv?.paymentTerms && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-semibold">Terms:</span>
                    <span className="font-bold text-slate-800">{inv.paymentTerms}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500 font-semibold">{refLabel}</span>
                  <span className="font-bold text-slate-800">{refValue}</span>
                </div>
                {isInvoice && inv && (
                  <div className="flex justify-between pt-1 border-t border-slate-200">
                    <span className="text-slate-700 font-extrabold">Balance Due:</span>
                    <span className="font-black text-[#002d62]">{formatCurrency(inv.balanceDue)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* CLEAN ZOHO-STYLE LINE ITEMS TABLE */}
            <div className="rounded-xl border border-slate-300 overflow-x-auto">
              <table className={`w-full text-left border-collapse ${inline ? 'text-[11px]' : 'text-xs'}`}>
                <thead className="bg-[#001a3d] text-white uppercase text-[9.5px] font-bold">
                  <tr>
                    <th className={inline ? 'px-2.5 py-2 w-8' : 'p-3 w-10'}>#</th>
                    <th className={inline ? 'px-2.5 py-2' : 'p-3'}>Item &amp; Description</th>
                    <th className={inline ? 'px-2.5 py-2 text-center w-24' : 'p-3 text-center w-28'}>Qty</th>
                    <th className={inline ? 'px-2.5 py-2 text-right w-28' : 'p-3 text-right w-32'}>
                      Rate ({docCurrency})
                    </th>
                    {isTaxDoc && (
                      <th className={inline ? 'px-2.5 py-2 text-right w-24' : 'p-3 text-right w-28'}>Tax</th>
                    )}
                    <th className={inline ? 'px-2.5 py-2 text-right w-32' : 'p-3 text-right w-36'}>
                      Amount ({docCurrency})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {item.lineItems.map((line, idx) => {
                    const lineBase = (Number(line.qty) || 0) * (Number(line.rate) || 0);
                    const lineTaxAmt = (lineBase * (Number(line.taxPercent) || 0)) / 100;
                    const cellPad = inline ? 'px-2.5 py-2' : 'p-3';
                    return (
                      <tr key={line.id || idx} className="align-top">
                        <td className={`${cellPad} font-bold text-slate-400`}>{idx + 1}</td>
                        <td className={cellPad}>
                          <div className="flex items-center gap-1.5">
                            {line.styleCode && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 font-extrabold text-[9.5px]">
                                {line.styleCode}
                              </span>
                            )}
                            <span className="font-bold text-slate-900">{line.itemName}</span>
                          </div>
                          {line.description && (
                            <p className={`text-slate-500 mt-0.5 ${inline ? 'text-[10px]' : 'text-[11px]'}`}>
                              {line.description}
                            </p>
                          )}
                        </td>
                        <td className={`${cellPad} text-center font-black text-slate-900`}>
                          {Number(line.qty).toLocaleString()}{' '}
                          <span className="text-[9.5px] font-normal text-slate-500">{line.unit}</span>
                        </td>
                        <td className={`${cellPad} text-right font-mono text-slate-700`}>
                          {Number(line.rate).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        {isTaxDoc && (
                          <td className={`${cellPad} text-right font-mono text-slate-600`}>
                            {Number(line.taxPercent) > 0
                              ? `${line.taxPercent}% (${lineTaxAmt.toLocaleString(undefined, {
                                  minimumFractionDigits: 2,
                                })})`
                              : '0%'}
                          </td>
                        )}
                        <td className={`${cellPad} text-right font-black text-slate-900 tabular-nums`}>
                          {Number(line.amount).toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                          })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* TOTALS & NOTES */}
            <div className={`grid grid-cols-1 md:grid-cols-12 items-start ${inline ? 'gap-3' : 'gap-6'}`}>
              <div className={`md:col-span-7 ${inline ? 'space-y-2.5 text-[11px]' : 'space-y-4 text-xs'}`}>
                {item.customerNotes && (
                  <div>
                    <p className="text-[9.5px] font-extrabold uppercase text-slate-400 mb-0.5">
                      Customer Notes
                    </p>
                    <p className="text-slate-600 whitespace-pre-line">{item.customerNotes}</p>
                  </div>
                )}
                {item.termsAndConditions && (
                  <div>
                    <p className="text-[9.5px] font-extrabold uppercase text-slate-400 mb-0.5">
                      Terms &amp; Conditions
                    </p>
                    <p
                      className={`text-slate-600 whitespace-pre-line ${
                        inline ? 'text-[10px] leading-snug' : 'text-[11px] leading-relaxed'
                      }`}
                    >
                      {item.termsAndConditions}
                    </p>
                  </div>
                )}
              </div>

              <div
                className={`md:col-span-5 bg-slate-50 border border-slate-200 ${
                  inline ? 'rounded-xl p-3 space-y-1.5 text-[11px]' : 'rounded-2xl p-4 space-y-2 text-xs'
                }`}
              >
                <div className="flex justify-between text-slate-600">
                  <span className="font-semibold">Sub Total</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {formatCurrency(baseSubTotal)}
                  </span>
                </div>
                {isTaxDoc && (
                  <div className="flex justify-between text-slate-600">
                    <span className="font-semibold">Tax (VAT / SSCL)</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      + {formatCurrency(computedTaxTotal)}
                    </span>
                  </div>
                )}
                {discountAmt > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span className="font-semibold">
                      Discount {item.discountType === 'PERCENT' ? `(${item.discountValue}%)` : ''}
                    </span>
                    <span className="font-bold text-rose-600 tabular-nums">
                      - {formatCurrency(discountAmt)}
                    </span>
                  </div>
                )}
                {item.shippingCharges > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span className="font-semibold">Shipping / Delivery Charges</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {formatCurrency(item.shippingCharges)}
                    </span>
                  </div>
                )}
                {item.adjustmentAmount !== 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span className="font-semibold">{item.adjustmentLabel || 'Adjustment'}</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {formatCurrency(item.adjustmentAmount)}
                    </span>
                  </div>
                )}
                <div
                  className={`flex justify-between border-t border-slate-300 ${
                    inline ? 'pt-1.5 text-xs' : 'pt-2.5 text-sm'
                  }`}
                >
                  <span className="font-black text-slate-900">Total ({docCurrency})</span>
                  <span className="font-black text-[#001a3d] tabular-nums">
                    {formatCurrency(item.totalAmount)}
                  </span>
                </div>
                {isInvoice && inv && (
                  <>
                    <div className="flex justify-between text-emerald-700 pt-0.5">
                      <span className="font-bold">
                        Payments Received
                        {inv.paymentMethod ? ` (${inv.paymentMethod})` : ''}
                      </span>
                      <span className="font-bold tabular-nums">(-) {formatCurrency(inv.amountPaid)}</span>
                    </div>
                    {inv.paymentReference && (
                      <div className="flex justify-between text-[10px] text-slate-500">
                        <span>Payment Ref / Cheque #:</span>
                        <span className="font-semibold text-slate-700">{inv.paymentReference}</span>
                      </div>
                    )}
                    <div
                      className={`flex justify-between border-t border-slate-300 bg-white rounded-xl ${
                        inline ? 'pt-1.5 p-2 text-xs' : 'pt-2 p-2.5 text-sm'
                      }`}
                    >
                      <span className="font-black text-slate-900">Balance Due ({docCurrency})</span>
                      <span className="font-black text-rose-700 tabular-nums">
                        {formatCurrency(inv.balanceDue)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* PAYMENT HISTORY / INSTALLMENTS LEDGER */}
            {isInvoice && inv && paymentRecords.length > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 overflow-hidden">
                <div className="px-3 py-2 bg-emerald-900/5 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-900">
                    <History className="w-3.5 h-3.5 text-emerald-700" />
                    Payment History ({paymentRecords.length}{' '}
                    {paymentRecords.length === 1 ? 'Payment' : 'Payments'} Recorded)
                  </span>
                  <span className="text-[11px] font-black text-emerald-800 tabular-nums">
                    Total Paid: {formatCurrency(inv.amountPaid)}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className={`w-full text-left border-collapse ${inline ? 'text-[10.5px]' : 'text-xs'}`}>
                    <thead className="bg-emerald-100/60 text-emerald-900 uppercase text-[9px] font-extrabold">
                      <tr>
                        <th className="px-2.5 py-1.5 w-8">#</th>
                        <th className="px-2.5 py-1.5 w-28">Date</th>
                        <th className="px-2.5 py-1.5 w-32">Method</th>
                        <th className="px-2.5 py-1.5">Reference / Note</th>
                        <th className="px-2.5 py-1.5 text-right w-32">Amount ({docCurrency})</th>
                        {isSuperAdmin && onVoidPayment && (
                          <th className="px-2 py-1.5 text-center w-16">Action</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-emerald-100 bg-white/80">
                      {paymentRecords.map((pmt, idx) => (
                        <tr key={pmt.id || idx} className={pmt.voided ? 'opacity-55 bg-rose-50/40' : ''}>
                          <td className="px-2.5 py-1.5 font-bold text-slate-400">{idx + 1}</td>
                          <td className="px-2.5 py-1.5 font-semibold text-slate-700 whitespace-nowrap">
                            {pmt.date || '—'}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[9.5px]">
                              {pmt.method || 'Cash'}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-600">
                            {pmt.reference && (
                              <span className="font-semibold text-slate-800">{pmt.reference}</span>
                            )}
                            {pmt.reference && pmt.note ? ' — ' : ''}
                            {pmt.note && <span className="text-slate-500">{pmt.note}</span>}
                            {pmt.exchangeRateLkr && docCurrency !== 'LKR' && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold">
                                @ {pmt.exchangeRateLkr} LKR
                              </span>
                            )}
                            {pmt.voided && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-extrabold text-[9px]">
                                VOIDED{pmt.voidReason ? `: ${pmt.voidReason}` : ''}
                              </span>
                            )}
                            {!pmt.reference && !pmt.note && !pmt.exchangeRateLkr && !pmt.voided && (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td
                            className={`px-2.5 py-1.5 text-right font-black tabular-nums whitespace-nowrap ${
                              pmt.voided ? 'line-through text-rose-500' : 'text-emerald-700'
                            }`}
                          >
                            {formatCurrency(pmt.amount)}
                          </td>
                          {isSuperAdmin && onVoidPayment && (
                            <td className="px-2 py-1.5 text-center">
                              {!pmt.voided && !pmt.id.startsWith('legacy-') ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVoidReason('');
                                    setVoidTarget(pmt);
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[9px] font-extrabold cursor-pointer"
                                >
                                  Void
                                </button>
                              ) : (
                                <span className="text-slate-300 text-[9px]">—</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
                </div>

                {/* SIGNATURE FOOTER (Anchored at bottom of A4 sheet) */}
                <div
                  className={`border-t border-slate-200 flex justify-between items-end text-slate-500 break-inside-avoid ${
                    inline ? 'pt-4 text-[10px]' : 'pt-6 text-[11px]'
                  }`}
                >
                  <div>
                    <p className="font-bold text-slate-700">Thank you for your business!</p>
                    <p>Dinusha Embroidery • Weliweriya, Sri Lanka</p>
                  </div>
                  <div className="text-center">
                    <div className={`border-b border-slate-400 mb-1 ${inline ? 'w-36' : 'w-44'}`} />
                    <p className="font-bold text-slate-700">Authorized Signature</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* PAYMENT CONFIRMATION POPUP MODAL */}
        {isInvoice && inv && pendingPayment && (
          <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="confirm-payment-title"
              className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-800"
            >
              <div className="bg-[#001a3d] text-white px-5 py-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <h3 id="confirm-payment-title" className="text-sm font-black tracking-tight">
                      Confirm Customer Payment
                    </h3>
                    <p className="text-[11px] text-blue-200">
                      {inv.invoiceNumber} — {inv.customerName}
                    </p>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 text-[10px] font-extrabold uppercase">
                  Payment #{paymentRecords.length + 1}
                </span>
              </div>

              <div className="p-5 space-y-4">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" /> Payment Date
                    </span>
                    <span className="font-bold text-slate-900">{pendingPayment.date}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold">Payment Method</span>
                    <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-extrabold text-[11px]">
                      {pendingPayment.method}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold">Reference / Cheque #</span>
                    <span className="font-bold text-slate-800">
                      {pendingPayment.reference || '—'}
                    </span>
                  </div>
                  {pendingPayment.note && (
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-500 font-semibold shrink-0">Note</span>
                      <span className="font-semibold text-slate-700 text-right">
                        {pendingPayment.note}
                      </span>
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-emerald-900">This Payment Amount</span>
                    <span className="text-base font-black text-emerald-700 tabular-nums">
                      {formatCurrency(pendingPayment.amount)}
                    </span>
                  </div>
                  {pendingPayment.exchangeRateLkr && docCurrency !== 'LKR' && (
                    <div className="flex items-center justify-between text-[11px] text-amber-900 bg-amber-100/70 px-2.5 py-1 rounded-lg">
                      <span className="font-bold">
                        LKR Equiv. (@ {pendingPayment.exchangeRateLkr})
                      </span>
                      <span className="font-black tabular-nums">
                        {formatMoney(
                          pendingPayment.amount * pendingPayment.exchangeRateLkr,
                          'LKR'
                        )}
                      </span>
                    </div>
                  )}
                  <div className="border-t border-emerald-200 pt-2 space-y-1 text-[11px]">
                    <div className="flex justify-between text-slate-600">
                      <span>Previously Paid ({paymentRecords.length} pmts)</span>
                      <span className="font-bold tabular-nums">{formatCurrency(inv.amountPaid)}</span>
                    </div>
                    <div className="flex justify-between text-slate-800">
                      <span className="font-bold">New Total Paid</span>
                      <span className="font-extrabold tabular-nums">
                        {formatCurrency(Math.min(inv.totalAmount, inv.amountPaid + pendingPayment.amount))}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-emerald-200/80">
                      <span className="font-extrabold text-slate-900">Remaining Balance</span>
                      {Math.max(0, Math.round((inv.balanceDue - pendingPayment.amount) * 100) / 100) <= 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-black text-[10px]">
                          PAID IN FULL (0.00)
                        </span>
                      ) : (
                        <span className="font-black text-rose-700 tabular-nums">
                          {formatCurrency(
                            Math.max(
                              0,
                              Math.round((inv.balanceDue - pendingPayment.amount) * 100) / 100
                            )
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {Math.max(0, Math.round((inv.balanceDue - pendingPayment.amount) * 100) / 100) <= 0 && (
                  <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <p>
                      This payment settles the full balance. Once confirmed, invoice{' '}
                      <strong>{inv.invoiceNumber}</strong> will be marked as{' '}
                      <strong>PAID &amp; LOCKED</strong>.
                    </p>
                  </div>
                )}
              </div>

              <div className="bg-slate-50 px-5 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingPayment(null)}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPayment}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-xs transition cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Confirm &amp; Save Payment
                </button>
              </div>
            </div>
          </div>
        )}
        {/* SUPER ADMIN VOID PAYMENT MODAL */}
        {isInvoice && inv && voidTarget && onVoidPayment && (
          <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-800">
              <div className="bg-rose-700 text-white px-5 py-3 flex items-center justify-between">
                <h3 className="text-sm font-black">Void / Reverse Payment</h3>
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="p-1 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs">
                <p className="text-slate-600">
                  Reverse payment of{' '}
                  <strong className="text-slate-900">{formatCurrency(voidTarget.amount)}</strong>{' '}
                  ({voidTarget.date} • {voidTarget.method}) on{' '}
                  <strong>{inv.invoiceNumber}</strong>?
                </p>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Reason for Void / Reversal *
                  </label>
                  <input
                    type="text"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="e.g. Returned cheque / Entered wrong amount"
                    className="w-full p-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold outline-none focus:bg-white focus:border-rose-500"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setVoidTarget(null)}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={voidReason.trim().length < 3}
                    onClick={() => {
                      onVoidPayment(inv, voidTarget.id, voidReason.trim());
                      setVoidTarget(null);
                      setVoidReason('');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black disabled:opacity-50 cursor-pointer"
                  >
                    Confirm Void
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
  );

  if (inline) {
    return (
      <div className="rounded-2xl bg-slate-100 border border-slate-300 shadow-sm overflow-hidden">
        {content}
      </div>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="doc-preview-title"
      onClose={onClose}
      className="m-auto w-full max-w-5xl rounded-3xl bg-slate-100 p-0 shadow-2xl border border-slate-300 backdrop:bg-slate-950/60 backdrop:backdrop-blur-xs"
    >
      {content}
    </dialog>
  );
}
