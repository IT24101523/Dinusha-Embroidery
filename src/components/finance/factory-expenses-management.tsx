'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Boxes,
  CalendarDays,
  Cloud,
  FileCheck2,
  HardDrive,
  Image as ImageIcon,
  Receipt,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  createFinanceCogsAction,
  createFinanceOpexAction,
  deleteFinanceRecordAction,
  fetchExpensesBundleAction,
  syncLocalFinanceToCloudAction,
  type FinanceCogsLog,
  type FinanceOpexLog,
} from '@/actions/finance';
import { COGS_CATEGORIES, OPEX_CATEGORIES } from './finance-seed';
import { compressBillReceiptImage, estimateDataUrlKb } from '@/lib/image-compression';

export type ExpensesSubTab = 'cogs' | 'expense';
type PeriodFilterType = 'monthly' | 'weekly' | 'daily';

interface FactoryExpensesManagementProps {
  externalSubTab?: ExpensesSubTab;
}

interface ToastItem {
  id: number;
  message: string;
  tone: 'success' | 'info' | 'danger';
}

interface ConfirmState {
  message: string;
  onConfirm: () => void;
}

const STORAGE_KEYS = {
  cogs: 'dinusha_cogs_logs_v3',
  opex: 'dinusha_opex_logs_v3',
};

