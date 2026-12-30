'use client';

import React from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BillingInvoice } from '@/actions/billing';
import {
  DEFAULT_SUPPLIER_TAX_PROFILE,
  formatGazetteDateMmDdYyyy,
  normalizeTin9,
  numberToCurrencyWords,
  round2,
} from '@/lib/tax-invoice-utils';

export function computeTaxInvoiceBreakdownLkr(inv: BillingInvoice) {
  const cur = String(inv.currency || inv.lineItems[0]?.currency || 'LKR').toUpperCase();
  const isForeign = cur !== 'LKR';
  const fx = !isForeign ? 1 : Number(inv.exchangeRateLkr) > 0 ? Number(inv.exchangeRateLkr) : 1;

  const lines = inv.lineItems.map((line, idx) => {
    const qty = Number(line.qty) || 0;
    const rateForeign = Number(line.rate) || 0;
    const rateLkr = round2(rateForeign * fx);
    const baseForeign = round2(qty * rateForeign);
    const baseLkr = round2(baseForeign * fx);
    const vatPct = Number(line.taxPercent) || 0;
    const vatForeign = round2((baseForeign * vatPct) / 100);
    const vatLkr = round2((baseLkr * vatPct) / 100);
    return {
      idx: idx + 1,
      ref: line.styleCode || String(idx + 1),
      description: [line.itemName, line.description].filter(Boolean).join(' — '),
      qty,
      unit: line.unit || 'pcs',
      rateForeign,
      rateLkr,
      baseForeign,
      baseLkr,
      vatPct,
      vatForeign,
      vatLkr,
    };
  });

  const subTotalForeign = round2(lines.reduce((s, l) => s + l.baseForeign, 0));
  const subTotalLkr = round2(lines.reduce((s, l) => s + l.baseLkr, 0));

  const discForeign = round2(
    inv.discountType === 'PERCENT'
      ? (subTotalForeign * (Number(inv.discountValue) || 0)) / 100
      : Number(inv.discountValue) || 0
  );
  const discLkr = round2(discForeign * fx);
  const shipForeign = round2(Number(inv.shippingCharges) || 0);
  const shipLkr = round2(shipForeign * fx);
  const adjForeign = round2(Number(inv.adjustmentAmount) || 0);
  const adjLkr = round2(adjForeign * fx);

  const totalValueSupplyForeign = round2(
    Math.max(0, subTotalForeign - discForeign + shipForeign + adjForeign)
  );
  const totalValueSupplyLkr = round2(Math.max(0, subTotalLkr - discLkr + shipLkr + adjLkr));

  const rawVatSumForeign = round2(lines.reduce((s, l) => s + l.vatForeign, 0));
  const rawVatSumLkr = round2(lines.reduce((s, l) => s + l.vatLkr, 0));
  const vatRate =
    Number.isFinite(Number(inv.vatRate)) && Number(inv.vatRate) > 0
      ? Number(inv.vatRate)
      : lines.find((l) => l.vatPct > 0)?.vatPct || 18;

  const vatAmountForeign =
    rawVatSumForeign > 0
      ? discForeign === 0 && shipForeign === 0 && adjForeign === 0
        ? rawVatSumForeign
        : round2((totalValueSupplyForeign * vatRate) / 100)
      : round2((totalValueSupplyForeign * vatRate) / 100);

  const vatAmountLkr =
    rawVatSumLkr > 0
      ? discLkr === 0 && shipLkr === 0 && adjLkr === 0
        ? rawVatSumLkr
        : round2((totalValueSupplyLkr * vatRate) / 100)
      : round2((totalValueSupplyLkr * vatRate) / 100);

  const totalInclVatForeign = round2(totalValueSupplyForeign + vatAmountForeign);
  const totalInclVatLkr = round2(totalValueSupplyLkr + vatAmountLkr);
  const totalForeign = round2(Number(inv.totalAmount) || totalInclVatForeign);

  const storedWords = (inv.amountInWords || '').trim();
  const amountInWords = isForeign
    ? !storedWords || storedWords.startsWith('Sri Lankan Rupees')
      ? numberToCurrencyWords(totalInclVatForeign, cur)
      : storedWords
    : storedWords || numberToCurrencyWords(totalInclVatLkr, 'LKR');

  return {
    currency: cur,
    fx,
    isForeign,
    lines,
    totalValueSupplyForeign,
    vatAmountForeign,
    totalInclVatForeign,
    totalValueSupplyLkr,
    vatRate,
    vatAmountLkr,
    totalInclVatLkr,
    totalForeign,
    amountInWords,
  };
}

