'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Printer,
  X,
} from 'lucide-react';
import type { StyleSetSummary } from './style-set-utils';

interface MissingPartsReportBoxProps {
  summary: StyleSetSummary;
  compact?: boolean;
  /** Optional hook to jump straight to the full Style Reconciliation Sheet modal */
  onOpenReconciliation?: () => void;
}

function buildMissingPartsPlainReport(summary: StyleSetSummary): string {
  const styleLabel = summary.styleCode
    ? `${summary.styleCode} — ${summary.styleName}`
    : summary.styleName;
  const dateStr = new Date().toISOString().split('T')[0];
  const lines: string[] = [
    '========================================',
    'DINUSHA EMBROIDERY — MISSING PARTS REPORT',
    `Style   : ${styleLabel}`,
  ];
  if (summary.companyName) lines.push(`Company : ${summary.companyName}`);
  lines.push(`Date    : ${dateStr}`);
  lines.push('----------------------------------------');
  lines.push(`Order Qty     : ${summary.orderSets.toLocaleString()} Sets`);
  lines.push(`Sent / Started: ${summary.startedOutSets.toLocaleString()} Sets`);
  lines.push(`Complete Sets : ${summary.completeOutSets.toLocaleString()} Sets`);
  lines.push(`Partial Short : ${summary.incompleteOutSets.toLocaleString()} Sets`);

  if (summary.incompleteSentBySize.length > 0) {
    lines.push('----------------------------------------');
    lines.push('SIZE-WISE SHORTAGE DETAILS:');
    for (const szItem of summary.incompleteSentBySize) {
      const szBreakdown = summary.sizeBreakdowns.find((sb) => sb.size === szItem.size);
      lines.push(
        `• Size ${szItem.size} (${szItem.completeSets}/${szItem.startedSets} Complete, ${szItem.incompleteSets} Sets Short):`
      );
      for (const mp of szItem.missingParts) {
        const ptCell = szBreakdown?.parts.find((p) => p.partName === mp.partName);
        const availability = ptCell
          ? ` [Ready: ${ptCell.readyQty}, In-House: ${ptCell.inHouseQty}, Cut-In: ${ptCell.inQty}]`
          : '';
        lines.push(
          `   - ${mp.partName}: -${mp.missingQty} pcs (Sent ${mp.sentQty}/${mp.targetSets})${availability}`
        );
      }
    }
  }

  if (summary.missingTotalsByPart.length > 0) {
    lines.push('----------------------------------------');
    lines.push('TOTAL MISSING BY PART:');
    for (const mt of summary.missingTotalsByPart) {
      lines.push(`  • ${mt.partName}: -${mt.missingQty} pcs`);
    }
  }

  lines.push('========================================');
  return lines.join('\n');
}