function formatLKR(amount: number, decimals = 2): string {
  return `LKR ${Number(amount || 0).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function safeReadStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(fallback) && (!Array.isArray(parsed) || parsed.length === 0)) {
      return fallback;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function FactoryExpensesManagement({
  externalSubTab,
}: FactoryExpensesManagementProps) {
  const [activeSubTab, setActiveSubTab] = useState<ExpensesSubTab>(externalSubTab || 'cogs');

  useEffect(() => {
    if (externalSubTab) setActiveSubTab(externalSubTab);
  }, [externalSubTab]);

  const [cloudReady, setCloudReady] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const currentYm = useMemo(() => todayIso.slice(0, 7), [todayIso]);

  const [filterType, setFilterType] = useState<PeriodFilterType>('monthly');
  const [filterMonth, setFilterMonth] = useState<string>(currentYm);
  const [filterWeek, setFilterWeek] = useState<number>(1);
  const [filterDate, setFilterDate] = useState<string>(todayIso);

  const [cogsLogs, setCogsLogs] = useState<FinanceCogsLog[]>([]);
  const [opexLogs, setOpexLogs] = useState<FinanceOpexLog[]>([]);

  // Material Purchases (COGS) Form
  const [cogsDate, setCogsDate] = useState(todayIso);
  const [cogsCategory, setCogsCategory] = useState(COGS_CATEGORIES[0]);
  const [cogsDesc, setCogsDesc] = useState('');
  const [cogsAmount, setCogsAmount] = useState('');

  // Utility & Bills (OPEX) Form
  const [opexDate, setOpexDate] = useState(todayIso);
  const [opexCategory, setOpexCategory] = useState('Meals and Entertainment');
  const [opexDesc, setOpexDesc] = useState('');
  const [opexAmount, setOpexAmount] = useState('');
  const [opexBillDataUrl, setOpexBillDataUrl] = useState<string | null>(null);
  const [isCompressingBill, setIsCompressingBill] = useState(false);
  const opexFileRef = useRef<HTMLInputElement>(null);

  const [receiptModalSrc, setReceiptModalSrc] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const receiptDialogRef = useRef<HTMLDialogElement>(null);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);

  const pushToast = (message: string, tone: ToastItem['tone'] = 'success') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  };

  useEffect(() => {
    let active = true;
    async function init() {
      const res = await fetchExpensesBundleAction();
      if (!active) return;

      const localCogs = safeReadStorage<FinanceCogsLog[]>(STORAGE_KEYS.cogs, []);
      const localOpex = safeReadStorage<FinanceOpexLog[]>(STORAGE_KEYS.opex, []);

      if (res.success && res.data && res.data.cloudReady) {
        setCloudReady(true);
        const mergeById = <T extends { id: string }>(cloudArr: T[], locArr: T[]): T[] => {
          const map = new Map<string, T>();
          cloudArr.forEach((x) => map.set(x.id, x));
          locArr.forEach((x) => {
            if (!map.has(x.id)) map.set(x.id, x);
          });
          return Array.from(map.values());
        };
        const mergedCogs = mergeById(res.data.cogsLogs, localCogs);
        const mergedOpex = mergeById(res.data.opexLogs, localOpex);
        setCogsLogs(mergedCogs);
        setOpexLogs(mergedOpex);

        if (
          mergedCogs.length > res.data.cogsLogs.length ||
          mergedOpex.length > res.data.opexLogs.length
        ) {
          syncLocalFinanceToCloudAction({
            cogsLogs: mergedCogs,
            opexLogs: mergedOpex,
          }).catch(() => {});
        }
      } else {
        setCloudReady(false);
        setCogsLogs(localCogs);
        setOpexLogs(localOpex);
      }
      setIsLoading(false);
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isLoading) return;
    try {
      window.localStorage.setItem(STORAGE_KEYS.cogs, JSON.stringify(cogsLogs));
      window.localStorage.setItem(STORAGE_KEYS.opex, JSON.stringify(opexLogs));
    } catch {
      // ignore storage quota errors
    }
  }, [cogsLogs, opexLogs, isLoading]);

  useEffect(() => {
    const dlg = receiptDialogRef.current;
    if (!dlg) return;
    if (receiptModalSrc && !dlg.open) dlg.showModal();
    else if (!receiptModalSrc && dlg.open) dlg.close();
  }, [receiptModalSrc]);

  useEffect(() => {
    const dlg = confirmDialogRef.current;
    if (!dlg) return;
    if (confirmState && !dlg.open) dlg.showModal();
    else if (!confirmState && dlg.open) dlg.close();
  }, [confirmState]);

  const isDateInFilter = (dateStr: string) => {
    if (!dateStr) return false;
    if (filterType === 'monthly') return dateStr.startsWith(filterMonth);
    if (filterType === 'daily') return dateStr === filterDate;
    if (filterType === 'weekly') {
      if (!dateStr.startsWith(filterMonth)) return false;
      const day = parseInt(dateStr.split('-')[2], 10);
      if (filterWeek === 1) return day >= 1 && day <= 7;
      if (filterWeek === 2) return day >= 8 && day <= 14;
      if (filterWeek === 3) return day >= 15 && day <= 21;
      if (filterWeek === 4) return day >= 22 && day <= 28;
      return day >= 29;
    }
    return true;
  };

  const filteredCogs = useMemo(
    () =>
      cogsLogs
        .filter((c) => isDateInFilter(c.date))
        .sort((a, b) => b.date.localeCompare(a.date)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cogsLogs, filterType, filterMonth, filterWeek, filterDate]
  );

  const totalCogs = useMemo(
    () => filteredCogs.reduce((sum, c) => sum + (Number(c.amount) || 0), 0),
    [filteredCogs]
  );

  const filteredOpex = useMemo(
    () =>
      opexLogs
        .filter((o) => isDateInFilter(o.date))
        .sort((a, b) => b.date.localeCompare(a.date)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [opexLogs, filterType, filterMonth, filterWeek, filterDate]
  );

  const totalOpex = useMemo(
    () => filteredOpex.reduce((sum, o) => sum + (Number(o.amount) || 0), 0),
    [filteredOpex]
  );

  const receiptsAttachedCount = useMemo(
    () => filteredOpex.filter((o) => Boolean(o.billBase64)).length,
    [filteredOpex]
  );

  const handleAddCogs = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(cogsAmount);
    if (!cogsDate || !cogsDesc.trim() || isNaN(amount) || amount <= 0) return;

    const payload = {
      date: cogsDate,
      category: cogsCategory,
      desc: cogsDesc.trim(),
      amount,
    };

    const res = await createFinanceCogsAction(payload);
    const newItem: FinanceCogsLog = res.data || { id: `cogs-${Date.now()}`, ...payload };
    setCogsLogs((prev) => [newItem, ...prev]);
    setCogsDesc('');
    setCogsAmount('');
    pushToast('Material purchase saved');
  };

  const handleDeleteCogs = (item: FinanceCogsLog) => {
    setConfirmState({
      message: `Delete material purchase "${item.desc}" (${formatLKR(item.amount)})?`,
      onConfirm: async () => {
        setCogsLogs((prev) => prev.filter((c) => c.id !== item.id));
        await deleteFinanceRecordAction('finance_cogs_logs', item.id);
        pushToast('Material purchase deleted', 'danger');
      },
    });
  };

  const handleOpexFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setOpexBillDataUrl(null);
      return;
    }
    setIsCompressingBill(true);
    try {
      const compressed = await compressBillReceiptImage(file);
      setOpexBillDataUrl(compressed);
    } catch (err) {
      setOpexBillDataUrl(null);
      if (opexFileRef.current) opexFileRef.current.value = '';
      pushToast(
        err instanceof Error ? err.message : 'Failed to process receipt photo',
        'danger'
      );
    } finally {
      setIsCompressingBill(false);
    }
  };

  const handleAddOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCompressingBill) return;
    const amount = parseFloat(opexAmount);
    if (!opexDate || !opexDesc.trim() || isNaN(amount) || amount <= 0) return;

    const payload = {
      date: opexDate,
      category: opexCategory,
      desc: opexDesc.trim(),
      amount,
      billBase64: opexBillDataUrl,
    };

    const res = await createFinanceOpexAction(payload);
    const newItem: FinanceOpexLog = res.data || { id: `opex-${Date.now()}`, ...payload };
    setOpexLogs((prev) => [newItem, ...prev]);
    setOpexDesc('');
    setOpexAmount('');
    setOpexBillDataUrl(null);
    if (opexFileRef.current) opexFileRef.current.value = '';
    pushToast('Utility / overhead bill saved');
  };

  const handleDeleteOpex = (item: FinanceOpexLog) => {
    setConfirmState({
      message: `Delete bill "${item.desc}" (${formatLKR(item.amount)})?`,
      onConfirm: async () => {
        setOpexLogs((prev) => prev.filter((o) => o.id !== item.id));
        await deleteFinanceRecordAction('finance_opex_logs', item.id);
        pushToast('Bill record deleted', 'danger');
      },
    });
  };

  const subTabs: Array<{ id: ExpensesSubTab; label: string; icon: React.ElementType }> = [
    { id: 'cogs', label: 'Material Purchases (COGS)', icon: Boxes },
    { id: 'expense', label: 'Utility & Bills Ledger (OPEX)', icon: Receipt },
  ];

  return (
    <div className="space-y-6">
      {/* HEADER + PERIOD FILTER */}
      <div className="rounded-3xl bg-gradient-to-br from-[#001a3d] via-[#002d62] to-[#132ea0] p-5 sm:p-6 text-white shadow-lg border border-blue-900/40">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-white/10 text-amber-200 border border-white/15">
                <Receipt className="w-3 h-3 text-amber-300" />
                HR &amp; Factory Cost Control
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                  cloudReady
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30'
                    : 'bg-amber-500/20 text-amber-200 border-amber-400/30'
                }`}
              >
                {cloudReady ? (
                  <>
                    <Cloud className="w-3 h-3" /> Cloud Synced
                  </>
                ) : (
                  <>
                    <HardDrive className="w-3 h-3" /> Browser Storage Mode
                  </>
                )}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight">
              Factory Expenses &amp; Bills Control
            </h2>
            <p className="text-xs text-blue-200/80">
              Record direct embroidery material purchases (COGS), utility bills, maintenance &amp; daily factory vouchers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 bg-white/10 backdrop-blur-md p-2 rounded-2xl border border-white/15">
            <CalendarDays className="w-4 h-4 text-blue-200 ml-1" />
            <select
              aria-label="Period View Type"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value as PeriodFilterType)}
              className="bg-transparent text-xs font-bold text-white outline-none cursor-pointer pr-1 [&>option]:text-slate-900"
            >
              <option value="monthly">Monthly View</option>
              <option value="weekly">Weekly View</option>
              <option value="daily">Daily View</option>
            </select>
            <div className="w-px h-5 bg-white/20" />
            {filterType === 'monthly' && (
              <input
                type="month"
                aria-label="Filter Month"
                value={filterMonth}
                onChange={(e) => setFilterMonth(e.target.value)}
                className="bg-white text-slate-900 rounded-xl px-2.5 py-1.5 text-xs font-bold outline-none cursor-pointer"
              />
            )}
            {filterType === 'weekly' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="month"
                  aria-label="Filter Month"
                  value={filterMonth}
                  onChange={(e) => setFilterMonth(e.target.value)}
                  className="bg-white text-slate-900 rounded-xl px-2.5 py-1.5 text-xs font-bold outline-none cursor-pointer"
                />
                <select
                  aria-label="Filter Week"
                  value={filterWeek}
                  onChange={(e) => setFilterWeek(Number(e.target.value))}
                  className="bg-white text-slate-900 rounded-xl px-2.5 py-1.5 text-xs font-bold outline-none cursor-pointer"
                >
                  <option value={1}>Week 1 (1st–7th)</option>
                  <option value={2}>Week 2 (8th–14th)</option>
                  <option value={3}>Week 3 (15th–21st)</option>
                  <option value={4}>Week 4 (22nd–28th)</option>
                  <option value={5}>Week 5 (29th+)</option>
                </select>
              </div>
            )}
            {filterType === 'daily' && (
              <input
                type="date"
                aria-label="Filter Date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="bg-white text-slate-900 rounded-xl px-2.5 py-1.5 text-xs font-bold outline-none cursor-pointer"
              />
            )}
          </div>
        </div>

        {/* SUB-TAB PILLS */}
        <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-white/15">
          {subTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  active
                    ? 'bg-white text-[#001a3d] shadow-md'
                    : 'bg-white/10 text-blue-100 hover:bg-white/20 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* EXPENSE SUMMARY KPI CARDS (SAFE FOR HR — NO COMPANY REVENUE EXPOSED) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-slate-900 p-5 rounded-2xl border border-slate-800 text-white flex flex-col justify-between">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-extrabold text-amber-300 uppercase tracking-wider">
              Total Period Expenses
            </span>
            <Wallet className="w-4 h-4 text-amber-300" />
          </div>
          <p className="text-xl font-black text-white tabular-nums">
            {formatLKR(totalCogs + totalOpex)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1.5">Combined Material + Utility Bills</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs border-l-4 border-l-amber-500 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
              Material Purchases (COGS)
            </span>
            <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full">
              {filteredCogs.length} entries
            </span>
          </div>
          <p className="text-xl font-black text-amber-700 tabular-nums">{formatLKR(totalCogs)}</p>
          <p className="text-[11px] text-slate-400 mt-1.5">Threads, Backing, Bobbins &amp; Needles</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs border-l-4 border-l-rose-500 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
              Utility &amp; Bills (OPEX)
            </span>
            <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">
              {filteredOpex.length} bills
            </span>
          </div>
          <p className="text-xl font-black text-rose-700 tabular-nums">{formatLKR(totalOpex)}</p>
          <p className="text-[11px] text-slate-400 mt-1.5">Electricity, Transport, Meals &amp; Maint.</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs border-l-4 border-l-emerald-500 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
              Bills With Receipts
            </span>
            <FileCheck2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-xl font-black text-emerald-700 tabular-nums">
            {receiptsAttachedCount} / {filteredOpex.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-1.5">Uploaded physical bill photos</p>
        </div>
      </div>

      {/* TAB 1: MATERIAL PURCHASES (COGS) */}
      {activeSubTab === 'cogs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white p-5 rounded-2xl shadow-xs border border-slate-200/90 lg:col-span-1 h-fit">
            <h3 className="font-extrabold mb-4 text-xs uppercase text-slate-600 flex items-center gap-2">
              <Boxes className="w-4 h-4 text-amber-500" /> Log Material Purchase (COGS)
            </h3>
            <form onSubmit={handleAddCogs} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Date *</label>
                <input
                  type="date"
                  value={cogsDate}
                  onChange={(e) => setCogsDate(e.target.value)}
                  required
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Material Category *
                </label>
                <select
                  value={cogsCategory}
                  onChange={(e) => setCogsCategory(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold outline-none focus:border-amber-500 cursor-pointer"
                >
                  {COGS_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Supplier / Purchase Details *
                </label>
                <input
                  type="text"
                  value={cogsDesc}
                  onChange={(e) => setCogsDesc(e.target.value)}
                  placeholder="e.g. Madeira Thread 50 Cones / Backing 10 Rolls"
                  required
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Total Amount (LKR) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cogsAmount}
                  onChange={(e) => setCogsAmount(e.target.value)}
                  required
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-amber-700 outline-none focus:border-amber-500"
                />
              </div>
              <button
                type="submit"
                className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold p-2.5 rounded-xl text-xs shadow-sm transition-all cursor-pointer"
              >
                Save Material Purchase
              </button>
            </form>
          </div>

          <div className="bg-white p-5 rounded-2xl shadow-xs border border-slate-200/90 lg:col-span-2">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-extrabold text-xs uppercase text-slate-600">
                Direct Material Purchases Ledger
              </h3>
              <span className="text-xs font-bold text-amber-800 bg-amber-50 px-3 py-1 rounded-full border border-amber-200">
                Total: {formatLKR(totalCogs)}
              </span>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label="Direct Material Purchases"
              className="overflow-x-auto rounded-xl border border-slate-200 max-h-[520px]"
            >
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600 uppercase font-bold border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="p-3">Date</th>
                    <th className="p-3">Category</th>
                    <th className="p-3">Supplier &amp; Details</th>
                    <th className="p-3 text-right">Amount (LKR)</th>
                    <th className="p-3 text-center">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCogs.length > 0 ? (
                    filteredCogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="p-3 text-slate-500 font-mono text-[11px]">{log.date}</td>
                        <td className="p-3">
                          <span className="bg-amber-50 text-amber-800 font-bold px-2 py-0.5 rounded text-[10px]">
                            {log.category}
                          </span>
                        </td>
                        <td className="p-3 font-semibold text-slate-700">{log.desc}</td>
                        <td className="p-3 font-bold text-amber-700 text-right tabular-nums">
                          {formatLKR(log.amount)}
                        </td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            aria-label="Delete material cost"
                            onClick={() => handleDeleteCogs(log)}
                            className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        No material purchases logged for selected period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: UTILITY & BILLS LEDGER (OPEX) */}
      {activeSubTab === 'expense' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white p-5 rounded-2xl shadow-xs border border-slate-200/90 lg:col-span-1 h-fit">
            <h3 className="font-extrabold mb-4 text-xs uppercase text-slate-600 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-rose-500" /> Log Utility / Factory Bill (OPEX)
            </h3>
            <form onSubmit={handleAddOpex} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Date *</label>
                <input
                  type="date"
                  value={opexDate}
                  onChange={(e) => setOpexDate(e.target.value)}
                  required
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold outline-none focus:border-rose-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Expense Category *
                </label>
                <select
                  value={opexCategory}
                  onChange={(e) => setOpexCategory(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold outline-none focus:border-rose-500 cursor-pointer"
                >
                  {OPEX_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Description / Vendor *
                </label>
                <input
                  type="text"
                  value={opexDesc}
                  onChange={(e) => setOpexDesc(e.target.value)}
                  placeholder="e.g. CEB Electricity Bill / Staff Tea & Refreshments"
                  required
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold outline-none focus:border-rose-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Total Amount (LKR) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={opexAmount}
                  onChange={(e) => setOpexAmount(e.target.value)}
                  required
                  className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-rose-700 outline-none focus:border-rose-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Attach Physical Bill / Receipt Photo (Optional)
                </label>
                <input
                  ref={opexFileRef}
                  type="file"
                  accept="image/*"
                  onChange={handleOpexFileChange}
                  className="w-full text-[10px] text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[10px] file:font-bold file:bg-slate-200 file:text-slate-700 hover:file:bg-slate-300 cursor-pointer"
                />
                {isCompressingBill ? (
                  <p className="mt-1 text-[10px] font-semibold text-slate-500">
                    Compressing receipt image...
                  </p>
                ) : opexBillDataUrl ? (
                  <p className="mt-1 text-[10px] font-semibold text-emerald-700">
                    Optimized &amp; ready ({estimateDataUrlKb(opexBillDataUrl)} KB)
                  </p>
                ) : (
                  <p className="mt-1 text-[10px] text-slate-400">
                    Auto-compressed (~100 KB) to save cloud storage
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={isCompressingBill}
                className="w-full bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white font-bold p-2.5 rounded-xl text-xs shadow-sm transition-all cursor-pointer"
              >
                {isCompressingBill ? 'Optimizing Photo...' : 'Save Bill Record'}
              </button>
            </form>
          </div>

          <div className="bg-white p-5 rounded-2xl shadow-xs border border-slate-200/90 lg:col-span-2">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-extrabold text-xs uppercase text-slate-600">
                Utility &amp; Bills Ledger (OPEX)
              </h3>
              <span className="text-xs font-bold text-rose-700 bg-rose-50 px-3 py-1 rounded-full border border-rose-200">
                Total: {formatLKR(totalOpex)}
              </span>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label="OPEX and Bills Ledger"
              className="overflow-x-auto rounded-xl border border-slate-200 max-h-[520px]"
            >
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600 uppercase font-bold border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="p-3">Date</th>
                    <th className="p-3">Category</th>
                    <th className="p-3">Description / Vendor</th>
                    <th className="p-3 text-right">Amount (LKR)</th>
                    <th className="p-3 text-center">Receipt</th>
                    <th className="p-3 text-center">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOpex.length > 0 ? (
                    filteredOpex.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="p-3 text-slate-500 font-mono text-[11px]">{log.date}</td>
                        <td className="p-3 font-semibold text-slate-700">{log.category}</td>
                        <td className="p-3 text-slate-600">{log.desc}</td>
                        <td className="p-3 font-bold text-rose-700 text-right tabular-nums">
                          {formatLKR(log.amount)}
                        </td>
                        <td className="p-3 text-center">
                          {log.billBase64 ? (
                            <button
                              type="button"
                              onClick={() => setReceiptModalSrc(log.billBase64)}
                              className="inline-flex items-center gap-1 text-[10px] bg-slate-100 border border-slate-300 text-slate-700 px-2.5 py-1 rounded-lg font-bold hover:bg-slate-200 cursor-pointer"
                            >
                              <ImageIcon className="w-3 h-3 text-[#1c39bb]" /> View
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-300">No File</span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            aria-label="Delete bill"
                            onClick={() => handleDeleteOpex(log)}
                            className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-400">
                        No utility or overhead bills logged for selected period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* RECEIPT VIEWER MODAL */}
      <dialog
        ref={receiptDialogRef}
        onClose={() => setReceiptModalSrc(null)}
        className="m-auto w-full max-w-2xl rounded-2xl bg-white p-0 shadow-2xl border border-slate-200 backdrop:bg-slate-950/60"
      >
        {receiptModalSrc && (
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h4 className="text-sm font-black text-slate-900">Attached Bill / Receipt</h4>
              <button
                type="button"
                onClick={() => setReceiptModalSrc(null)}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={receiptModalSrc}
              alt="Bill Receipt"
              className="max-h-[72vh] w-auto mx-auto rounded-xl border border-slate-200 object-contain"
            />
          </div>
        )}
      </dialog>

      {/* DELETE CONFIRMATION MODAL */}
      <dialog
        ref={confirmDialogRef}
        onClose={() => setConfirmState(null)}
        className="m-auto w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl border border-slate-200 backdrop:bg-slate-950/60"
      >
        {confirmState && (
          <div className="space-y-4">
            <h4 className="text-sm font-black text-slate-900">Confirm Deletion</h4>
            <p className="text-xs text-slate-600">{confirmState.message}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  confirmState.onConfirm();
                  setConfirmState(null);
                }}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* TOASTS */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 space-y-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-2.5 rounded-xl shadow-lg text-xs font-bold text-white ${
                t.tone === 'danger'
                  ? 'bg-rose-600'
                  : t.tone === 'info'
                  ? 'bg-blue-600'
                  : 'bg-emerald-600'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