function fmtLkrNum(n: number): string {
  return Number(n || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function downloadGazetteTaxInvoicePdf(
  inv: BillingInvoice,
  logoDataUrl: string | null
) {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth(); // 210mm
  const pageH = pdf.internal.pageSize.getHeight(); // 297mm
  const marginX = 12;
  const contentW = pageW - marginX * 2; // 186mm
  let y = 12;

  const calc = computeTaxInvoiceBreakdownLkr(inv);
  const supplierTin =
    normalizeTin9(inv.supplierTaxNo) || DEFAULT_SUPPLIER_TAX_PROFILE.supplierTin;
  const supplierName =
    inv.supplierLegalName || DEFAULT_SUPPLIER_TAX_PROFILE.supplierLegalName;
  const supplierAddress =
    inv.supplierAddress || DEFAULT_SUPPLIER_TAX_PROFILE.supplierAddress;
  const supplierPhone =
    inv.supplierPhone || DEFAULT_SUPPLIER_TAX_PROFILE.supplierPhone;

  const purchaserTin = normalizeTin9(inv.customerTaxNo) || '—';
  const purchaserName = inv.companyName || inv.customerName || '—';
  const purchaserAddress = inv.billingAddress || '—';
  const purchaserPhone = inv.customerPhone || '—';

  const dateOfInvoiceStr = formatGazetteDateMmDdYyyy(inv.invoiceDate);
  const dateOfSupplyStr = formatGazetteDateMmDdYyyy(inv.dateOfSupply || inv.invoiceDate);
  const placeOfSupplyStr =
    inv.placeOfSupply || DEFAULT_SUPPLIER_TAX_PROFILE.defaultPlaceOfSupply;

  // Prominent Boxed "TAX INVOICE" Title Centered (Matching Gazette Annexure I Specimen)
  const titleBoxW = 50;
  const titleBoxX = (pageW - titleBoxW) / 2;
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.55);
  pdf.rect(titleBoxX, y, titleBoxW, 9);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.setTextColor(15, 23, 42);
  pdf.text('TAX  INVOICE', pageW / 2, y + 6.2, { align: 'center' });

  y += 13;

  // Top Meta Row: Date of Invoice (Left) | Tax Invoice No. (Right)
  const halfW = (contentW - 3) / 2;
  const rightX = marginX + halfW + 3;
  pdf.setLineWidth(0.3);
  pdf.rect(marginX, y, halfW, 8);
  pdf.rect(rightX, y, halfW, 8);

  pdf.setFontSize(9);
  pdf.setFont('helvetica', 'normal');
  pdf.text(`Date of Invoice:  ${dateOfInvoiceStr}`, marginX + 2.5, y + 5.3);
  pdf.setFont('helvetica', 'bold');
  pdf.text(`Tax Invoice No. :  ${inv.invoiceNumber || '—'}`, rightX + 2.5, y + 5.3);

  y += 10;

  // Compute dynamic Supplier & Purchaser box height so long addresses never overlap Telephone No.
  pdf.setFontSize(8.8);
  const sNameLines = pdf.splitTextToSize(supplierName, halfW - 33);
  const sAddrLines = pdf.splitTextToSize(supplierAddress, halfW - 22);
  const sHeightNeeded = 5 + 4.8 + Math.max(4.8, sNameLines.length * 4 + 0.8) + sAddrLines.length * 4 + 7.5;

  const pNameLines = pdf.splitTextToSize(purchaserName, halfW - 35);
  const pAddrLines = pdf.splitTextToSize(purchaserAddress.replace(/\n+/g, ', '), halfW - 22);
  const pHeightNeeded = 5 + 4.8 + Math.max(4.8, pNameLines.length * 4 + 0.8) + pAddrLines.length * 4 + 7.5;

  const partyBoxH = Math.max(36, sHeightNeeded, pHeightNeeded);
  pdf.rect(marginX, y, halfW, partyBoxH);
  pdf.rect(rightX, y, halfW, partyBoxH);

  let sy = y + 5;
  pdf.setFont('helvetica', 'normal');
  pdf.text(`Supplier's TIN :  ${supplierTin}`, marginX + 2.5, sy);
  sy += 4.8;
  pdf.text("Supplier's Name :", marginX + 2.5, sy);
  pdf.setFont('helvetica', 'bold');
  pdf.text(sNameLines, marginX + 30.5, sy);
  sy += Math.max(4.8, sNameLines.length * 4 + 0.8);
  pdf.setFont('helvetica', 'normal');
  pdf.text('Address :', marginX + 2.5, sy);
  pdf.text(sAddrLines, marginX + 18.5, sy);
  pdf.text(`Telephone No.:*  ${supplierPhone || '—'}`, marginX + 2.5, y + partyBoxH - 2.5);

  let py = y + 5;
  pdf.setFont('helvetica', 'normal');
  pdf.text(`Purchaser's TIN :  ${purchaserTin}`, rightX + 2.5, py);
  py += 4.8;
  pdf.text("Purchaser's Name :", rightX + 2.5, py);
  pdf.setFont('helvetica', 'bold');
  pdf.text(pNameLines, rightX + 32.5, py);
  py += Math.max(4.8, pNameLines.length * 4 + 0.8);
  pdf.setFont('helvetica', 'normal');
  pdf.text('Address :', rightX + 2.5, py);
  pdf.text(pAddrLines, rightX + 18.5, py);
  pdf.text(`Telephone No.:*  ${purchaserPhone || '—'}`, rightX + 2.5, y + partyBoxH - 2.5);

  y += partyBoxH + 2;

  // Date of Supply & Place of Supply Row
  pdf.rect(marginX, y, halfW, 8);
  pdf.rect(rightX, y, halfW, 8);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.8);
  pdf.text(`Date of Supply :  ${dateOfSupplyStr}`, marginX + 2.5, y + 5.3);
  pdf.text(`Place of Supply :*  ${placeOfSupplyStr}`, rightX + 2.5, y + 5.3);

  y += 10;

  // Additional Information Box (Sec 5 & 6)
  const addInfoParts = [
    inv.orderNumber ? `Ref/Style: ${inv.orderNumber}` : '',
    inv.subject ? inv.subject : '',
    calc.isForeign
      ? `Currency: ${calc.currency} (1 ${calc.currency} = Rs. ${calc.fx.toFixed(2)})`
      : '',
    inv.customerNotes || '',
  ].filter(Boolean);
  const addInfoText = addInfoParts.join('  |  ');
  const addFullText = addInfoText
    ? `Additional Information if any:*  ${addInfoText}`
    : 'Additional Information if any:*';
  const addLines = pdf.splitTextToSize(addFullText, contentW - 5);
  const addBoxH = Math.max(10, addLines.length * 4.2 + 5);
  pdf.rect(marginX, y, contentW, addBoxH);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.text(addLines, marginX + 2.5, y + 5);
  y += addBoxH + 3;

  const docCurPrefix = calc.isForeign ? `${calc.currency} ` : 'Rs. ';
  const displaySupplyTotal = calc.isForeign ? calc.totalValueSupplyForeign : calc.totalValueSupplyLkr;
  const displayVatTotal = calc.isForeign ? calc.vatAmountForeign : calc.vatAmountLkr;
  const displayGrandTotal = calc.isForeign ? calc.totalInclVatForeign : calc.totalInclVatLkr;

  // Gazette Specimen 5-Column Line Items Table (Page 4 EOG 03-0219)
  const tableBody: unknown[][] = calc.lines.map((l) => [
    l.ref,
    l.description,
    `${l.qty.toLocaleString()} ${l.unit}`,
    fmtLkrNum(calc.isForeign ? l.rateForeign : l.rateLkr),
    fmtLkrNum(calc.isForeign ? l.baseForeign : l.baseLkr),
  ]);

  // Balance single A4 page proportions cleanly with 6 item grid rows when <= 6 items
  const minBalancedRows = calc.isForeign ? 5 : 6;
  while (tableBody.length < minBalancedRows) {
    tableBody.push([' ', ' ', ' ', ' ', ' ']);
  }

  // Append the 3 mandatory summary rows directly matching Gazette Specimen Labels
  tableBody.push([
    {
      content: 'Total Value of Supply:',
      colSpan: 4,
      styles: { fontStyle: 'normal', halign: 'left' },
    },
    {
      content: `${docCurPrefix}${fmtLkrNum(displaySupplyTotal)}`,
      styles: { fontStyle: 'bold', halign: 'right' },
    },
  ]);
  tableBody.push([
    {
      content: `VAT Amount (Total Value of Supply @ ${calc.vatRate}% Rate)`,
      colSpan: 4,
      styles: { fontStyle: 'normal', halign: 'left' },
    },
    {
      content: `${docCurPrefix}${fmtLkrNum(displayVatTotal)}`,
      styles: { fontStyle: 'bold', halign: 'right' },
    },
  ]);
  tableBody.push([
    {
      content: 'Total Amount/consideration including VAT:',
      colSpan: 4,
      styles: { fontStyle: 'bold', halign: 'left' },
    },
    {
      content: `${docCurPrefix}${fmtLkrNum(displayGrandTotal)}`,
      styles: { fontStyle: 'bold', halign: 'right' },
    },
  ]);

  autoTable(pdf, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [
      [
        'Reference*',
        'Description of Goods or Services',
        'Quantity',
        calc.isForeign ? `Unit\nPrice (${calc.currency})` : 'Unit\nPrice',
        `Amount\nExcluding VAT\n(${calc.isForeign ? calc.currency : 'Rs.'})`,
      ],
    ],
    body: tableBody as string[][],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      textColor: [15, 23, 42],
      lineColor: [15, 23, 42],
      lineWidth: 0.28,
      cellPadding: 2.6,
      minCellHeight: 7.5,
      fillColor: [255, 255, 255],
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 8.5,
      halign: 'center',
      valign: 'middle',
    },
    columnStyles: {
      0: { cellWidth: 22, halign: 'center' },
      2: { cellWidth: 23, halign: 'center' },
      3: { cellWidth: 25, halign: 'right' },
      4: { cellWidth: 38, halign: 'right' },
    },
  });

  y =
    ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 50) +
    3;

  // Check if bottom section + signature fits on Page 1 A4 (297mm)
  const wordsLines = pdf.splitTextToSize(`Total Amount in words:*  ${calc.amountInWords}`, contentW - 5);
  const wordsH = Math.max(9.5, wordsLines.length * 4.2 + 4.5);
  if (y + wordsH + 26 > pageH - 12) {
    pdf.addPage();
    y = 16;
  }

  // Total Amount in words + Mode of Payment (Gazette Specimen Separate Boxes)
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.3);
  pdf.rect(marginX, y, contentW, wordsH);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.8);
  pdf.text(wordsLines, marginX + 2.5, y + 5.8);
  y += wordsH + 2.5;

  pdf.rect(marginX, y, contentW, 9.5);
  pdf.setFont('helvetica', 'normal');
  pdf.text(
    `Mode of Payment:*  ${[
      inv.paymentMethod || 'Bank Transfer',
      inv.paymentReference ? `(Ref: ${inv.paymentReference})` : '',
    ]
      .filter(Boolean)
      .join(' ')}`,
    marginX + 2.5,
    y + 6
  );
  y += 12;

  // LKR Equivalent & USD Remittance Box (clean, normal weight)
  if (calc.isForeign || (inv.usdBankDetails || '').trim()) {
    const remitLines = [
      calc.isForeign
        ? `LKR Equivalent: Rs. ${fmtLkrNum(calc.totalInclVatLkr)}  (1 ${calc.currency} = Rs. ${calc.fx.toFixed(2)})`
        : '',
      inv.usdBankDetails ? `Bank / USD Account: ${inv.usdBankDetails}` : '',
    ].filter(Boolean);
    const wrappedRemit = pdf.splitTextToSize(remitLines.join('\n'), contentW - 5);
    const rH = Math.max(9.5, wrappedRemit.length * 4 + 4.5);
    if (y + rH > pageH - 22) {
      pdf.addPage();
      y = 16;
    }
    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.3);
    pdf.rect(marginX, y, contentW, rH);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.text(wrappedRemit, marginX + 2.5, y + 5.8);
    y += rH + 4;
  }

  // Anchor Signature & Compliance cleanly near bottom of A4 sheet without spilling onto Page 2
  const sigY = Math.max(y + 12, pageH - 16);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.5);
  pdf.setTextColor(120, 120, 120);
  pdf.text(
    `BR: ${DEFAULT_SUPPLIER_TAX_PROFILE.companyRegNo} • Gazette Extraordinary No. 2481/22 (EOG 03-0219)`,
    marginX,
    sigY
  );
  pdf.setTextColor(15, 23, 42);
  pdf.line(pageW - marginX - 52, sigY - 4, pageW - marginX, sigY - 4);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.text('Authorized Signature (Supplier)', pageW - marginX - 26, sigY, { align: 'center' });

  const safeName = `${(inv.invoiceNumber || 'TAX_INVOICE').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  pdf.save(safeName);
}

export function GazetteTaxInvoicePreview({
  inv,
  inline = false,
}: {
  inv: BillingInvoice;
  inline?: boolean;
}) {
  const calc = computeTaxInvoiceBreakdownLkr(inv);
  const supplierTin =
    normalizeTin9(inv.supplierTaxNo) || DEFAULT_SUPPLIER_TAX_PROFILE.supplierTin;
  const supplierName =
    inv.supplierLegalName || DEFAULT_SUPPLIER_TAX_PROFILE.supplierLegalName;
  const supplierAddress =
    inv.supplierAddress || DEFAULT_SUPPLIER_TAX_PROFILE.supplierAddress;
  const supplierPhone =
    inv.supplierPhone || DEFAULT_SUPPLIER_TAX_PROFILE.supplierPhone;

  const purchaserTin = normalizeTin9(inv.customerTaxNo) || '—';
  const purchaserName = inv.companyName || inv.customerName || '—';
  const purchaserAddress = inv.billingAddress || '—';
  const purchaserPhone = inv.customerPhone || '—';

  const pad = inline ? 'p-4 sm:p-5' : 'p-6 sm:p-8 print:p-0';
  const textSz = inline ? 'text-[11px]' : 'text-[12px]';
  const minSheetHeight = inline
    ? 'min-h-[680px]'
    : 'min-h-[1035px] print:min-h-[268mm]';
  const emptyFillerCount = Math.max(0, (inline ? 4 : 6) - calc.lines.length);
  const docCurPrefix = calc.isForeign ? `${calc.currency} ` : 'Rs. ';
  const displaySupplyTotal = calc.isForeign ? calc.totalValueSupplyForeign : calc.totalValueSupplyLkr;
  const displayVatTotal = calc.isForeign ? calc.vatAmountForeign : calc.vatAmountLkr;
  const displayGrandTotal = calc.isForeign ? calc.totalInclVatForeign : calc.totalInclVatLkr;

  return (
    <div
      className={`bg-white text-slate-900 font-sans antialiased [font-variant-numeric:lining-nums_tabular-nums] ${pad} ${textSz} ${minSheetHeight} flex flex-col justify-between leading-snug`}
    >
      <div className="space-y-2.5">
      {/* Prominent Centered Boxed "TAX INVOICE" Title (Exact Specimen Sec 1) */}
      <div className="flex justify-center pb-1">
        <div className="border-[1.5px] border-black px-8 py-1.5 font-bold text-base sm:text-lg tracking-widest uppercase text-center">
          TAX &nbsp;INVOICE
        </div>
      </div>

      {/* Date of Invoice & Tax Invoice No. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-2.5">
        <div className="border border-black px-2.5 py-1.5">
          <span>Date of Invoice:</span>{' '}
          <span className="font-semibold ml-1">
            {inv.invoiceDate ? formatGazetteDateMmDdYyyy(inv.invoiceDate) : ''}
          </span>
        </div>
        <div className="border border-black px-2.5 py-1.5">
          <span>Tax Invoice No. :</span>{' '}
          <span className="font-bold ml-1">{inv.invoiceNumber}</span>
        </div>
      </div>

      {/* Supplier (Left) & Purchaser (Right) Particulars (Sec 2 & Sec 3) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-2.5">
        <div className="border border-black px-2.5 py-2 min-h-[126px] flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div>
              <span>Supplier&apos;s TIN :</span>{' '}
              <span className="font-bold ml-1">{supplierTin}</span>
            </div>
            <div>
              <span>Supplier&apos;s Name :</span>{' '}
              <span className="font-bold ml-1 uppercase">{supplierName}</span>
            </div>
            <div>
              <span>Address :</span>{' '}
              <span className="whitespace-pre-line ml-1">{supplierAddress}</span>
            </div>
          </div>
          <div>
            <span>Telephone No.:*</span>{' '}
            <span className="ml-1">{supplierPhone || '—'}</span>
          </div>
        </div>

        <div className="border border-black px-2.5 py-2 min-h-[126px] flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div>
              <span>Purchaser&apos;s TIN :</span>{' '}
              <span className="font-bold ml-1">{purchaserTin}</span>
            </div>
            <div>
              <span>Purchaser&apos;s Name :</span>{' '}
              <span className="font-bold ml-1">{purchaserName}</span>
            </div>
            <div>
              <span>Address :</span>{' '}
              <span className="whitespace-pre-line ml-1">{purchaserAddress}</span>
            </div>
          </div>
          <div>
            <span>Telephone No.:*</span>{' '}
            <span className="ml-1">{purchaserPhone || '—'}</span>
          </div>
        </div>
      </div>

      {/* Date of Supply & Place of Supply */}
      <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-2.5">
        <div className="border border-black px-2.5 py-1.5">
          <span>Date of Supply :</span>{' '}
          <span className="font-semibold ml-1">
            {inv.dateOfSupply || inv.invoiceDate
              ? formatGazetteDateMmDdYyyy(inv.dateOfSupply || inv.invoiceDate)
              : ''}
          </span>
        </div>
        <div className="border border-black px-2.5 py-1.5">
          <span>Place of Supply :*</span>{' '}
          <span className="ml-1">
            {inv.placeOfSupply || DEFAULT_SUPPLIER_TAX_PROFILE.defaultPlaceOfSupply}
          </span>
        </div>
      </div>

      {/* Additional Info */}
      <div className="border border-black px-2.5 py-2 min-h-[38px]">
        <span>Additional Information if any:*</span>{' '}
        <span className="ml-1">
          {[
            inv.orderNumber ? `Style/Order: ${inv.orderNumber}` : '',
            inv.subject || '',
            calc.isForeign
              ? `Currency: ${calc.currency} (1 ${calc.currency} = Rs. ${calc.fx.toFixed(2)})`
              : '',
            inv.customerNotes || '',
          ]
            .filter(Boolean)
            .join('  •  ')}
        </span>
      </div>

      {/* Gazette 5-Column Table (Exact White Grid Matching Specimen) */}
      <div className="overflow-x-auto pt-0.5">
        <table className="w-full border-collapse border border-black bg-white">
          <thead>
            <tr>
              <th className="border border-black px-2 py-2 text-center font-bold w-24 align-top">
                Reference*
              </th>
              <th className="border border-black px-2 py-2 text-center font-bold align-top">
                Description of Goods or Services
              </th>
              <th className="border border-black px-2 py-2 text-center font-bold w-24 align-top">
                Quantity
              </th>
              <th className="border border-black px-2 py-2 text-center font-bold w-24 align-top">
                Unit
                <br />
                Price{calc.isForeign ? ` (${calc.currency})` : ''}
              </th>
              <th className="border border-black px-2 py-2 text-center font-bold w-36 align-top">
                Amount
                <br />
                Excluding VAT
                <br />
                ({calc.isForeign ? calc.currency : 'Rs.'})
              </th>
            </tr>
          </thead>
          <tbody>
            {calc.lines.map((l) => (
              <tr key={l.idx}>
                <td className="border border-black px-2 py-1.5 text-center">{l.ref}</td>
                <td className="border border-black px-2 py-1.5">
                  <div>{l.description}</div>
                </td>
                <td className="border border-black px-2 py-1.5 text-center">
                  {l.qty.toLocaleString()} {l.unit}
                </td>
                <td className="border border-black px-2 py-1.5 text-right tabular-nums">
                  {fmtLkrNum(calc.isForeign ? l.rateForeign : l.rateLkr)}
                </td>
                <td className="border border-black px-2 py-1.5 text-right tabular-nums">
                  {fmtLkrNum(calc.isForeign ? l.baseForeign : l.baseLkr)}
                </td>
              </tr>
            ))}
            {Array.from({ length: emptyFillerCount }).map((_, idx) => (
              <tr key={`empty-${idx}`}>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
              </tr>
            ))}
            <tr>
              <td colSpan={4} className="border border-black px-2.5 py-1.5">
                Total Value of Supply:
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-bold tabular-nums">
                {docCurPrefix}{fmtLkrNum(displaySupplyTotal)}
              </td>
            </tr>
            <tr>
              <td colSpan={4} className="border border-black px-2.5 py-1.5">
                VAT Amount (Total Value of Supply @ {calc.vatRate}% Rate)
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-bold tabular-nums">
                {docCurPrefix}{fmtLkrNum(displayVatTotal)}
              </td>
            </tr>
            <tr>
              <td colSpan={4} className="border border-black px-2.5 py-1.5 font-bold">
                Total Amount/consideration including VAT:
              </td>
              <td className="border border-black px-2 py-1.5 text-right font-bold tabular-nums">
                {docCurPrefix}{fmtLkrNum(displayGrandTotal)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Total in Words & Mode of Payment */}
      <div className="border border-black px-2.5 py-2">
        <span>Total Amount in words:*</span>{' '}
        <span className="font-semibold ml-1">{calc.amountInWords}</span>
      </div>
      <div className="border border-black px-2.5 py-2">
        <span>Mode of Payment:*</span>{' '}
        <span className="ml-1">
          {[
            inv.paymentMethod || 'Bank Transfer',
            inv.paymentReference ? `(Ref: ${inv.paymentReference})` : '',
          ]
            .filter(Boolean)
            .join(' ')}
        </span>
      </div>

      {/* LKR Equivalent & Bank Details Box (clean, unbolded) */}
      {(calc.isForeign || (inv.usdBankDetails || '').trim()) && (
        <div className="border border-black px-2.5 py-2 space-y-1">
          {calc.isForeign && (
            <div>
              <span>LKR Equivalent: Rs. {fmtLkrNum(calc.totalInclVatLkr)}</span>{' '}
              <span className="ml-1">
                (1 {calc.currency} = Rs. {calc.fx.toFixed(2)})
              </span>
            </div>
          )}
          {(inv.usdBankDetails || '').trim() && (
            <div className="whitespace-pre-line">
              <span>Bank / USD Account: {inv.usdBankDetails}</span>
            </div>
          )}
        </div>
      )}

      {/* Signature Line Anchored to Bottom of A4 Sheet */}
      </div>
      <div className="font-sans pt-6 flex flex-wrap items-end justify-between gap-4 break-inside-avoid">
        <div className="text-[8.5px] text-slate-400 tracking-tight">
          BR: {DEFAULT_SUPPLIER_TAX_PROFILE.companyRegNo} • Gazette Extraordinary No. 2481/22 (Annexure I — EOG 03-0219)
        </div>
        <div className="w-56 text-center">
          <div className="border-t border-black pt-1 font-bold text-[11px]">
            Authorized Signature ({supplierName})
          </div>
        </div>
      </div>
    </div>
  );
}
