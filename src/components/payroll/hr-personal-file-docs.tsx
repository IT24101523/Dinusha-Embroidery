'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { EmployeeEntity, isNonEpfEmployee } from '@/modules/payroll/domain/entities';
import {
  FileText,
  Printer,
  Search,
  Pencil,
  RotateCcw,
} from 'lucide-react';

export type HrDocKey = 'appointment' | 'confirmation' | 'promotion' | 'personalInfo';

interface HrPersonalFileDocsProps {
  employees: EmployeeEntity[];
  initialEmployeeId?: string | null;
  onEditEmployee?: (emp: EmployeeEntity) => void;
}

const JOB_ROLES_LIST = [
  'Production Supervisor',
  'Embroidery Machine Operator',
  'Machine Helper',
  'Final quality Checker',
  'Checker',
  'Trimmer',
  'Maintenance Technician',
  'Packing Staff',
  'HR Assistant',
];

const DOC_TABS: Array<{
  key: HrDocKey;
  titleSi: string;
  titleEn: string;
  pagesLabel: string;
}> = [
  {
    key: 'appointment',
    titleSi: '1. පත්වීමේ ලිපිය',
    titleEn: 'Appointment Letter',
    pagesLabel: '2 Pages',
  },
  {
    key: 'confirmation',
    titleSi: '2. සේවය ස්ථිර කිරීම',
    titleEn: 'Confirmation Letter',
    pagesLabel: '1 Page',
  },
  {
    key: 'promotion',
    titleSi: '3. තනතුර සඳහා උසස් කිරීම',
    titleEn: 'Promotion Letter',
    pagesLabel: '1 Page',
  },
  {
    key: 'personalInfo',
    titleSi: '4. පෞද්ගලික තොරතුරු පත්‍රිකාව',
    titleEn: 'Personal Info Form',
    pagesLabel: '1 Page',
  },
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addMonthsIso(isoDate: string | null | undefined, months: number): string {
  if (!isoDate) return '';
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return '';
  parsed.setMonth(parsed.getMonth() + months);
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function splitDateParts(isoDate: string): { yy: string; mm: string; dd: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!m) return { yy: '', mm: '', dd: '' };
  return {
    yy: m[1].startsWith('20') ? m[1].slice(2) : m[1],
    mm: m[2],
    dd: m[3],
  };
}

function formatDisplayDate(isoDate: string | null | undefined): string {
  const v = (isoDate || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return v;
  return `${m[1]}/${m[2]}/${m[3]}`;
}

function formatSalaryRs(amount: number | string): string {
  const num = typeof amount === 'number' ? amount : Number(String(amount).replace(/,/g, ''));
  if (!Number.isFinite(num) || num <= 0) return '';
  return `${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}/=`;
}

function formatGenderSinhala(gender: string | null | undefined): string {
  if (!gender) return '';
  if (gender === 'Male') return 'පුරුෂ (Male)';
  if (gender === 'Female') return 'ස්ත්‍රී (Female)';
  return gender;
}

function formatMaritalSinhala(status: string | null | undefined): string {
  if (!status) return '';
  if (status === 'Single') return 'අවිවාහක (Single)';
  if (status === 'Married') return 'විවාහක (Married)';
  return status;
}

function LetterheadShell({ children }: { children: React.ReactNode }) {
  return (
    <article className="hr-a4-page relative bg-white text-slate-950 shadow-md border border-slate-200 mx-auto print:shadow-none print:border-0">
      {/* Exact Background Watermark (Center of Page) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center z-0"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/dinusha-logo.jpg"
          alt=""
          className="w-[116mm] h-[116mm] rounded-full object-cover opacity-[0.09]"
        />
      </div>

      {/* Page Inner Margin Frame */}
      <div className="relative z-10 flex flex-col justify-between h-full px-[14mm] pt-[8mm] pb-[9mm]">
        {/* Top Teal Company Header */}
        <header className="bg-[#007c96] text-white px-[6mm] py-[3.2mm] flex items-center gap-[5mm] shrink-0">
          <div className="w-[21mm] h-[21mm] rounded-full border-2 border-white overflow-hidden shrink-0 bg-[#0097B2]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/dinusha-logo.jpg"
              alt="Dinusha Embroidery Logo"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="flex-1 text-center pr-[14mm] leading-tight">
            <h1 className="text-[15.5pt] font-bold tracking-wide uppercase">
              DINUSHA EMBROIDERY
            </h1>
            <p className="text-[8.6pt] font-normal mt-[0.5mm]">
              NO 177/5, NEW KANDY ROAD, WELIVERIYA WEST, WELIVERIYA.
            </p>
            <p className="text-[8.6pt] font-normal">0332 256 157 / 0777 748 849</p>
            <p className="text-[8.6pt] font-normal">dinushaemb@gmail.com</p>
          </div>
        </header>

        {/* Body Content */}
        <div className="flex-1 pt-[6.5mm] pb-[4mm] text-[10.4pt] leading-[1.48] text-slate-950">
          {children}
        </div>

        {/* Bottom Teal Footer Bar */}
        <footer className="bg-[#007c96] text-white h-[6mm] px-[4mm] flex items-center justify-end text-[9.5pt] font-bold shrink-0">
          <span>»</span>
        </footer>
      </div>
    </article>
  );
}

function DottedFill({
  value,
  minWidthClass = 'min-w-[42mm]',
  align = 'left',
}: {
  value?: string | null;
  minWidthClass?: string;
  align?: 'left' | 'center';
}) {
  const clean = (value || '').trim();
  return (
    <span
      className={`inline-block border-b border-dotted border-slate-900 px-1.5 leading-[1.2] ${minWidthClass} ${
        align === 'center' ? 'text-center' : 'text-left'
      } ${clean ? 'font-semibold text-slate-950' : 'text-transparent select-none'}`}
    >
      {clean || '.'}
    </span>
  );
}

function YearSplitDateLine({
  prefixLabel,
  isoDate,
}: {
  prefixLabel?: string;
  isoDate: string;
}) {
  const { yy, mm, dd } = splitDateParts(isoDate);
  return (
    <div className="text-[10.5pt] leading-[1.6]">
      {prefixLabel ? <span>{prefixLabel} </span> : null}
      <span>20</span>
      <DottedFill value={yy} minWidthClass="min-w-[14mm]" align="center" />
      <span className="mx-1">/</span>
      <DottedFill value={mm} minWidthClass="min-w-[12mm]" align="center" />
      <span className="mx-1">/</span>
      <DottedFill value={dd} minWidthClass="min-w-[12mm]" align="center" />
    </div>
  );
}

export function HrPersonalFileDocs({
  employees,
  initialEmployeeId,
  onEditEmployee,
}: HrPersonalFileDocsProps) {
  const controlId = useId();
  const epfEmployees = useMemo(
    () =>
      employees
        .filter((e) => e.isActive && !isNonEpfEmployee(e))
        .sort((a, b) => a.epfNo - b.epfNo),
    [employees]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState<string>(
    () => initialEmployeeId || epfEmployees[0]?.id || ''
  );
  const [activeDoc, setActiveDoc] = useState<HrDocKey>('appointment');
  const [printingAll, setPrintingAll] = useState(false);

  useEffect(() => {
    if (initialEmployeeId && epfEmployees.some((e) => e.id === initialEmployeeId)) {
      setSelectedEmpId(initialEmployeeId);
    }
  }, [initialEmployeeId, epfEmployees]);

  useEffect(() => {
    const handleAfterPrint = () => setPrintingAll(false);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  const filteredEpfEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return epfEmployees;
    return epfEmployees.filter(
      (e) =>
        e.fullName.toLowerCase().includes(q) ||
        String(e.epfNo).includes(q) ||
        e.nic.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q)
    );
  }, [epfEmployees, searchQuery]);

  const selectedEmployee = useMemo(
    () => epfEmployees.find((e) => e.id === selectedEmpId) || epfEmployees[0] || null,
    [epfEmployees, selectedEmpId]
  );

  // Live editable fields auto-filled from selected employee registration
  const [draftEpfNo, setDraftEpfNo] = useState('');
  const [draftFullName, setDraftFullName] = useState('');
  const [draftInitialsName, setDraftInitialsName] = useState('');
  const [draftAddress, setDraftAddress] = useState('');
  const [draftDob, setDraftDob] = useState('');
  const [draftMarital, setDraftMarital] = useState('');
  const [draftGender, setDraftGender] = useState('');
  const [draftNic, setDraftNic] = useState('');
  const [draftGnDivision, setDraftGnDivision] = useState('');
  const [draftPhone, setDraftPhone] = useState('');
  const [draftEmergencyPhone, setDraftEmergencyPhone] = useState('');
  const [draftEducation, setDraftEducation] = useState('');
  const [draftOtherDetails, setDraftOtherDetails] = useState('');
  const [draftJoinedDate, setDraftJoinedDate] = useState('');
  const [draftRole, setDraftRole] = useState('');
  const [draftSalary, setDraftSalary] = useState('');

  // Letter-specific dates & promotion details
  const [appointmentDate, setAppointmentDate] = useState<string>(getTodayIso);
  const [confirmationIssueDate, setConfirmationIssueDate] = useState<string>(getTodayIso);
  const [confirmationEffectiveDate, setConfirmationEffectiveDate] = useState<string>('');
  const [promotionIssueDate, setPromotionIssueDate] = useState<string>(getTodayIso);
  const [promotionEffectiveDate, setPromotionEffectiveDate] = useState<string>(getTodayIso);
  const [promotionPrevRole, setPromotionPrevRole] = useState<string>('');
  const [promotionNewRole, setPromotionNewRole] = useState<string>('Production Supervisor');
  const [promotionNewSalary, setPromotionNewSalary] = useState<string>('');

  const syncFromEmployee = (emp: EmployeeEntity | null) => {
    if (!emp) return;
    const joined = emp.joinedDate || '';
    const initialsWithSurname =
      [emp.initials, emp.surname].filter(Boolean).join(' ').trim() || emp.fullName;
    const sixMonths = addMonthsIso(joined, 6);

    setDraftEpfNo(String(emp.epfNo));
    setDraftFullName(emp.fullName || '');
    setDraftInitialsName(initialsWithSurname);
    setDraftAddress(emp.address || '');
    setDraftDob(emp.dob || '');
    setDraftMarital(emp.maritalStatus || '');
    setDraftGender(emp.gender || '');
    setDraftNic(emp.nic || '');
    setDraftGnDivision(emp.gnDivision || '');
    setDraftPhone(emp.phone || '');
    setDraftEmergencyPhone(emp.emergencyPhone || '');
    setDraftEducation(emp.educationalQualifications || '');
    setDraftOtherDetails(emp.otherDetails || '');
    const roleWithGrade =
      emp.role === 'Embroidery Machine Operator' && emp.grade?.trim()
        ? `${emp.role} (${emp.grade.trim()})`
        : emp.role || '';

    setDraftJoinedDate(joined);
    setDraftRole(roleWithGrade);
    setDraftSalary(emp.basicSalary ? String(emp.basicSalary) : '');

    setAppointmentDate(joined || getTodayIso());
    setConfirmationIssueDate(sixMonths || getTodayIso());
    setConfirmationEffectiveDate(sixMonths || '');
    setPromotionIssueDate(getTodayIso());
    setPromotionEffectiveDate(getTodayIso());
    setPromotionPrevRole(roleWithGrade);
    setPromotionNewRole(
      emp.role === 'Embroidery Machine Operator'
        ? 'Production Supervisor'
        : emp.role || 'Production Supervisor'
    );
    setPromotionNewSalary(emp.basicSalary ? String(emp.basicSalary) : '');
  };

  useEffect(() => {
    syncFromEmployee(selectedEmployee);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEmployee]);

  if (epfEmployees.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
        <FileText className="w-10 h-10 text-slate-300 mx-auto" />
        <h3 className="text-sm font-bold text-slate-800">No Active EPF Employees Found</h3>
        <p className="text-xs text-slate-500">
          HR Personal File documents are generated only for EPF-registered employees. Register an EPF employee first.
        </p>
      </div>
    );
  }

  const emp = selectedEmployee!;
  const activeTabMeta = DOC_TABS.find((t) => t.key === activeDoc) || DOC_TABS[0];

  const showAppointment = printingAll || activeDoc === 'appointment';
  const showConfirmation = printingAll || activeDoc === 'confirmation';
  const showPromotion = printingAll || activeDoc === 'promotion';
  const showPersonalInfo = printingAll || activeDoc === 'personalInfo';

  const handlePrintSingle = () => {
    flushSync(() => setPrintingAll(false));
    window.print();
  };

  const handlePrintAllDocs = () => {
    flushSync(() => setPrintingAll(true));
    window.print();
  };

  return (
    <div className="space-y-4">
      {/* Exact A4 Portrait Print Rules */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            .hr-sinhala-doc {
              font-family: 'Nirmala UI', 'Iskoola Pota', 'Noto Sans Sinhala', system-ui, sans-serif;
            }
            .hr-a4-page {
              width: 210mm;
              height: 297mm;
              min-height: 297mm;
              box-sizing: border-box;
              overflow: hidden;
            }
            @page {
              size: A4 portrait;
              margin: 0;
            }
            @media print {
              html, body {
                background: #ffffff !important;
                color: #000000 !important;
                margin: 0 !important;
                padding: 0 !important;
                width: 210mm !important;
                height: auto !important;
                overflow: visible !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              .hr-a4-page {
                width: 210mm !important;
                height: 297mm !important;
                min-height: 297mm !important;
                margin: 0 !important;
                border: none !important;
                box-shadow: none !important;
                break-after: page;
                page-break-after: always;
                break-inside: avoid;
                page-break-inside: avoid;
              }
              .hr-a4-page:last-of-type {
                break-after: auto;
                page-break-after: auto;
              }
            }
          `,
        }}
      />

      {/* Top Employee Selector + Individual Letter Buttons (Hidden When Printing) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#007c96] text-white flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 tracking-tight">
                HR Personal File Letters &amp; Forms (EPF Staff Only)
              </h2>
              <p className="text-[11px] text-slate-500">
                Select an EPF employee and pick each letter individually below
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onEditEmployee && (
              <button
                type="button"
                onClick={() => onEditEmployee(emp)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit Profile
              </button>
            )}
            <button
              type="button"
              onClick={handlePrintAllDocs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-[#007c96]/40 bg-cyan-50/70 hover:bg-cyan-100 text-[#00667c] transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print All 4 Docs (5 Pages)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4">
            <label
              htmlFor={`${controlId}-search`}
              className="block text-[11px] font-bold text-slate-600 uppercase mb-1"
            >
              Search EPF Staff
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                id={`${controlId}-search`}
                type="search"
                placeholder="EPF No, Name, NIC..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#007c96]"
              />
            </div>
          </div>

          <div className="md:col-span-8">
            <label
              htmlFor={`${controlId}-employee`}
              className="block text-[11px] font-bold text-slate-600 uppercase mb-1"
            >
              EPF Employee ({filteredEpfEmployees.length} Active EPF Staff)
            </label>
            <select
              id={`${controlId}-employee`}
              value={emp.id}
              onChange={(e) => setSelectedEmpId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white focus:outline-hidden focus:ring-2 focus:ring-[#007c96]"
            >
              {filteredEpfEmployees.map((e) => (
                <option key={e.id} value={e.id}>
                  EPF #{e.epfNo} — {e.fullName} ({e.role})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 4 Individual Document Buttons */}
        <div
          role="tablist"
          aria-label="Individual HR Documents"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1"
        >
          {DOC_TABS.map((tab) => {
            const active = activeDoc === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveDoc(tab.key)}
                className={`text-left px-3.5 py-2.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'bg-[#007c96] text-white border-[#007c96] shadow-xs'
                    : 'bg-slate-50/80 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold leading-tight">{tab.titleSi}</span>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md shrink-0 ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {tab.pagesLabel}
                  </span>
                </div>
                <div
                  className={`text-[10px] mt-0.5 ${
                    active ? 'text-cyan-100' : 'text-slate-500'
                  }`}
                >
                  {tab.titleEn}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Unified Preview Box: Selected Letter's Live Editable Details Directly Above Its A4 Preview */}
      <div className="bg-slate-100/80 rounded-2xl border border-slate-200/90 overflow-hidden print:bg-white print:border-0 print:rounded-none">
        {/* Editable Details Bar Directly Above Preview (Hidden When Printing) */}
        <div className="bg-white border-b border-slate-200 p-4 space-y-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-800">
                {activeTabMeta.titleSi} — Edit Details Above Preview
              </h3>
              <p className="text-[11px] text-slate-500">
                Auto-filled from <strong>EPF #{emp.epfNo}</strong> ({emp.fullName}). Any changes here update this preview immediately.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => syncFromEmployee(emp)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
              <button
                type="button"
                onClick={handlePrintSingle}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#007c96] hover:bg-[#00667c] text-white shadow-xs transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print {activeTabMeta.titleEn} (A4)
              </button>
            </div>
          </div>

          {/* Only Active Document's Editable Inputs */}
          {activeDoc === 'appointment' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div>
                <label
                  htmlFor={`${controlId}-app-date`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  ලිපියේ දිනය (Letter Date)
                </label>
                <input
                  id={`${controlId}-app-date`}
                  type="date"
                  value={appointmentDate}
                  onChange={(e) => setAppointmentDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-app-epf`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  සේවා අංකය (EPF No)
                </label>
                <input
                  id={`${controlId}-app-epf`}
                  type="text"
                  value={draftEpfNo}
                  onChange={(e) => setDraftEpfNo(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label
                  htmlFor={`${controlId}-app-name`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  නම (Employee Name)
                </label>
                <input
                  id={`${controlId}-app-name`}
                  type="text"
                  value={draftFullName}
                  onChange={(e) => setDraftFullName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-app-joined`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  බැඳුණු දිනය (Joined Date)
                </label>
                <input
                  id={`${controlId}-app-joined`}
                  type="date"
                  value={draftJoinedDate}
                  onChange={(e) => setDraftJoinedDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-app-sal`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  මූලික වැටුප (Basic LKR)
                </label>
                <input
                  id={`${controlId}-app-sal`}
                  type="number"
                  min={0}
                  step={500}
                  value={draftSalary}
                  onChange={(e) => setDraftSalary(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label
                  htmlFor={`${controlId}-app-role`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  තනතුර (Designation / Role)
                </label>
                <input
                  id={`${controlId}-app-role`}
                  list={`${controlId}-rolesList`}
                  type="text"
                  value={draftRole}
                  onChange={(e) => setDraftRole(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>
          )}

          {activeDoc === 'confirmation' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label
                  htmlFor={`${controlId}-conf-date`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  ලිපියේ දිනය (Letter Date)
                </label>
                <input
                  id={`${controlId}-conf-date`}
                  type="date"
                  value={confirmationIssueDate}
                  onChange={(e) => setConfirmationIssueDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-conf-name`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  සේවක නම (Name)
                </label>
                <input
                  id={`${controlId}-conf-name`}
                  type="text"
                  value={draftFullName}
                  onChange={(e) => setDraftFullName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label
                  htmlFor={`${controlId}-conf-addr`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  ලිපිනය (Address)
                </label>
                <input
                  id={`${controlId}-conf-addr`}
                  type="text"
                  value={draftAddress}
                  onChange={(e) => setDraftAddress(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-conf-joined`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  බැඳුණු දිනය (Joined Date)
                </label>
                <input
                  id={`${controlId}-conf-joined`}
                  type="date"
                  value={draftJoinedDate}
                  onChange={(e) => setDraftJoinedDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-conf-eff`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  ස්ථිර වන දිනය (Effective Date)
                </label>
                <input
                  id={`${controlId}-conf-eff`}
                  type="date"
                  value={confirmationEffectiveDate}
                  onChange={(e) => setConfirmationEffectiveDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-conf-role`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  තනතුර (Confirmed Role)
                </label>
                <input
                  id={`${controlId}-conf-role`}
                  list={`${controlId}-rolesList`}
                  type="text"
                  value={draftRole}
                  onChange={(e) => setDraftRole(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-conf-epf`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  සේවක අංකය (EPF No)
                </label>
                <input
                  id={`${controlId}-conf-epf`}
                  type="text"
                  value={draftEpfNo}
                  onChange={(e) => setDraftEpfNo(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>
          )}

          {activeDoc === 'promotion' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label
                  htmlFor={`${controlId}-promo-date`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  ලිපියේ දිනය (Letter Date)
                </label>
                <input
                  id={`${controlId}-promo-date`}
                  type="date"
                  value={promotionIssueDate}
                  onChange={(e) => setPromotionIssueDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label
                  htmlFor={`${controlId}-promo-name`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  සේවක නම (Employee Name)
                </label>
                <input
                  id={`${controlId}-promo-name`}
                  type="text"
                  value={draftFullName}
                  onChange={(e) => setDraftFullName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-promo-epf`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  EPF No
                </label>
                <input
                  id={`${controlId}-promo-epf`}
                  type="text"
                  value={draftEpfNo}
                  onChange={(e) => setDraftEpfNo(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-promo-prev`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  පෙර තනතුර (From Role)
                </label>
                <input
                  id={`${controlId}-promo-prev`}
                  list={`${controlId}-rolesList`}
                  type="text"
                  value={promotionPrevRole}
                  onChange={(e) => setPromotionPrevRole(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-promo-new`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  නව තනතුර (New Role)
                </label>
                <input
                  id={`${controlId}-promo-new`}
                  list={`${controlId}-rolesList`}
                  type="text"
                  value={promotionNewRole}
                  onChange={(e) => setPromotionNewRole(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-promo-eff`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  උසස් කරන දිනය (Effective Date)
                </label>
                <input
                  id={`${controlId}-promo-eff`}
                  type="date"
                  value={promotionEffectiveDate}
                  onChange={(e) => setPromotionEffectiveDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-promo-sal`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  නව මූලික වැටුප (New Basic LKR)
                </label>
                <input
                  id={`${controlId}-promo-sal`}
                  type="number"
                  min={0}
                  step={500}
                  value={promotionNewSalary}
                  onChange={(e) => setPromotionNewSalary(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>
          )}

          {activeDoc === 'personalInfo' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label
                  htmlFor={`${controlId}-pi-full`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  1. සම්පූර්ණ නම
                </label>
                <input
                  id={`${controlId}-pi-full`}
                  type="text"
                  value={draftFullName}
                  onChange={(e) => setDraftFullName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-init`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  2. මුලකුරු සමඟ නම
                </label>
                <input
                  id={`${controlId}-pi-init`}
                  type="text"
                  value={draftInitialsName}
                  onChange={(e) => setDraftInitialsName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label
                  htmlFor={`${controlId}-pi-addr`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  3. ලිපිනය
                </label>
                <input
                  id={`${controlId}-pi-addr`}
                  type="text"
                  value={draftAddress}
                  onChange={(e) => setDraftAddress(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-dob`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  4. උපන් දිනය
                </label>
                <input
                  id={`${controlId}-pi-dob`}
                  type="date"
                  value={draftDob}
                  onChange={(e) => setDraftDob(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-marital`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  5. විවාහක / අවිවාහක බව
                </label>
                <select
                  id={`${controlId}-pi-marital`}
                  value={draftMarital}
                  onChange={(e) => setDraftMarital(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Blank --</option>
                  <option value="Single">අවිවාහක (Single)</option>
                  <option value="Married">විවාහක (Married)</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-gender`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  6. ස්ත්‍රී / පුරුෂ භාවය
                </label>
                <select
                  id={`${controlId}-pi-gender`}
                  value={draftGender}
                  onChange={(e) => setDraftGender(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Male">පුරුෂ (Male)</option>
                  <option value="Female">ස්ත්‍රී (Female)</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-nic`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  7. ජාතික හැඳුනුම්පත් අංකය
                </label>
                <input
                  id={`${controlId}-pi-nic`}
                  type="text"
                  value={draftNic}
                  onChange={(e) => setDraftNic(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-gn`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  8. ග්‍රාම නිලධාරී කොට්ඨාසය
                </label>
                <input
                  id={`${controlId}-pi-gn`}
                  type="text"
                  value={draftGnDivision}
                  onChange={(e) => setDraftGnDivision(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-phone`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  9. දුරකථන අංකය
                </label>
                <input
                  id={`${controlId}-pi-phone`}
                  type="text"
                  value={draftPhone}
                  onChange={(e) => setDraftPhone(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-emg`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  10. වෙනත් දුරකථන අංකයක්
                </label>
                <input
                  id={`${controlId}-pi-emg`}
                  type="text"
                  value={draftEmergencyPhone}
                  onChange={(e) => setDraftEmergencyPhone(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor={`${controlId}-pi-edu`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  11. අධ්‍යාපන සුදුසුකම්
                </label>
                <input
                  id={`${controlId}-pi-edu`}
                  type="text"
                  value={draftEducation}
                  onChange={(e) => setDraftEducation(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <label
                  htmlFor={`${controlId}-pi-other`}
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  12. වෙනත්
                </label>
                <input
                  id={`${controlId}-pi-other`}
                  type="text"
                  value={draftOtherDetails}
                  onChange={(e) => setDraftOtherDetails(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>
          )}

          <datalist id={`${controlId}-rolesList`}>
            {JOB_ROLES_LIST.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>

        {/* Live A4 Preview Directly Below Details */}
        <div className="hr-sinhala-doc overflow-x-auto p-5 print:overflow-visible print:p-0">
          <div className="space-y-8 print:space-y-0 min-w-[210mm] print:min-w-0">
            {/* DOCUMENT 1 (PAGES 1 & 2): Appointment Letter — පත්වීමේ ලිපිය */}
            {showAppointment && (
              <>
                {/* Page 1 */}
                <LetterheadShell>
                  <div className="space-y-[1.8mm]">
                    <YearSplitDateLine prefixLabel="දිනය :-" isoDate={appointmentDate} />
                    <div className="text-[10.5pt]">
                      <span>සේවා අංකය :- </span>
                      <DottedFill value={draftEpfNo} minWidthClass="min-w-[36mm]" />
                    </div>
                    <div className="text-[10.5pt]">
                      <span>නම :- </span>
                      <DottedFill value={draftFullName} minWidthClass="min-w-[85mm]" />
                    </div>
                  </div>

                  <h2 className="text-center font-bold underline underline-offset-4 text-[13pt] mt-[5mm] mb-[4.5mm]">
                    පත්වීමේ ලිපිය
                  </h2>

                  <p className="mb-[3.5mm]">මහත්මයාණෙනි / මහත්මියනි / මෙනෙවියනි,</p>

                  <p className="text-justify mb-[4mm]">
                    ඔබ හා පැවති සම්මුඛ පරීක්ෂණයට අනුව{' '}
                    <DottedFill
                      value={formatDisplayDate(draftJoinedDate || appointmentDate)}
                      minWidthClass="min-w-[36mm]"
                      align="center"
                    />{' '}
                    දින සිට ඔබ අප ආයතනයේ{' '}
                    <DottedFill value={draftRole} minWidthClass="min-w-[54mm]" align="center" />{' '}
                    තනතුරට පහත සඳහන් රීති, කොන්දේසි හා රෙගුලාසිවලට යටත්ව තෝරා පත් කරගන්නා ලද බව
                    සතුටින් දන්වා සිටිමු.
                  </p>

                  <p className="font-bold text-[10.8pt] mb-[2.5mm]">රීති හා කොන්දේසි</p>

                  <div className="space-y-[3.2mm] text-[9.9pt] leading-[1.45] text-justify">
                    <div>
                      <p className="font-bold">1. වැටුප්</p>
                      <p>
                        ඔබ හට සියලු දීමනාවන් සහ අයවැය සහන දීමනා 1 හා 2 ඇතුළුව මසකට රුපියල්{' '}
                        <DottedFill
                          value={formatSalaryRs(draftSalary)}
                          minWidthClass="min-w-[32mm]"
                          align="center"
                        />{' '}
                        ක මූලික වැටුපක් ගෙවනු ලැබේ. මීට අමතරව පාලනාධිකාරිය තීරණය කරනු ලබන පරිදි වෙනත්
                        දීමනාවන්ට ද ඔබ හිමිකම් ලබන්නේය.
                      </p>
                    </div>

                    <div>
                      <p className="font-bold">2. සේවා කාලය</p>
                      <p>
                        සඳුදා සිට සිකුරාදා දින පහක් තුළ පෙ.ව. 08.00 සිට ප.ව. 05.00 දක්වා කාලය තුළ
                        දිවා ආහාරය සහ තේ පාන විවේකය සඳහා පැයක් ඇතුළුව පැය 40 ක් ද, සෙනසුරාදා දින පෙ.ව.
                        08.00 සිට ප.ව. 01.30 දක්වා පැය 5.30 ක් ද වශයෙන් ඉහත දින 6 තුළදී පැය 45.5 ක
                        සේවා කාලයක් සම්පූර්ණ කළ යුතුය. කෙසේ වුවද, වැඩ කරන සේවා කාලයන්හි වෙනස් වීමක්
                        වුවහොත් ඒ පිළිබඳව වාචිකව හෝ ලිඛිතව ඔබ වෙත දැනුම් දෙන අතර, ඔබ එම සංශෝධනයට
                        අනුකූලව සේවයේ නිරත විය යුතුය.
                      </p>
                    </div>

                    <div>
                      <p className="font-bold">3. පරිවාස කාලය</p>
                      <p>
                        ඔබගේ පත්වීම මාස 06 ක පරිවාස කාලයකට යටත් වේ. මෙම කාලය තුළ ඔබගේ සේවයට
                        පැමිණීම, හැසිරීම, රාජකාරිය කෙරෙහි දක්වන උනන්දුව යනාදී කරුණු සුපරීක්ෂාකාරීව
                        විශ්ලේෂණය කිරීමෙන් අනතුරුව පාලනාධිකාරිය ඒ පිළිබඳව සෑහීමකට පත්වන්නේ නම් පමණක්
                        සේවය තහවුරු කිරීම පිළිබඳව සලකා බලනු ලැබේ. සේවය තහවුරු කිරීම ලිඛිතව ඔබ වෙත
                        දැනුම් දෙනු ලැබේ. කෙසේ වුවද මෙකී පරිවාස කාල සීමාව දීර්ඝ කිරීමේ හෝ සේවය අහෝසි
                        කිරීමේ පූර්ණ බලය කළමනාකාරීත්වය සතුය.
                      </p>
                    </div>

                    <div>
                      <p className="font-bold">4. ව්‍යවස්ථාපිත ගෙවීම් හා අතිකාල ගෙවීම්</p>
                      <p>
                        ඔබගේ සේවා කාලය තුළ සේවක අර්ථසාධක අරමුදලට (EPF) ඔබ දායක විය යුතු අතර, ඒ
                        සඳහා ඔබගේ මාසික වැටුපෙන් සියයට අටක් ද (8%), සේව්‍යයා විසින් සියයට දොළහක් ද
                        (12%) වශයෙන් මාසිකව දායක වනු ඇත. මීට අමතරව ඔබගේ මාසික වැටුපෙන් සියයට
                        තුනක (3%) ප්‍රමාණයක් සේව්‍යයා විසින් සේවක භාරකාර අරමුදලට (ETF) දායක වනු ඇත.
                      </p>
                      <p className="mt-[2mm]">
                        a. පාලනාධිකාරියේ අවශ්‍යතාවයන් සපුරාගනු වස් අතිකාල වැඩ කිරීමට දැනුම් දුන් විට
                        ඔබගේ කැමැත්ත මත අතිකාල සේවාවන් සඳහා නියමිත ගෙවීම් කරනු ඇත.
                      </p>
                    </div>
                  </div>
                </LetterheadShell>

                {/* Page 2 */}
                <LetterheadShell>
                  <div className="space-y-[3.5mm] text-[9.9pt] leading-[1.47] text-justify">
                    <div>
                      <p className="font-bold">5. විනය නීති</p>
                      <p className="mt-[1.2mm]">
                        a. ඔබගේ දිනපතා සේවයට පැමිණීම හා නියමිත වේලාවට සේවයට පැමිණීම සම්බන්ධයෙන් සෑම
                        විටම සතුටුදායක වාර්තාවක් පවත්වාගෙන යා යුතුය. ඔබ සේවා කාලය තුළදී රාජකාරී
                        කටයුත්තකට හැර වෙනත් කිසිදු වේලාවකදී තම අංශ ප්‍රධානියාගේ ලිඛිත අවසරයකින්
                        තොරව තම සේවා ස්ථානයෙන් බැහැර නොයා යුතුය.
                      </p>
                      <p className="mt-[2mm]">
                        b. ඔබ ආයතනයේ සේවයේ යෙදී සිටින කාලය තුළදී එහි ව්‍යාපාරය, එහි ක්‍රියාවලිය
                        සම්බන්ධව හෝ ආයතනයේ සේවයේ යෙදීමේදී ඔබ ලබාගත් දැනුම කිසිදු බාහිර
                        පුද්ගලයෙකුට හෝ ආයතනයකට ලබාදීම දැඩි විෂමාචාරී ක්‍රියාවක් වනු ඇත. ආයතනයේ
                        ව්‍යාපාරික කටයුතු පිළිබඳව රහස්‍යභාවය ආරක්ෂා කිරීමට ඔබ සපුරා බැඳී සිටී.
                      </p>
                      <p className="mt-[2mm]">
                        c. ඔබ ආයතනයේ සේවයේ යෙදී සිටින තාක් කිසිදු වෙනත් ව්‍යාපාරයක හෝ කිසිදු
                        රැකියාවක යෙදිය නොහැක.
                      </p>
                    </div>

                    <div>
                      <p className="font-bold">6. සේවය අවසන් කිරීම</p>
                      <p>
                        විනයානුකූල හේතුවක් මත හැරුණු විට ඔබගේ සේවය තහවුරු කිරීමෙන් පසු එක් ලිත් මසක
                        දැනුම් දීමකින් සේවය අවසන් කළ හැක.
                      </p>
                    </div>

                    <div>
                      <p className="font-bold">7. විශ්‍රාම ගැන්වීම</p>
                      <p>
                        ඔබ වයස අවුරුදු 60 සම්පූර්ණ කරන විට විශ්‍රාම ගත යුතුව ඇති අතර, ඒ අනුව ඔබ එම
                        වයස සම්පූර්ණ කරන දිනයේදී විශ්‍රාම ගැනීම මත ඔබගේ සේවය අවසන් වේ. මේ අනුව ඔබගේ
                        විශ්‍රාම ගැනීම සම්බන්ධයෙන් කලින් දැනුම් දීමක් කිරීමට පාලනාධිකාරිය බැඳී නොමැති බව
                        ද කරුණාවෙන් සලකන්න.
                      </p>
                    </div>

                    <div>
                      <p className="font-bold">8. පොදු කරුණු</p>
                      <p className="mt-[1.2mm]">
                        a. ඔබ වෙත යොමු කරන ලද සියලුම රාජකාරී කටයුතු ඉතාමත් සැලකිල්ලෙන්, උපරිම
                        දක්ෂතාවයෙන් හා උසස් කඩිසරකමින් ආයතනයේ සුභසිද්ධියට අදාළ වන පරිද්දෙන්
                        කාර්යභාර නිලධාරීන්ගේ උපදෙස්වලට අනුකූලව හා දැඩි වගකීමෙන් ඉටු කළ යුතුය.
                      </p>
                      <p className="mt-[2mm]">
                        b. පාලනාධිකාරියේ අභිමතය පරිදි ඔබ මෙම ආයතනයේ වෙනත් අංශයකට, වෙනත් වැඩ
                        මුරයකට හෝ සමූහ ව්‍යාපාරයට අයත් ඕනෑම ආයතනයකට මාරු කිරීමට පාලනාධිකාරියට පූර්ණ
                        අයිතියක් ඇත.
                      </p>
                    </div>

                    <p className="mt-[3mm]">
                      ඉහත සඳහන් රීති හා කොන්දේසි කිසියම් අවස්ථාවක සංශෝධනය කිරීමක්, වෙනස් කිරීමක්,
                      එකතු කිරීමක් හෝ අවලංගු කිරීමක් පාලනාධිකාරිය විසින් සිදුකළ හොත් එම සංශෝධනයන්
                      එහි සඳහන් දින සිට ක්‍රියාත්මක වන්නේය. ඔබ ඉහත සඳහන් රීති හා කොන්දේසි පිළිගන්නේ
                      නම් පමණක් කරුණාකර මෙයට යා කර ඇති මෙම ලිපියේ පිටපත අත්සන් කර අප වෙත ලබාදීමෙන් ඒ
                      බව සනාථ කරන්න.
                    </p>
                  </div>

                  <div className="mt-[6mm] text-[10pt] space-y-[4mm]">
                    <p>මෙයට - විශ්වාසී,</p>
                    <p className="font-bold">කළමනාකරු</p>
                  </div>

                  <hr className="border-t border-slate-900 my-[4mm]" />

                  <p className="text-[9.9pt] leading-[1.45] text-justify">
                    මෙම පත්වීමේ ලිපිය ලැබුණු බව දන්වන අතර, එහි අන්තර්ගත කරුණු සියල්ල කියවා බලා
                    තේරුම්ගත් අතර, සමාගම සමඟ මාගේ සේවා නියුක්ති ගිවිසුම ලෙසට එය පිළිගැනීමට කැමති බව
                    දන්වමි.
                  </p>

                  <div className="flex justify-between items-start mt-[12mm] text-[10pt]">
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm]">
                        සාමාජිකයාගේ අත්සන
                      </div>
                    </div>
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm] leading-tight">
                        <div className="font-bold text-[9.5pt]">DINUSHA EMBROIDERY</div>
                        <div className="text-[9.5pt]">Proprietor</div>
                      </div>
                    </div>
                  </div>
                </LetterheadShell>
              </>
            )}

            {/* DOCUMENT 2 (PAGE 3): Service Confirmation — සේවය ස්ථිර කිරීම පිළිබඳ දැනුම්දීම */}
            {showConfirmation && (
              <LetterheadShell>
                <div className="flex flex-col justify-between h-full">
                  <div>
                    <div className="space-y-[2mm] mt-[2mm]">
                      <YearSplitDateLine isoDate={confirmationIssueDate} />
                      <div>
                        <DottedFill value={draftFullName} minWidthClass="min-w-[78mm]" />
                      </div>
                      <div>
                        <DottedFill value={draftAddress} minWidthClass="min-w-[78mm]" />
                      </div>
                    </div>

                    <h2 className="text-center font-bold underline underline-offset-4 text-[13pt] mt-[9mm] mb-[7mm]">
                      සේවය ස්ථිර කිරීම පිළිබඳ දැනුම්දීම
                    </h2>

                    <div className="space-y-[4.8mm] text-[10.3pt] leading-[1.6] text-justify">
                      <p>මහත්මයා / මහත්මිය,</p>

                      <p>
                        ඔබ Dinusha Embroidery ආයතනයේ{' '}
                        <DottedFill
                          value={draftRole}
                          minWidthClass="min-w-[52mm]"
                          align="center"
                        />{' '}
                        ලෙස{' '}
                        <DottedFill
                          value={formatDisplayDate(draftJoinedDate)}
                          minWidthClass="min-w-[34mm]"
                          align="center"
                        />{' '}
                        දින සිට සේවයට එක්ව ඇති අතර, ඔබගේ පරිවාස කාලය සාර්ථකව සම්පූර්ණ කර ඇති බව
                        දැනුම් දෙමු.
                      </p>

                      <div>
                        <p>
                          ඒ අනුව,{' '}
                          <DottedFill
                            value={formatDisplayDate(confirmationEffectiveDate)}
                            minWidthClass="min-w-[44mm]"
                            align="center"
                          />{' '}
                          දින සිට බලපැවැත්වෙන පරිදි,
                        </p>
                        <div className="pl-[14mm] mt-[2mm] space-y-[1.8mm]">
                          <div>
                            <DottedFill
                              value={draftRole}
                              minWidthClass="min-w-[82mm]"
                              align="center"
                            />{' '}
                            <span>ලෙස</span>
                          </div>
                          <div>
                            <DottedFill
                              value={draftEpfNo}
                              minWidthClass="min-w-[82mm]"
                              align="center"
                            />{' '}
                            <span>සේවක අංකය</span>
                          </div>
                        </div>
                        <p className="mt-[2.2mm]">
                          යටතේ ඔබගේ සේවය ආයතනයේ ස්ථිර සේවකයෙක් ලෙස තහවුරු කරනු ලැබේ.
                        </p>
                      </div>

                      <p>
                        මෙතැන් සිට ඔබගේ සේවය ආයතනයේ පවතින නීති රෙගුලාසි, සේවා කොන්දේසි සහ ආයතනික
                        ප්‍රතිපත්තිවලට යටත්ව පවත්වාගෙන යා යුතුය.
                      </p>

                      <p>
                        ඔබ විසින් ඉදිරියටත් ඔබ හට පැවරෙන රාජකාරී වගකීම් කාර්යක්ෂමව හා වගකීමෙන් ඉටු
                        කරමින් ආයතනයේ දියුණුව සඳහා ඔබගේ උපරිම දායකත්වය ලබාදෙනු ඇතැයි අපේක්ෂා කරමු.
                      </p>

                      <p>
                        මෙම ලිපියේ සඳහන් කරුණු කියවා අවබෝධ කරගත් බවත්, ආයතනයේ සේවා නීති හා කොන්දේසි
                        පිළිපැදීමට එකඟ වන බවත් තහවුරු කරමි.
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-between items-end pb-[4mm] text-[10pt]">
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm]">
                        Proprietor
                      </div>
                    </div>
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm]">
                        Employee
                      </div>
                    </div>
                  </div>
                </div>
              </LetterheadShell>
            )}

            {/* DOCUMENT 3 (PAGE 4): Promotion Letter — තනතුර සඳහා උසස් කිරීම */}
            {showPromotion && (
              <LetterheadShell>
                <div className="flex flex-col justify-between h-full">
                  <div>
                    <div className="space-y-[2mm] mt-[2mm]">
                      <YearSplitDateLine isoDate={promotionIssueDate} />
                      <div>
                        <DottedFill value={draftFullName} minWidthClass="min-w-[66mm]" />
                      </div>
                      <div>
                        <DottedFill
                          value={draftEpfNo}
                          minWidthClass="min-w-[44mm]"
                          align="center"
                        />{' '}
                        <span className="font-medium">(EPF NO)</span>
                      </div>
                    </div>

                    <h2 className="text-center font-bold underline underline-offset-4 text-[13pt] mt-[8mm] mb-[6mm]">
                      <DottedFill
                        value={promotionNewRole}
                        minWidthClass="min-w-[64mm]"
                        align="center"
                      />{' '}
                      තනතුර සඳහා උසස් කිරීම
                    </h2>

                    <div className="space-y-[4.5mm] text-[10.3pt] leading-[1.58] text-justify">
                      <p>මහත්මයා / මහත්මිය,</p>

                      <p>
                        ඔබ විසින් ආයතනය තුළ මෙතෙක් ඉටුකර ඇති සේවා කාර්යයන්, වගකීම් ඉටුකිරීම්, කැපවීම
                        සහ කාර්යසාධනය සලකා බලා Dinusha Embroidery ආයතනයේ,
                      </p>

                      <p>
                        <DottedFill
                          value={promotionPrevRole}
                          minWidthClass="min-w-[54mm]"
                          align="center"
                        />{' '}
                        තනතුරේ සිට{' '}
                        <DottedFill
                          value={promotionNewRole}
                          minWidthClass="min-w-[54mm]"
                          align="center"
                        />{' '}
                        තනතුර දක්වා{' '}
                        <DottedFill
                          value={formatDisplayDate(promotionEffectiveDate)}
                          minWidthClass="min-w-[46mm]"
                          align="center"
                        />{' '}
                        දින සිට ඔබව උසස් කිරීමට කළමනාකාරීත්වය විසින් තීරණය කර ඇති බව මෙයින් නිල වශයෙන්
                        දන්වා සිටිමු. මෙම තනතුරට අදාළ ඔබගේ මාසික මූලික වැටුප රු.{' '}
                        <DottedFill
                          value={formatSalaryRs(promotionNewSalary)}
                          minWidthClass="min-w-[46mm]"
                          align="center"
                        />{' '}
                        ලෙස නියම කර ඇත.
                      </p>

                      <div>
                        <p className="mb-[2.5mm]">නව තනතුර යටතේ ඔබ වෙත පැවරෙන ප්‍රධාන වගකීම් ලෙස:</p>
                        <ul className="list-disc pl-[11mm] space-y-[1.8mm]">
                          <li>සේවකයින්ගේ දෛනික කාර්යයන් අධීක්ෂණය කිරීම.</li>
                          <li>නිෂ්පාදන කාර්යයන් නිසි පරිදි සිදුකිරීම සහතික කිරීම.</li>
                          <li>කාර්ය සාධනය නිරීක්ෂණය කිරීම.</li>
                          <li>සේවා ස්ථානයේ විනය හා ආරක්ෂාව පවත්වාගෙන යාම.</li>
                          <li>කළමනාකාරීත්වය විසින් පවරනු ලබන අනෙකුත් වගකීම් නිසි පරිදි ඉටු කිරීම.</li>
                        </ul>
                      </div>

                      <p>
                        ඔබගේ නව තනතුරේ වගකීම් සහ රාජකාරී කාර්යක්ෂමව හා වගකීමෙන් යුතුව ඉටු කරමින්
                        ආයතනයේ අරමුණු හා සංවර්ධනය සඳහා උපරිම දායකත්වයක් ලබාදෙනු ඇතැයි
                        කළමනාකාරීත්වය අපේක්ෂා කරයි.
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-between items-end pb-[4mm] text-[10pt]">
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm]">
                        Proprietor
                      </div>
                    </div>
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm]">
                        Employee
                      </div>
                    </div>
                  </div>
                </div>
              </LetterheadShell>
            )}

            {/* DOCUMENT 4 (PAGE 5): Employee Personal Info Sheet — සේවක පෞද්ගලික තොරතුරු පත්‍රිකාව */}
            {showPersonalInfo && (
              <LetterheadShell>
                <div className="flex flex-col justify-between h-full">
                  <div>
                    <h2 className="text-center font-bold underline underline-offset-4 text-[13pt] mt-[3mm] mb-[8mm]">
                      සේවක පෞද්ගලික තොරතුරු පත්‍රිකාව
                    </h2>

                    <div className="space-y-[3.8mm] text-[10.4pt]">
                      {[
                        { num: '1.', label: 'සම්පූර්ණ නම', value: draftFullName },
                        { num: '2.', label: 'මුලකුරු සමඟ නම', value: draftInitialsName },
                        { num: '3.', label: 'ලිපිනය', value: draftAddress, extraLine: true },
                        {
                          num: '4.',
                          label: 'උපන් දිනය',
                          value: formatDisplayDate(draftDob),
                        },
                        {
                          num: '5.',
                          label: 'විවාහක / අවිවාහක බව',
                          value: formatMaritalSinhala(draftMarital),
                        },
                        {
                          num: '6.',
                          label: 'ස්ත්‍රී / පුරුෂ භාවය',
                          value: formatGenderSinhala(draftGender),
                        },
                        {
                          num: '7.',
                          label: 'ජාතික හැඳුනුම්පත් අංකය',
                          value: draftNic,
                        },
                        {
                          num: '8.',
                          label: 'ග්‍රාම නිලධාරී කොට්ඨාසය',
                          value: draftGnDivision,
                        },
                        {
                          num: '9.',
                          label: 'දුරකථන අංකය',
                          value: draftPhone,
                        },
                        {
                          num: '10.',
                          label: 'සම්බන්ධ කරගත හැකි වෙනත්\nදුරකථන අංකයක්',
                          value: draftEmergencyPhone,
                        },
                        {
                          num: '11.',
                          label: 'අධ්‍යාපන සුදුසුකම්',
                          value: draftEducation,
                        },
                        {
                          num: '12.',
                          label: 'වෙනත්',
                          value: draftOtherDetails,
                        },
                      ].map((row) => (
                        <div
                          key={row.num}
                          className={`grid grid-cols-[62mm_8mm_1fr] gap-x-1 ${
                            row.extraLine ? 'items-start' : 'items-end'
                          }`}
                        >
                          <div className="flex items-start gap-[3mm]">
                            <span className="font-bold w-[7mm] shrink-0">{row.num}</span>
                            <span className="whitespace-pre-line leading-snug">{row.label}</span>
                          </div>
                          <div className="text-center font-bold leading-snug">:-</div>
                          <div>
                            <div className="border-b border-dotted border-slate-900 min-h-[5.5mm] px-1 font-semibold text-slate-950 leading-snug">
                              {row.value || ''}
                            </div>
                            {row.extraLine && (
                              <div className="border-b border-dotted border-slate-900 h-[5.5mm]" />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    <p className="mt-[9mm] text-[10.4pt]">
                      <span className="mr-2">•</span>
                      ඉහත සඳහන් තොරතුරු සත්‍ය බවට සහතික කරමි.
                    </p>
                  </div>

                  <div className="flex justify-between items-end pb-[4mm] text-[10pt]">
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm]">
                        දිනය
                      </div>
                    </div>
                    <div className="w-[56mm] text-center">
                      <div className="border-t border-dotted border-slate-900 pt-[1.5mm]">
                        අත්සන
                      </div>
                    </div>
                  </div>
                </div>
              </LetterheadShell>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