function downloadMissingPartsCsv(summary: StyleSetSummary) {
  const esc = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const rows: string[][] = [
    ['Style Code', 'Style Name', 'Company', 'Size', 'Complete Sets', 'Started Sets', 'Short Sets', 'Missing Part', 'Sent Qty', 'Target Qty', 'Missing Qty', 'Ready Qty (In-Factory)', 'In-House Qty'],
  ];

  for (const szItem of summary.incompleteSentBySize) {
    const szBreakdown = summary.sizeBreakdowns.find((sb) => sb.size === szItem.size);
    for (const mp of szItem.missingParts) {
      const ptCell = szBreakdown?.parts.find((p) => p.partName === mp.partName);
      rows.push([
        summary.styleCode || '-',
        summary.styleName,
        summary.companyName || '-',
        szItem.size,
        String(szItem.completeSets),
        String(szItem.startedSets),
        String(szItem.incompleteSets),
        mp.partName,
        String(mp.sentQty),
        String(mp.targetSets),
        String(mp.missingQty),
        String(ptCell?.readyQty ?? 0),
        String(ptCell?.inHouseQty ?? 0),
      ]);
    }
  }

  const csvContent = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = (summary.styleCode || summary.styleName || 'style')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .toLowerCase();
  link.href = url;
  link.download = `missing-parts-report-${safeName}-${new Date().toISOString().split('T')[0]}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeHtml(val: string | number): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function printMissingPartsSheet(
  summary: StyleSetSummary,
  detailedRows: {
    size: string;
    completeSets: number;
    startedSets: number;
    incompleteSets: number;
    partName: string;
    sentQty: number;
    targetSets: number;
    missingQty: number;
    readyQty: number;
    inHouseQty: number;
    inQty: number;
  }[]
) {
  const win = window.open('', '_blank', 'width=960,height=780');
  if (!win) {
    window.print();
    return;
  }

  const styleTitle = summary.styleCode
    ? `${summary.styleCode} — ${summary.styleName}`
    : summary.styleName;
  const dateStr = new Date().toISOString().split('T')[0];

  const rowsHtml = detailedRows
    .map(
      (dr) => `
      <tr>
        <td style="font-family:monospace;font-weight:700;">${escapeHtml(dr.size)}</td>
        <td style="text-align:center;font-family:monospace;">${dr.completeSets} / ${dr.startedSets}</td>
        <td style="font-weight:700;">${escapeHtml(dr.partName)}</td>
        <td style="text-align:right;font-family:monospace;">${dr.sentQty.toLocaleString()}</td>
        <td style="text-align:right;font-family:monospace;">${dr.targetSets.toLocaleString()}</td>
        <td style="text-align:right;font-family:monospace;font-weight:800;color:#b91c1c;">-${dr.missingQty.toLocaleString()}</td>
        <td style="text-align:right;font-family:monospace;font-weight:700;color:#047857;">${dr.readyQty.toLocaleString()}</td>
        <td style="text-align:right;font-family:monospace;font-weight:700;color:#b45309;">${dr.inHouseQty.toLocaleString()}</td>
      </tr>`
    )
    .join('');

  const totalsHtml = summary.missingTotalsByPart
    .map(
      (mt) => `
      <tr>
        <td style="font-weight:700;">${escapeHtml(mt.partName)}</td>
        <td style="text-align:right;font-family:monospace;font-weight:800;color:#b91c1c;">-${mt.missingQty.toLocaleString()} pcs</td>
      </tr>`
    )
    .join('');

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Missing Parts Report — ${escapeHtml(styleTitle)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; padding: 0; font-size: 12px; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi { border: 1px solid #94a3b8; border-radius: 6px; padding: 8px 10px; background: #f8fafc; }
    .kpi-label { font-size: 9px; font-weight: 700; text-transform: uppercase; color: #475569; }
    .kpi-val { font-size: 16px; font-weight: 800; font-family: monospace; margin-top: 2px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; margin: 14px 0 6px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #64748b; padding: 6px 8px; }
    th { background: #f1f5f9; text-align: left; font-weight: 800; }
    .sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 38px; font-size: 11px; font-weight: 700; color: #475569; text-align: center; }
    .sig-line { border-top: 1px solid #64748b; padding-top: 5px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div style="font-size:10px;font-weight:800;letter-spacing:1.2px;color:#475569;">DINUSHA EMBROIDERY — PRODUCTION &amp; DISPATCH CONTROL</div>
      <div style="font-size:18px;font-weight:900;margin-top:2px;">MISSING PARTS &amp; SET COMPLETION REPORT</div>
      <div style="font-size:13px;font-weight:700;margin-top:3px;">Style: ${escapeHtml(styleTitle)}${summary.companyName ? ` &bull; Customer: ${escapeHtml(summary.companyName)}` : ''}</div>
    </div>
    <div style="text-align:right;font-family:monospace;font-size:11px;">
      <div><strong>Date:</strong> ${escapeHtml(dateStr)}</div>
      <div>${summary.partCount} Parts = 1 Complete Set</div>
    </div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="kpi-label">Order Qty</div><div class="kpi-val">${summary.orderSets.toLocaleString()} Sets</div></div>
    <div class="kpi"><div class="kpi-label">Started / Out</div><div class="kpi-val">${summary.startedOutSets.toLocaleString()} Sets</div></div>
    <div class="kpi"><div class="kpi-label">Complete Sets</div><div class="kpi-val" style="color:#047857;">${summary.completeOutSets.toLocaleString()} Sets</div></div>
    <div class="kpi"><div class="kpi-label">Partial Sets Short</div><div class="kpi-val" style="color:#b91c1c;">${summary.incompleteOutSets.toLocaleString()} Sets</div></div>
  </div>
  <h3>1. Size &amp; Part-Wise Shortage Schedule</h3>
  <table>
    <thead>
      <tr>
        <th>Size</th>
        <th style="text-align:center;">Complete / Sent</th>
        <th>Missing Part</th>
        <th style="text-align:right;">Sent Qty</th>
        <th style="text-align:right;">Target Sets</th>
        <th style="text-align:right;">Short Qty</th>
        <th style="text-align:right;">Ready in Factory</th>
        <th style="text-align:right;">In-House (WIP/QC)</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  ${
    summary.missingTotalsByPart.length > 0
      ? `<h3>2. Total Missing Qty by Part</h3>
         <table style="max-width:420px;">
           <thead><tr><th>Part Name</th><th style="text-align:right;">Total Short Qty</th></tr></thead>
           <tbody>${totalsHtml}</tbody>
         </table>`
      : ''
  }
  <div class="sigs">
    <div class="sig-line">Prepared By (Store / Dispatch)</div>
    <div class="sig-line">Checked By (QC / Line Supervisor)</div>
    <div class="sig-line">Approved By (Factory Manager)</div>
  </div>
</body>
</html>`);
  win.document.close();
  win.focus();
  setTimeout(() => {
    win.print();
  }, 250);
}

