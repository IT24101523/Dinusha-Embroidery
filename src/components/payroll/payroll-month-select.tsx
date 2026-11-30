'use client';

import React, { useEffect, useMemo, useState } from 'react';

export const PAYROLL_MONTHS: Array<{ en: string; si: string }> = [
  { en: 'January', si: 'ජනවාරි' },
  { en: 'February', si: 'පෙබරවාරි' },
  { en: 'March', si: 'මාර්තු' },
  { en: 'April', si: 'අප්‍රේල්' },
  { en: 'May', si: 'මැයි' },
  { en: 'June', si: 'ජූනි' },
  { en: 'July', si: 'ජූලි' },
  { en: 'August', si: 'අගෝස්තු' },
  { en: 'September', si: 'සැප්තැම්බර්' },
  { en: 'October', si: 'ඔක්තෝබර්' },
  { en: 'November', si: 'නොවැම්බර්' },
  { en: 'December', si: 'දෙසැම්බර්' },
];

const SESSION_PAYROLL_MONTH_KEY = 'dinusha_active_payroll_month';

export function getCurrentPayrollMonthLabel(): string {
  const now = new Date();
  const m = PAYROLL_MONTHS[now.getMonth()]?.en || 'January';
  return `${m} ${now.getFullYear()}`;
}

function parsePayrollMonth(raw: string): { monthName: string; year: number } {
  const parts = String(raw || '').trim().split(/\s+/);
  const candidateMonth = parts[0] || '';
  const candidateYear = parseInt(parts[1] || '', 10);
  const validMonth = PAYROLL_MONTHS.find(
    (m) => m.en.toLowerCase() === candidateMonth.toLowerCase()
  )?.en;
  const now = new Date();
  return {
    monthName: validMonth || PAYROLL_MONTHS[now.getMonth()]?.en || 'January',
    year: Number.isFinite(candidateYear) && candidateYear >= 2020 ? candidateYear : now.getFullYear(),
  };
}

export function useSharedPayrollMonth(initialOverride?: string): [string, (next: string) => void] {
  const [month, setMonthState] = useState<string>(() => {
    if (initialOverride) return initialOverride;
    if (typeof window !== 'undefined') {
      try {
        const saved = window.sessionStorage.getItem(SESSION_PAYROLL_MONTH_KEY);
        if (saved && saved.trim()) return saved;
      } catch {
        // ignore
      }
    }
    return getCurrentPayrollMonthLabel();
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(SESSION_PAYROLL_MONTH_KEY, month);
    } catch {
      // ignore
    }
  }, [month]);

  const setMonth = (next: string) => {
    setMonthState(next);
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem(SESSION_PAYROLL_MONTH_KEY, next);
      } catch {
        // ignore
      }
    }
  };

  return [month, setMonth];
}

interface PayrollMonthSelectProps {
  value: string;
  onChange: (nextMonthYear: string) => void;
  variant?: 'dark' | 'light';
  showSinhala?: boolean;
}

export function PayrollMonthSelect({
  value,
  onChange,
  variant = 'dark',
  showSinhala = false,
}: PayrollMonthSelectProps) {
  const { monthName, year } = useMemo(() => parsePayrollMonth(value), [value]);

  const years = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const minY = 2025;
    const maxY = Math.max(2032, currentYear + 5, year + 1);
    const arr: number[] = [];
    for (let y = minY; y <= maxY; y++) arr.push(y);
    return arr;
  }, [year]);

  if (variant === 'light') {
    return (
      <div className="grid grid-cols-7 gap-1.5 w-full">
        <select
          aria-label="Payroll Month"
          value={monthName}
          onChange={(e) => onChange(`${e.target.value} ${year}`)}
          className="col-span-4 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 bg-white text-slate-900 cursor-pointer"
        >
          {PAYROLL_MONTHS.map((m) => (
            <option key={m.en} value={m.en}>
              {showSinhala ? `${m.en} (${m.si})` : m.en}
            </option>
          ))}
        </select>
        <select
          aria-label="Payroll Year"
          value={year}
          onChange={(e) => onChange(`${monthName} ${e.target.value}`)}
          className="col-span-3 px-2 py-1.5 text-xs font-bold border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 bg-white text-slate-900 cursor-pointer"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-1.5">
      <select
        aria-label="Payroll Month"
        value={monthName}
        onChange={(e) => onChange(`${e.target.value} ${year}`)}
        className="bg-transparent border-none text-white font-bold focus:outline-hidden cursor-pointer [&>option]:text-slate-900"
      >
        {PAYROLL_MONTHS.map((m) => (
          <option key={m.en} value={m.en}>
            {showSinhala ? `${m.en} (${m.si})` : m.en}
          </option>
        ))}
      </select>
      <span className="text-white/30">•</span>
      <select
        aria-label="Payroll Year"
        value={year}
        onChange={(e) => onChange(`${monthName} ${e.target.value}`)}
        className="bg-transparent border-none text-amber-300 font-extrabold focus:outline-hidden cursor-pointer [&>option]:text-slate-900"
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}
