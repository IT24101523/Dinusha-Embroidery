'use client';

import React, { useMemo, useState } from 'react';
import type { StylePartItem } from '@/actions/production';
import {
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';

export const THREAD_WASTAGE_MULTIPLIER = 1.25;

const STORAGE_PO_SEQ_KEY = 'dinusha_thread_po_seq_v1';
const STORAGE_THREAD_PRICES_KEY = 'dinusha_thread_po_unit_prices_v1';
const STORAGE_PO_SUPPLIER_KEY = 'dinusha_thread_po_supplier_v1';

export interface StyleThreadConeSummaryItem {
  color: string;
  shade: string;
  brand: string;
  cLen: number;
  totalCones: number;
  partCount: number;
}

export function computeStyleThreadSummary(
  parts: StylePartItem[],
  wastageMultiplier = THREAD_WASTAGE_MULTIPLIER
): StyleThreadConeSummaryItem[] {
  const map = new Map<string, StyleThreadConeSummaryItem>();

  parts.forEach((part) => {
    const seenInPart = new Set<string>();
    (part.threads || []).forEach((thread) => {
      const cLen = Number(thread.cLen) || 5000;
      const cones =
        (Number(thread.mLen || 0) * wastageMultiplier * Number(part.qty || 0)) / cLen;
      const colorLabel = (thread.color || '').trim();
      const shadeLabel = (thread.shade || '').trim();
      const brandLabel = (thread.brand || '').trim();

      if (!colorLabel && !shadeLabel && cones <= 0) return;

      const key = `${colorLabel.toLowerCase()}||${shadeLabel.toLowerCase()}||${brandLabel.toLowerCase()}||${cLen}`;
      const existing = map.get(key);
      if (existing) {
        existing.totalCones += cones;
        if (!seenInPart.has(key)) {
          existing.partCount += 1;
          seenInPart.add(key);
        }
      } else {
        map.set(key, {
          color: colorLabel || 'Unnamed Color',
          shade: shadeLabel || '—',
          brand: brandLabel || '—',
          cLen,
          totalCones: cones,
          partCount: 1,
        });
        seenInPart.add(key);
      }
    });
  });

  return Array.from(map.values());
}

export interface ThreadPurchaseOrderSource {
  styleCode: string;
  styleName: string;
  company: string;
  parts: StylePartItem[];
}

interface PurchaseOrderLineItem {
  id: string;
  shadeType: string;
  tkt: string;
  lengthLabel: string;
  threadNo: string;
  colorHint: string;
  exactCones: number;
  qty: number;
  unitPrice: number;
}

interface SupplierPreset {
  id: string;
  label: string;
  toLines: string;
  attn: string;
}

const SUPPLIER_PRESETS: SupplierPreset[] = [
  {
    id: 'ae',
    label: 'American & Efird Lanka (A&E)',
    toLines:
      'AMERICAN & EFIRD LANKA (PVT) LTD.\nNO .67,AVISSAWELLA ROAD LANKA,WELIVETA,\nKADUWELA.\nSRI LANKA.',
    attn: 'Mr. Ravindra.Thilakarathna',
  },
  {
    id: 'madeira',
    label: 'Madeira Lanka',
    toLines: 'MADEIRA LANKA (PVT) LTD.\nCOLOMBO,\nSRI LANKA.',
    attn: 'Sales Department',
  },
  {
    id: 'coats',
    label: 'Coats Thread Exports',
    toLines: 'COATS THREAD EXPORTS (PVT) LTD.\nSRI LANKA.',
    attn: 'Sales Coordinator',
  },
  {
    id: 'custom',
    label: 'Custom Supplier',
    toLines: '',
    attn: '',
  },
];

const SHADE_TYPE_OPTIONS = ['PERMA SPUN', 'STYLO MATT', 'MADEIRA POLYNEON', 'GUNOLD', 'ISACORD', 'COATS'];

const DEFAULT_KNOWN_UNIT_PRICES: Record<string, number> = {
  'perma spun||2500m': 1.14,
  'stylo matt||3000m': 2.19,
  'perma spun||5000m': 2.10,
};

function formatPoDateDot(d = new Date()): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd}`;
}

function loadInitialPoNo(): string {
  const year = new Date().getFullYear();
  if (typeof window === 'undefined') return `${year}/01`;
  try {
    const raw = localStorage.getItem(STORAGE_PO_SEQ_KEY);
    const parsed = raw ? parseInt(raw, 10) : 20;
    const nextSeq = Number.isFinite(parsed) && parsed >= 1 ? parsed : 20;
    return `${year}/${String(nextSeq).padStart(2, '0')}`;
  } catch {
    return `${year}/20`;
  }
}

function bumpPoSeqStorage(poNoText: string) {
  if (typeof window === 'undefined') return;
  try {
    const match = poNoText.match(/(\d+)\s*$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (Number.isFinite(num) && num >= 1) {
        localStorage.setItem(STORAGE_PO_SEQ_KEY, String(num + 1));
      }
    }
  } catch {
    // Ignore storage error
  }
}

function loadSavedPriceMap(): Record<string, number> {
  if (typeof window === 'undefined') return { ...DEFAULT_KNOWN_UNIT_PRICES };
  try {
    const raw = localStorage.getItem(STORAGE_THREAD_PRICES_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return { ...DEFAULT_KNOWN_UNIT_PRICES, ...(parsed || {}) };
  } catch {
    return { ...DEFAULT_KNOWN_UNIT_PRICES };
  }
}

function savePriceToMap(shadeType: string, lengthLabel: string, threadNo: string, price: number) {
  if (typeof window === 'undefined' || !Number.isFinite(price) || price < 0) return;
  try {
    const cur = loadSavedPriceMap();
    const shadeLenKey = `${shadeType.trim().toLowerCase()}||${lengthLabel.trim().toLowerCase()}`;
    cur[shadeLenKey] = price;
    if (threadNo.trim() && threadNo.trim() !== '—') {
      cur[`thread:${threadNo.trim().toLowerCase()}`] = price;
    }
    localStorage.setItem(STORAGE_THREAD_PRICES_KEY, JSON.stringify(cur));
  } catch {
    // Ignore storage error
  }
}

function inferDefaultShadeAndPrice(
  item: StyleThreadConeSummaryItem,
  priceMap: Record<string, number>
): { shadeType: string; lengthLabel: string; unitPrice: number } {
  const brandUpper = (item.brand || '').trim().toUpperCase();
  const cLen = Number(item.cLen) || 5000;
  const lengthLabel = `${cLen}m`;

  let shadeType = 'PERMA SPUN';
  if (!brandUpper || brandUpper === 'A&E' || brandUpper === '—') {
    shadeType = cLen === 3000 ? 'STYLO MATT' : 'PERMA SPUN';
  } else {
    shadeType = brandUpper;
  }

  const byThread =
    item.shade && item.shade !== '—'
      ? priceMap[`thread:${item.shade.trim().toLowerCase()}`]
      : undefined;
  const byShadeLen =
    priceMap[`${shadeType.trim().toLowerCase()}||${lengthLabel.trim().toLowerCase()}`];
  const unitPrice = Number.isFinite(byThread)
    ? Number(byThread)
    : Number.isFinite(byShadeLen)
    ? Number(byShadeLen)
    : 0;

  return { shadeType, lengthLabel, unitPrice };
}

function escapeHtml(val: string | number): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPurchaseOrderDocumentHtml(params: {
  toLines: string;
  attn: string;
  poDate: string;
  poNo: string;
  currency: 'USD' | 'LKR';
  currencySymbol: string;
  items: PurchaseOrderLineItem[];
  allTotal: number;
  footerNote: string;
  autoPrint?: boolean;
}): string {
  const {
    toLines,
    attn,
    poDate,
    poNo,
    currency,
    currencySymbol,
    items,
    allTotal,
    footerNote,
    autoPrint,
  } = params;

  const formattedToLines = toLines
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const toHtml = formattedToLines
    .map((line, i) =>
      i === 0
        ? `<div>TO :- ${escapeHtml(line)}</div>`
        : `<div style="padding-left:22px;">${escapeHtml(line)}</div>`
    )
    .join('');

  const rowsHtml = items
    .map((row) => {
      const lineTotal = (Number(row.qty) || 0) * (Number(row.unitPrice) || 0);
      return `
      <tr>
        <td style="text-align:center;">${escapeHtml(row.shadeType)}</td>
        <td style="text-align:center;">${escapeHtml(row.tkt)}</td>
        <td style="text-align:center;">${escapeHtml(row.lengthLabel)}</td>
        <td style="text-align:center;">${escapeHtml(row.threadNo)}</td>
        <td style="text-align:center;">${Number(row.qty) || 0}</td>
        <td style="text-align:right;white-space:nowrap;">
          <span style="float:left;">${escapeHtml(currencySymbol)}</span>${(Number(row.unitPrice) || 0).toFixed(2)}
        </td>
        <td style="text-align:right;white-space:nowrap;">${escapeHtml(currencySymbol)}${lineTotal.toFixed(2)}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <title>Purchase Order — PO NO-${escapeHtml(poNo)}</title>
  <style>
    @page { size: A4 portrait; margin: 16mm 18mm; }
    body {
      font-family: "Times New Roman", Times, Georgia, serif;
      color: #000000;
      margin: 0;
      padding: 0;
      font-size: 13px;
      line-height: 1.38;
      background: #ffffff;
    }
    .page {
      max-width: 720px;
      margin: 0 auto;
    }
    .letterhead {
      text-align: center;
      margin-bottom: 18px;
    }
    .company-name {
      font-size: 19px;
      font-weight: 700;
      letter-spacing: 0.3px;
    }
    .company-sub {
      font-size: 13px;
      margin-top: 2px;
    }
    .doc-title {
      text-align: center;
      font-size: 15px;
      font-weight: 700;
      letter-spacing: 0.5px;
      margin: 16px 0 20px;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 18px;
    }
    .meta-table td {
      vertical-align: top;
      border: none;
      padding: 0;
      font-size: 12.5px;
    }
    .attn {
      margin-top: 14px;
      margin-bottom: 16px;
      font-size: 12.5px;
    }
    .po-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
    }
    .po-table th, .po-table td {
      border: 1px solid #000000;
      padding: 4px 7px;
    }
    .po-table th {
      font-weight: 400;
      text-align: center;
      background: #ffffff;
    }
    .all-total-label {
      text-align: center;
      font-weight: 700;
    }
    .all-total-val {
      text-align: right;
      font-weight: 700;
      font-size: 15px;
      white-space: nowrap;
    }
    .terms {
      margin-top: 14px;
      font-size: 12.5px;
    }
    .sig-wrap {
      margin-top: 34px;
      width: 240px;
      text-align: center;
      font-size: 12.5px;
    }
    .sig-dots {
      margin-top: 44px;
      border-top: 1px dotted #000000;
      width: 210px;
      margin-left: auto;
      margin-right: auto;
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="letterhead">
      <div class="company-name">DINUSHA EMBROIDERY INTERNATIONAL PVT(LTD)</div>
      <div class="company-sub">NO.177/5, NEW KANDY ROAD</div>
      <div class="company-sub">WELIVERIYA WEST WELIWERIYA.</div>
      <div class="company-sub">TEL : 0332256157</div>
      <div class="company-sub">E-MAIL :dinushaemb@gmail.com</div>
    </div>

    <div class="doc-title">PURCHASE ORDER</div>

    <table class="meta-table">
      <tr>
        <td style="width:65%;">${toHtml}</td>
        <td style="width:35%;text-align:left;padding-left:20px;">
          <div><strong>DATE :- ${escapeHtml(poDate)}</strong></div>
          <div><strong>PO NO-${escapeHtml(poNo)}</strong></div>
        </td>
      </tr>
    </table>

    ${attn.trim() ? `<div class="attn">ATTN :-${escapeHtml(attn.trim())}</div>` : ''}

    <table class="po-table">
      <thead>
        <tr>
          <th style="width:20%;">Shade</th>
          <th style="width:9%;">TKT</th>
          <th style="width:14%;">Length</th>
          <th style="width:18%;">THREAD<br/>NO</th>
          <th style="width:10%;">QTY</th>
          <th style="width:14%;">Price<br/>(${escapeHtml(currency)})</th>
          <th style="width:15%;">Total<br/>(${escapeHtml(currency)})</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr>
          <td class="all-total-label">All Total</td>
          <td colspan="5"></td>
          <td class="all-total-val">${escapeHtml(currencySymbol)}${allTotal.toFixed(2)}</td>
        </tr>
      </tbody>
    </table>

    ${footerNote.trim() ? `<div class="terms">${escapeHtml(footerNote.trim())}</div>` : ''}

    <div class="sig-wrap">
      <div>Thanks &amp; Best Regards</div>
      <div class="sig-dots"></div>
    </div>
  </div>
  ${
    autoPrint
      ? `<script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };</script>`
      : ''
  }
</body>
</html>`;
}

export function ThreadPurchaseOrderModal({
  source,
  onClose,
}: {
  source: ThreadPurchaseOrderSource;
  onClose: () => void;
}) {
  const summaryItems = useMemo(
    () => computeStyleThreadSummary(source.parts, THREAD_WASTAGE_MULTIPLIER),
    [source.parts]
  );

  const initialSupplier = useMemo(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(STORAGE_PO_SUPPLIER_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as { toLines?: string; attn?: string };
          if (parsed?.toLines) {
            return {
              presetId: 'saved',
              toLines: parsed.toLines,
              attn: parsed.attn || '',
            };
          }
        }
      } catch {
        // Ignore storage errors
      }
    }
    return {
      presetId: SUPPLIER_PRESETS[0].id,
      toLines: SUPPLIER_PRESETS[0].toLines,
      attn: SUPPLIER_PRESETS[0].attn,
    };
  }, []);

  const [supplierPresetId, setSupplierPresetId] = useState<string>(initialSupplier.presetId);
  const [toLines, setToLines] = useState<string>(initialSupplier.toLines);
  const [attn, setAttn] = useState<string>(initialSupplier.attn);
  const [poDate, setPoDate] = useState<string>(() => formatPoDateDot());
  const [poNo, setPoNo] = useState<string>(() => loadInitialPoNo());
  const [currency, setCurrency] = useState<'USD' | 'LKR'>('USD');
  const [roundUpCones, setRoundUpCones] = useState<boolean>(true);
  const [footerNote, setFooterNote] = useState<string>(
    'o We hereby agree to proceed with the Cusdec charges as indicated in the Proforma Invoice'
  );

  const [items, setItems] = useState<PurchaseOrderLineItem[]>(() => {
    const priceMap = loadSavedPriceMap();
    return summaryItems.map((it, idx) => {
      const { shadeType, lengthLabel, unitPrice } = inferDefaultShadeAndPrice(it, priceMap);
      return {
        id: `po-line-${idx}-${it.shade}-${it.cLen}`,
        shadeType,
        tkt: '120',
        lengthLabel,
        threadNo: it.shade === '—' ? it.color : it.shade,
        colorHint: it.color,
        exactCones: it.totalCones,
        qty: Math.max(1, Math.ceil(it.totalCones)),
        unitPrice,
      };
    });
  });

  const currencySymbol = currency === 'USD' ? '$' : 'Rs.';

  const allTotal = useMemo(
    () =>
      items.reduce(
        (sum, row) => sum + (Number(row.qty) || 0) * (Number(row.unitPrice) || 0),
        0
      ),
    [items]
  );

  const handleToggleRounding = (nextRoundUp: boolean) => {
    setRoundUpCones(nextRoundUp);
    setItems((prev) =>
      prev.map((row) =>
        row.exactCones > 0
          ? {
              ...row,
              qty: nextRoundUp
                ? Math.max(1, Math.ceil(row.exactCones))
                : Number(row.exactCones.toFixed(2)),
            }
          : row
      )
    );
  };

  const handleSupplierPresetChange = (presetId: string) => {
    setSupplierPresetId(presetId);
    const found = SUPPLIER_PRESETS.find((p) => p.id === presetId);
    if (found && found.id !== 'custom') {
      setToLines(found.toLines);
      setAttn(found.attn);
    }
  };

  const persistSupplierAndPrices = () => {
    try {
      localStorage.setItem(
        STORAGE_PO_SUPPLIER_KEY,
        JSON.stringify({ toLines, attn })
      );
      items.forEach((row) => {
        if (row.unitPrice > 0) {
          savePriceToMap(row.shadeType, row.lengthLabel, row.threadNo, row.unitPrice);
        }
      });
    } catch {
      // Ignore storage error
    }
  };

  const handleUpdateLine = <K extends keyof PurchaseOrderLineItem>(
    idx: number,
    field: K,
    value: PurchaseOrderLineItem[K]
  ) => {
    setItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const updated = { ...row, [field]: value };
        if (field === 'shadeType' || field === 'lengthLabel') {
          const priceMap = loadSavedPriceMap();
          const saved =
            priceMap[
              `${updated.shadeType.trim().toLowerCase()}||${updated.lengthLabel.trim().toLowerCase()}`
            ];
          if (Number.isFinite(saved) && row.unitPrice === 0) {
            updated.unitPrice = Number(saved);
          }
        }
        return updated;
      })
    );
  };

  const handleAddBlankLine = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `po-line-custom-${Date.now()}`,
        shadeType: 'PERMA SPUN',
        tkt: '120',
        lengthLabel: '2500m',
        threadNo: '',
        colorHint: 'Custom',
        exactCones: 0,
        qty: 1,
        unitPrice: 1.14,
      },
    ]);
  };

  const handleRemoveLine = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleResetFromStyle = () => {
    const priceMap = loadSavedPriceMap();
    setItems(
      summaryItems.map((it, idx) => {
        const { shadeType, lengthLabel, unitPrice } = inferDefaultShadeAndPrice(it, priceMap);
        return {
          id: `po-line-reset-${idx}-${it.shade}-${it.cLen}`,
          shadeType,
          tkt: '120',
          lengthLabel,
          threadNo: it.shade === '—' ? it.color : it.shade,
          colorHint: it.color,
          exactCones: it.totalCones,
          qty: roundUpCones
            ? Math.max(1, Math.ceil(it.totalCones))
            : Number(it.totalCones.toFixed(2)),
          unitPrice,
        };
      })
    );
  };

  const safeFileSlug = (source.styleCode || source.styleName || 'style')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .toLowerCase();
  const safePoSlug = poNo.replace(/[^a-zA-Z0-9_-]+/g, '-');

  const handlePrintPo = () => {
    persistSupplierAndPrices();
    bumpPoSeqStorage(poNo);
    const html = buildPurchaseOrderDocumentHtml({
      toLines,
      attn,
      poDate,
      poNo,
      currency,
      currencySymbol,
      items,
      allTotal,
      footerNote,
      autoPrint: true,
    });
    const win = window.open('', '_blank', 'width=900,height=920');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
  };

  const handleDownloadWordDoc = () => {
    persistSupplierAndPrices();
    bumpPoSeqStorage(poNo);
    const html = buildPurchaseOrderDocumentHtml({
      toLines,
      attn,
      poDate,
      poNo,
      currency,
      currencySymbol,
      items,
      allTotal,
      footerNote,
      autoPrint: false,
    });
    const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PO-${safePoSlug}-${safeFileSlug}.doc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsv = () => {
    persistSupplierAndPrices();
    const esc = (v: string | number) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const rows: string[][] = [
      ['DINUSHA EMBROIDERY INTERNATIONAL PVT(LTD) — PURCHASE ORDER'],
      ['PO NO', `PO NO-${poNo}`, 'DATE', poDate, 'Style', `${source.styleCode} ${source.styleName}`.trim()],
      ['TO', toLines.replace(/\n+/g, ', '), 'ATTN', attn],
      [],
      ['Shade', 'TKT', 'Length', 'THREAD NO', 'Color Ref', 'QTY (Cones)', `Price (${currency})`, `Total (${currency})`],
      ...items.map((row) => [
        row.shadeType,
        row.tkt,
        row.lengthLabel,
        row.threadNo,
        row.colorHint,
        String(row.qty),
        (Number(row.unitPrice) || 0).toFixed(2),
        ((Number(row.qty) || 0) * (Number(row.unitPrice) || 0)).toFixed(2),
      ]),
      ['All Total', '', '', '', '', '', '', allTotal.toFixed(2)],
    ];
    const csv = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PO-${safePoSlug}-${safeFileSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toDisplayLines = toLines
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-start justify-center overflow-y-auto p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Thread Purchase Order Sheet Generator"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-slate-100 rounded-2xl border border-slate-300 shadow-2xl overflow-hidden my-2"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar */}
        <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileSpreadsheet className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-extrabold uppercase tracking-wider truncate">
                Thread Purchase Order Sheet —{' '}
                {source.styleCode ? `${source.styleCode} (${source.styleName})` : source.styleName}
              </div>
              <div className="text-[10px] text-slate-400">
                {source.company} • {items.length} Thread Line(s) • Total Cones:{' '}
                {items.reduce((s, r) => s + (Number(r.qty) || 0), 0)} • All Total: {currencySymbol}
                {allTotal.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadWordDoc}
              className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition shadow-sm"
              title="Download as editable MS Word (.doc) matching paper PO"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Download Word (.doc)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition shadow-sm"
              title="Download as Excel / CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Excel (.csv)</span>
            </button>
            <button
              type="button"
              onClick={handlePrintPo}
              className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition shadow-sm"
              title="Print or Save as PDF"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PO Generator"
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {/* Interactive Editor Controls */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div className="text-xs font-extrabold uppercase tracking-wider text-persian-800">
                1. Edit PO Header, Supplier &amp; Cone Prices
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={roundUpCones}
                    onChange={(e) => handleToggleRounding(e.target.checked)}
                    className="rounded accent-persian-700"
                  />
                  <span>Whole Cones Round-Up (Math.ceil)</span>
                </label>
                <button
                  type="button"
                  onClick={handleResetFromStyle}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset from Counted Cones
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    Supplier (TO :-)
                  </label>
                  <select
                    value={supplierPresetId}
                    onChange={(e) => handleSupplierPresetChange(e.target.value)}
                    className="text-[11px] font-bold bg-slate-50 border border-slate-300 rounded px-2 py-0.5 outline-none"
                  >
                    {supplierPresetId === 'saved' && (
                      <option value="saved">Last Used Supplier</option>
                    )}
                    {SUPPLIER_PRESETS.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.label}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  rows={4}
                  value={toLines}
                  onChange={(e) => setToLines(e.target.value)}
                  placeholder="Supplier Name & Address (one line per row)"
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-semibold outline-none focus:border-persian-500"
                />
              </div>

              <div className="md:col-span-4 space-y-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    ATTN :-
                  </label>
                  <input
                    type="text"
                    value={attn}
                    onChange={(e) => setAttn(e.target.value)}
                    placeholder="Mr. Ravindra.Thilakarathna"
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-semibold outline-none focus:border-persian-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Footer Note (Cusdec / Proforma Clause)
                  </label>
                  <input
                    type="text"
                    value={footerNote}
                    onChange={(e) => setFooterNote(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-semibold outline-none focus:border-persian-500"
                  />
                </div>
              </div>

              <div className="md:col-span-3 space-y-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    DATE :-
                  </label>
                  <input
                    type="text"
                    value={poDate}
                    onChange={(e) => setPoDate(e.target.value)}
                    placeholder="2026.11.17"
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono font-bold outline-none focus:border-persian-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      PO NO-
                    </label>
                    <input
                      type="text"
                      value={poNo}
                      onChange={(e) => setPoNo(e.target.value)}
                      placeholder="2026/20"
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono font-bold outline-none focus:border-persian-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Currency
                    </label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value as 'USD' | 'LKR')}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-bold outline-none focus:border-persian-500"
                    >
                      <option value="USD">USD ($)</option>
                      <option value="LKR">LKR (Rs.)</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Editable PO Lines */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase text-slate-600">
                    <th className="p-2">Shade</th>
                    <th className="p-2 w-20">TKT</th>
                    <th className="p-2 w-24">Length</th>
                    <th className="p-2">THREAD NO</th>
                    <th className="p-2 w-28">QTY (Cones)</th>
                    <th className="p-2 w-28">Price ({currency})</th>
                    <th className="p-2 w-28 text-right">Total ({currency})</th>
                    <th className="p-2 w-10 text-center">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((row, idx) => {
                    const rowTotal = (Number(row.qty) || 0) * (Number(row.unitPrice) || 0);
                    return (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="p-1.5">
                          <input
                            type="text"
                            list={`shade-list-${idx}`}
                            value={row.shadeType}
                            onChange={(e) => handleUpdateLine(idx, 'shadeType', e.target.value)}
                            className="w-full bg-white border border-slate-200 rounded px-2 py-1 text-xs font-bold"
                          />
                          <datalist id={`shade-list-${idx}`}>
                            {SHADE_TYPE_OPTIONS.map((opt) => (
                              <option key={opt} value={opt} />
                            ))}
                          </datalist>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={row.tkt}
                            onChange={(e) => handleUpdateLine(idx, 'tkt', e.target.value)}
                            className="w-full bg-white border border-slate-200 rounded px-2 py-1 text-xs font-mono text-center font-bold"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={row.lengthLabel}
                            onChange={(e) => handleUpdateLine(idx, 'lengthLabel', e.target.value)}
                            className="w-full bg-white border border-slate-200 rounded px-2 py-1 text-xs font-mono text-center font-bold"
                          />
                        </td>
                        <td className="p-1.5">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={row.threadNo}
                              onChange={(e) => handleUpdateLine(idx, 'threadNo', e.target.value)}
                              placeholder="Thread No"
                              className="w-full bg-white border border-slate-200 rounded px-2 py-1 text-xs font-mono font-bold"
                            />
                            {row.colorHint && (
                              <span className="text-[10px] text-slate-400 shrink-0 hidden sm:inline">
                                ({row.colorHint})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={row.qty}
                            onChange={(e) =>
                              handleUpdateLine(idx, 'qty', Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full bg-white border border-slate-200 rounded px-2 py-1 text-xs font-mono font-black text-persian-800 text-center"
                          />
                          {row.exactCones > 0 && (
                            <div className="text-[9px] text-slate-400 text-center font-mono">
                              Calc: {row.exactCones.toFixed(2)}
                            </div>
                          )}
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={row.unitPrice}
                            onChange={(e) =>
                              handleUpdateLine(
                                idx,
                                'unitPrice',
                                Math.max(0, parseFloat(e.target.value) || 0)
                              )
                            }
                            className="w-full bg-amber-50/70 border border-amber-300 rounded px-2 py-1 text-xs font-mono font-bold text-right"
                          />
                        </td>
                        <td className="p-1.5 text-right font-mono font-black text-slate-800">
                          {currencySymbol}
                          {rowTotal.toFixed(2)}
                        </td>
                        <td className="p-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveLine(idx)}
                            className="text-rose-400 hover:text-rose-600 p-1 cursor-pointer"
                            title="Remove row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleAddBlankLine}
                className="px-3 py-1.5 rounded-lg bg-persian-50 hover:bg-persian-100 text-persian-800 border border-persian-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Extra Thread Row
              </button>
              <div className="text-xs font-black text-slate-800 font-mono">
                All Total: {currencySymbol}
                {allTotal.toFixed(2)}
              </div>
            </div>
          </div>

          {/* 2. Exact Paper Purchase Order Live Preview */}
          <div className="bg-white rounded-xl border border-slate-300 shadow-sm p-6 sm:p-10 text-black font-serif max-w-3xl mx-auto">
            {/* Company Letterhead */}
            <div className="text-center leading-snug mb-5">
              <div className="text-lg sm:text-xl font-bold tracking-wide">
                DINUSHA EMBROIDERY INTERNATIONAL PVT(LTD)
              </div>
              <div className="text-xs sm:text-sm">NO.177/5, NEW KANDY ROAD</div>
              <div className="text-xs sm:text-sm">WELIVERIYA WEST WELIWERIYA.</div>
              <div className="text-xs sm:text-sm">TEL : 0332256157</div>
              <div className="text-xs sm:text-sm">E-MAIL :dinushaemb@gmail.com</div>
            </div>

            <div className="text-center font-bold text-sm sm:text-base tracking-wider my-4">
              PURCHASE ORDER
            </div>

            <div className="flex flex-wrap justify-between items-start gap-4 text-xs sm:text-[13px] leading-snug mb-4">
              <div>
                {toDisplayLines.map((line, i) => (
                  <div key={i} className={i === 0 ? '' : 'pl-6'}>
                    {i === 0 ? `TO :- ${line}` : line}
                  </div>
                ))}
              </div>
              <div className="font-bold min-w-[170px]">
                <div>DATE :- {poDate}</div>
                <div>PO NO-{poNo}</div>
              </div>
            </div>

            {attn.trim() && <div className="text-xs sm:text-[13px] mb-4">ATTN :-{attn.trim()}</div>}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse border border-black text-xs sm:text-[13px]">
                <thead>
                  <tr>
                    <th className="border border-black px-2 py-1.5 font-normal text-center">Shade</th>
                    <th className="border border-black px-2 py-1.5 font-normal text-center">TKT</th>
                    <th className="border border-black px-2 py-1.5 font-normal text-center">Length</th>
                    <th className="border border-black px-2 py-1.5 font-normal text-center">
                      THREAD
                      <br />
                      NO
                    </th>
                    <th className="border border-black px-2 py-1.5 font-normal text-center">QTY</th>
                    <th className="border border-black px-2 py-1.5 font-normal text-center">
                      Price
                      <br />({currency})
                    </th>
                    <th className="border border-black px-2 py-1.5 font-normal text-center">
                      Total
                      <br />({currency})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => {
                    const rowTotal = (Number(row.qty) || 0) * (Number(row.unitPrice) || 0);
                    return (
                      <tr key={row.id}>
                        <td className="border border-black px-2 py-1 text-center">
                          {row.shadeType}
                        </td>
                        <td className="border border-black px-2 py-1 text-center">{row.tkt}</td>
                        <td className="border border-black px-2 py-1 text-center">
                          {row.lengthLabel}
                        </td>
                        <td className="border border-black px-2 py-1 text-center">
                          {row.threadNo}
                        </td>
                        <td className="border border-black px-2 py-1 text-center">{row.qty}</td>
                        <td className="border border-black px-2 py-1">
                          <div className="flex justify-between gap-2">
                            <span>{currencySymbol}</span>
                            <span>{(Number(row.unitPrice) || 0).toFixed(2)}</span>
                          </div>
                        </td>
                        <td className="border border-black px-2 py-1 text-right">
                          {currencySymbol}
                          {rowTotal.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td className="border border-black px-2 py-1 text-center">All Total</td>
                    <td className="border border-black px-2 py-1" colSpan={5} />
                    <td className="border border-black px-2 py-1 text-right font-bold text-sm">
                      {currencySymbol}
                      {allTotal.toFixed(2)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {footerNote.trim() && (
              <div className="text-xs sm:text-[13px] mt-4">{footerNote.trim()}</div>
            )}

            <div className="mt-8 w-56 text-center text-xs sm:text-[13px]">
              <div>Thanks &amp; Best Regards</div>
              <div className="mt-10 border-t border-dotted border-black w-48 mx-auto" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