export function MissingPartsReportBox({
  summary,
  compact = false,
  onOpenReconciliation,
}: MissingPartsReportBoxProps) {
  const [copied, setCopied] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);

  const detailedRows = useMemo(() => {
    const out: {
      size: string;
      completeSets: number;
      startedSets: number;
      incompleteSets: number;
      partName: string;
      sentQty: number;
      targetSets: number;
      missingQty: number;
      readyQty: number;
      inHouseQty: number;
      inQty: number;
    }[] = [];

    for (const szItem of summary.incompleteSentBySize) {
      const szBreakdown = summary.sizeBreakdowns.find((sb) => sb.size === szItem.size);
      for (const mp of szItem.missingParts) {
        const ptCell = szBreakdown?.parts.find((p) => p.partName === mp.partName);
        out.push({
          size: szItem.size,
          completeSets: szItem.completeSets,
          startedSets: szItem.startedSets,
          incompleteSets: szItem.incompleteSets,
          partName: mp.partName,
          sentQty: mp.sentQty,
          targetSets: mp.targetSets,
          missingQty: mp.missingQty,
          readyQty: ptCell?.readyQty ?? 0,
          inHouseQty: ptCell?.inHouseQty ?? 0,
          inQty: ptCell?.inQty ?? 0,
        });
      }
    }
    return out;
  }, [summary]);

  if (!summary.isMultiPart) return null;

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(buildMissingPartsPlainReport(summary));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard permission unavailable
    }
  };

  if (summary.startedOutSets === 0) {
    return (
      <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[10.5px] font-semibold text-slate-500 flex items-center gap-1.5">
        <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span>No dispatches sent yet ({summary.partCount} Parts = 1 Set).</span>
      </div>
    );
  }

  if (summary.incompleteOutSets === 0) {
    return (
      <div className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-[10.5px] font-bold text-emerald-900 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          All {summary.completeOutSets.toLocaleString()} Dispatched Sets Complete (All{' '}
          {summary.partCount} Parts Matched)
        </span>
      </div>
    );
  }

  const styleTitle = summary.styleCode
    ? `${summary.styleCode} — ${summary.styleName}`
    : summary.styleName;

  return (
    <>
      <div className="rounded-xl border border-amber-300 bg-amber-50/70 overflow-hidden text-amber-950">
        {/* Report Header */}
        <div className="px-2.5 py-1.5 bg-amber-100/90 border-b border-amber-300/80 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span className="text-[10.5px] font-extrabold text-amber-950">
              Complete: {summary.completeOutSets.toLocaleString()} /{' '}
              {summary.startedOutSets.toLocaleString()} Sets
            </span>
            <span className="px-1.5 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 text-[9.5px] font-black font-mono">
              {summary.incompleteOutSets.toLocaleString()} Sets Short
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              title="Copy formatted missing parts report"
              className="px-1.5 py-0.5 rounded bg-white hover:bg-amber-50 border border-amber-300 text-amber-900 text-[9.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowReportModal(true);
              }}
              title="Open Printable / CSV Missing Parts Report"
              className="px-1.5 py-0.5 rounded bg-amber-800 hover:bg-amber-900 text-white text-[9.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <FileSpreadsheet className="w-3 h-3" />
              <span>Report</span>
            </button>
          </div>
        </div>

        {/* Size-Wise Structured Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-amber-100/40 border-b border-amber-200/80 text-[9px] font-bold uppercase tracking-wider text-amber-900/80">
                <th className="py-1 px-2">Size</th>
                <th className="py-1 px-2 text-center">Complete / Sent</th>
                <th className="py-1 px-2 text-center">Short</th>
                <th className="py-1 px-2">Missing Parts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-amber-200/70">
              {summary.incompleteSentBySize.map((szItem) => (
                <tr key={szItem.size} className="bg-white/60">
                  <td className="py-1.5 px-2 font-mono font-black text-[10.5px] text-slate-900 whitespace-nowrap align-top">
                    {szItem.size}
                  </td>
                  <td className="py-1.5 px-2 text-center font-mono font-bold text-[10px] text-slate-700 whitespace-nowrap align-top">
                    {szItem.completeSets.toLocaleString()}/{szItem.startedSets.toLocaleString()}
                  </td>
                  <td className="py-1.5 px-2 text-center font-mono font-black text-[10px] text-rose-700 whitespace-nowrap align-top">
                    -{szItem.incompleteSets.toLocaleString()}
                  </td>
                  <td className="py-1.5 px-2 align-top">
                    <div className="flex flex-wrap gap-1">
                      {szItem.missingParts.map((mp) => (
                        <span
                          key={mp.partName}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-[9.5px] font-bold text-rose-900"
                        >
                          <span>{mp.partName}</span>
                          <span className="font-mono font-black text-rose-700">
                            (-{mp.missingQty})
                          </span>
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Part-Wise Total Shortage Footer */}
        {!compact && summary.missingTotalsByPart.length > 0 && (
          <div className="px-2.5 py-1.5 bg-amber-100/50 border-t border-amber-200 flex flex-wrap items-center gap-1.5 text-[9.5px] font-bold text-amber-950">
            <span className="uppercase tracking-wider text-amber-800 mr-0.5">
              Total Short:
            </span>
            {summary.missingTotalsByPart.map((mt) => (
              <span
                key={mt.partName}
                className="px-1.5 py-0.5 rounded bg-white border border-amber-300 font-mono font-extrabold text-amber-950"
              >
                {mt.partName}: -{mt.missingQty} pcs
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Printable / Exportable Full Missing Parts Report Modal */}
      {showReportModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 print:static print:bg-white print:p-0"
          onClick={() => setShowReportModal(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] overflow-y-auto print:max-h-none print:shadow-none print:border-0 print:rounded-none"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Action Toolbar (Hidden when printing) */}
            <div className="sticky top-0 z-10 bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <div className="text-xs font-extrabold tracking-wide uppercase">
                Missing Parts &amp; Set Completion Report — {styleTitle}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Copied Text</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Text</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => downloadMissingPartsCsv(summary)}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                {onOpenReconciliation && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowReportModal(false);
                      onOpenReconciliation();
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Full Balance Sheet</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => printMissingPartsSheet(summary, detailedRows)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Save PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowReportModal(false)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Printable Report Body */}
            <div className="p-6 space-y-5 text-slate-900">
              {/* Formal Header */}
              <div className="border-b-2 border-slate-900 pb-3 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <div className="text-[11px] font-black uppercase tracking-widest text-slate-500">
                    Dinusha Embroidery — Production &amp; Dispatch Control
                  </div>
                  <h2 className="text-lg font-black text-slate-900 mt-0.5">
                    MISSING PARTS &amp; SET COMPLETION REPORT
                  </h2>
                  <div className="text-sm font-bold text-slate-700 mt-0.5">
                    Style: <span className="font-mono">{styleTitle}</span>
                    {summary.companyName ? ` • Customer: ${summary.companyName}` : ''}
                  </div>
                </div>
                <div className="text-right text-xs font-mono">
                  <div className="font-bold">
                    Generated: {new Date().toISOString().split('T')[0]}
                  </div>
                  <div className="text-slate-500">{summary.partCount} Parts = 1 Complete Set</div>
                </div>
              </div>

              {/* KPI Overview Table */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="border border-slate-300 rounded-xl p-3 bg-slate-50">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Order Qty</div>
                  <div className="text-lg font-black font-mono">
                    {summary.orderSets.toLocaleString()} Sets
                  </div>
                </div>
                <div className="border border-slate-300 rounded-xl p-3 bg-slate-50">
                  <div className="text-[10px] font-bold uppercase text-slate-500">
                    Dispatched (Started)
                  </div>
                  <div className="text-lg font-black font-mono">
                    {summary.startedOutSets.toLocaleString()} Sets
                  </div>
                </div>
                <div className="border border-emerald-300 rounded-xl p-3 bg-emerald-50">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">
                    Complete Sets Sent
                  </div>
                  <div className="text-lg font-black font-mono text-emerald-800">
                    {summary.completeOutSets.toLocaleString()} Sets
                  </div>
                </div>
                <div className="border border-rose-300 rounded-xl p-3 bg-rose-50">
                  <div className="text-[10px] font-bold uppercase text-rose-700">
                    Partial Sets Short
                  </div>
                  <div className="text-lg font-black font-mono text-rose-800">
                    {summary.incompleteOutSets.toLocaleString()} Sets
                  </div>
                </div>
              </div>

              {/* 1. Detailed Size & Part Shortage Schedule */}
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 mb-2">
                  1. Size &amp; Part-Wise Shortage Schedule (Parts Needed to Complete Started Sets)
                </h3>
                <table className="w-full border-collapse border border-slate-400 text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800">
                      <th className="border border-slate-300 px-2.5 py-2 text-left font-black">
                        Size
                      </th>
                      <th className="border border-slate-300 px-2.5 py-2 text-center font-black">
                        Complete / Sent Sets
                      </th>
                      <th className="border border-slate-300 px-2.5 py-2 text-left font-black">
                        Missing Part
                      </th>
                      <th className="border border-slate-300 px-2.5 py-2 text-right font-black">
                        Sent Part Qty
                      </th>
                      <th className="border border-slate-300 px-2.5 py-2 text-right font-black">
                        Target Set Qty
                      </th>
                      <th className="border border-slate-300 px-2.5 py-2 text-right font-black text-rose-700">
                        Short Qty
                      </th>
                      <th className="border border-slate-300 px-2.5 py-2 text-right font-black">
                        Ready in Factory
                      </th>
                      <th className="border border-slate-300 px-2.5 py-2 text-right font-black">
                        In-House (WIP/QC)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailedRows.map((dr) => (
                      <tr key={`${dr.size}-${dr.partName}`} className="hover:bg-slate-50">
                        <td className="border border-slate-300 px-2.5 py-1.5 font-mono font-bold">
                          {dr.size}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono">
                          {dr.completeSets} / {dr.startedSets}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 font-bold">
                          {dr.partName}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">
                          {dr.sentQty.toLocaleString()}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">
                          {dr.targetSets.toLocaleString()}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono font-black text-rose-700">
                          -{dr.missingQty.toLocaleString()}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-emerald-700 font-bold">
                          {dr.readyQty.toLocaleString()}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-amber-700 font-bold">
                          {dr.inHouseQty.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* 2. Total Missing Summary by Part */}
              {summary.missingTotalsByPart.length > 0 && (
                <div>
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 mb-2">
                    2. Total Missing Qty by Part (All Sizes Combined)
                  </h3>
                  <table className="w-full max-w-md border-collapse border border-slate-400 text-xs">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="border border-slate-300 px-3 py-1.5 text-left font-black">
                          Part Name
                        </th>
                        <th className="border border-slate-300 px-3 py-1.5 text-right font-black text-rose-700">
                          Total Short Qty
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.missingTotalsByPart.map((mt) => (
                        <tr key={mt.partName}>
                          <td className="border border-slate-300 px-3 py-1.5 font-bold">
                            {mt.partName}
                          </td>
                          <td className="border border-slate-300 px-3 py-1.5 text-right font-mono font-black text-rose-700">
                            -{mt.missingQty.toLocaleString()} pcs
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Print Sign-off Footer */}
              <div className="pt-6 grid grid-cols-3 gap-6 text-[11px] font-bold text-slate-600">
                <div className="border-t border-slate-400 pt-1.5 text-center">
                  Prepared By (Store / Dispatch)
                </div>
                <div className="border-t border-slate-400 pt-1.5 text-center">
                  Checked By (QC / Line Supervisor)
                </div>
                <div className="border-t border-slate-400 pt-1.5 text-center">
                  Approved By (Factory Manager)
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
