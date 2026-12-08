'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  EmployeeEntity,
  PayrollCalculationBreakdown,
  isNonEpfEmployee,
} from '@/modules/payroll/domain/entities';
import { fetchMonthlyRecordsAction } from '@/actions/payroll';
import { PayrollMonthSelect, useSharedPayrollMonth } from './payroll-month-select';
import { downloadPayslipsA4Pdf } from './payslip-pdf-utils';
import {
  Printer,
  Calendar,
  CheckSquare,
  Square,
  Scissors,
  Search,
  FileText,
  Download,
  Loader2,
} from 'lucide-react';

interface PayslipPrintManagerProps {
  employees: EmployeeEntity[];
}

export function PayslipPrintManager({ employees }: PayslipPrintManagerProps) {
  const [month, setMonth] = useSharedPayrollMonth();
  const [selectedIds, setSelectedIds] = useState<string[]>(() => employees.map((e) => e.id));
  const [savedRecords, setSavedRecords] = useState<Record<string, PayrollCalculationBreakdown>>({});
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [, setLoading] = useState<boolean>(false);
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);

  // Load saved monthly records from database whenever month changes
  useEffect(() => {
    let isMounted = true;
    async function loadMonthlyRecords() {
      setLoading(true);
      setSavedRecords({});
      const res = await fetchMonthlyRecordsAction(month);
      if (isMounted) {
        if (res.success && res.data) {
          const map: Record<string, PayrollCalculationBreakdown> = {};
          res.data.forEach((r) => {
            map[r.employeeId] = r;
          });
          setSavedRecords(map);
        }
        setLoading(false);
      }
    }

    loadMonthlyRecords();
    return () => {
      isMounted = false;
    };
  }, [month]);

  // Compute breakdown ONLY for employees whose salary has actually been calculated & saved for this month
  const calculatedEmployees = useMemo(
    () => employees.filter((emp) => emp.isActive && Boolean(savedRecords[emp.id])),
    [employees, savedRecords]
  );

  const payslipsToPrint: PayrollCalculationBreakdown[] = useMemo(() => {
    return calculatedEmployees
      .filter((emp) => selectedIds.includes(emp.id))
      .map((emp) => savedRecords[emp.id]);
  }, [calculatedEmployees, selectedIds, savedRecords]);

  // Group into chunks of 4 for A4 pages (4 payslips per sheet in 2x2 grid)
  const pairedSheets = useMemo(() => {
    const sheets: (PayrollCalculationBreakdown | null)[][] = [];
    for (let i = 0; i < payslipsToPrint.length; i += 4) {
      sheets.push([
        payslipsToPrint[i],
        payslipsToPrint[i + 1] || null,
        payslipsToPrint[i + 2] || null,
        payslipsToPrint[i + 3] || null,
      ]);
    }
    return sheets;
  }, [payslipsToPrint]);

  const totalBatchNet = useMemo(() => {
    return payslipsToPrint.reduce((sum, p) => sum + (p.net || 0), 0);
  }, [payslipsToPrint]);

  // Toggle selection
  const handleToggleSelectAll = () => {
    if (selectedIds.length === employees.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(employees.map((e) => e.id));
    }
  };

  const handleToggleEmployee = (id: string) => {
    if (selectedIds.includes(id)) {
      setSelectedIds(selectedIds.filter((item) => item !== id));
    } else {
      setSelectedIds([...selectedIds, id]);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (payslipsToPrint.length === 0 || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadPayslipsA4Pdf(payslipsToPrint, month);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const formatLkr = (num: number) => {
    return (num || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const filteredEmployees = calculatedEmployees.filter(
    (e) =>
      e.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(e.epfNo).includes(searchTerm) ||
      e.role.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Print Control & Management Studio (Hidden during Print) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden print:hidden">
        {/* Dark Studio Command Header */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-extrabold tracking-tight text-white">
                PAYSLIP PRINT STUDIO
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-400/20 text-amber-200 border border-amber-400/30 flex items-center gap-1">
                <Scissors className="w-3 h-3" />
                4 Payslips Per A4 Sheet
              </span>
            </div>
            <p className="text-xs text-slate-300">
              Select staff below to batch print 4 compact Sinhala payslips per A4 page (2×2 grid) with cut guides.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-sm px-3.5 py-2 rounded-xl border border-white/15 text-xs font-semibold text-white">
              <Calendar className="w-4 h-4 text-indigo-300" />
              <span className="text-slate-300">Period:</span>
              <PayrollMonthSelect value={month} onChange={setMonth} variant="dark" />
            </div>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={payslipsToPrint.length === 0 || downloadingPdf}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs sm:text-sm transition flex items-center gap-2 shadow-lg disabled:opacity-50 cursor-pointer"
            >
              {downloadingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              {downloadingPdf
                ? 'Creating PDF...'
                : `Download PDF (${pairedSheets.length} A4)`}
            </button>

            <button
              type="button"
              onClick={handlePrint}
              disabled={payslipsToPrint.length === 0}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-xs sm:text-sm transition flex items-center gap-2 shadow-lg disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Print Batch ({pairedSheets.length} A4 Pages)
            </button>
          </div>
        </div>

        {/* Summary Stat Badges */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 px-5 pt-4">
          <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Selected Staff</span>
            <span className="text-sm font-mono font-extrabold text-indigo-700">
              {selectedIds.length} / {employees.length}
            </span>
          </div>
          <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">A4 Sheets (4-Up)</span>
            <span className="text-sm font-mono font-extrabold text-amber-700">
              {pairedSheets.length} Sheets
            </span>
          </div>
          <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/60 border border-emerald-200/80 flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-800">Total Batch Net Pay</span>
            <span className="text-sm font-mono font-black text-emerald-900">
              LKR {formatLkr(totalBatchNet)}
            </span>
          </div>
        </div>

        {/* Employee Selection Toolbar & Grid */}
        <div className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleToggleSelectAll}
              className="flex items-center gap-2 text-xs font-bold px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition cursor-pointer"
            >
              {selectedIds.length === employees.length ? (
                <CheckSquare className="w-4 h-4 text-indigo-600" />
              ) : (
                <Square className="w-4 h-4 text-slate-400" />
              )}
              {selectedIds.length === employees.length ? 'Deselect All' : 'Select All Employees'}
            </button>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="search"
                placeholder="Search by EPF or Name..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs font-medium border border-slate-300 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-indigo-500 bg-slate-50/70 focus:bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 max-h-56 overflow-y-auto p-2 border border-slate-200/80 rounded-2xl bg-slate-50/70 scrollbar-thin">
            {filteredEmployees.map((emp) => {
              const isSelected = selectedIds.includes(emp.id);
              const isSaved = Boolean(savedRecords[emp.id]);

              return (
                <label
                  key={emp.id}
                  className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-xs cursor-pointer transition select-none ${
                    isSelected
                      ? 'bg-indigo-50/90 border-indigo-300 text-indigo-950 shadow-xs'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100/80'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => handleToggleEmployee(emp.id)}
                    className="w-3.5 h-3.5 text-indigo-600 rounded-xs focus:ring-indigo-500 shrink-0"
                  />
                  {emp.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={emp.photoUrl}
                      alt={emp.fullName}
                      className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-[10px] font-bold shrink-0">
                      {(emp.initials || emp.fullName || '?').slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono font-bold text-[11px] truncate">
                        {isNonEpfEmployee(emp) ? 'Non-EPF' : `#${emp.epfNo}`}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded-sm text-[9px] font-bold uppercase ${
                          isSaved
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {isSaved ? 'Saved' : 'Default'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 truncate font-medium">
                      {emp.fullName}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      </div>

      {/* Printable Output Container */}
      <div className="space-y-8 print:space-y-0">
        <style
          dangerouslySetInnerHTML={{
            __html: `
              @page {
                size: A4 portrait;
                margin: 3mm;
              }
              @media print {
                html, body {
                  background: white !important;
                  color: black !important;
                  margin: 0 !important;
                  padding: 0 !important;
                  height: auto !important;
                  overflow: visible !important;
                  -webkit-print-color-adjust: exact !important;
                  print-color-adjust: exact !important;
                }
                .print\\:hidden {
                  display: none !important;
                }
                .a4-sheet-container {
                  display: block !important;
                  width: 204mm !important;
                  max-width: 204mm !important;
                  height: 290mm !important;
                  max-height: 290mm !important;
                  overflow: hidden !important;
                  box-sizing: border-box !important;
                  padding: 0 !important;
                  margin: 0 auto !important;
                  border: none !important;
                  box-shadow: none !important;
                  break-inside: avoid !important;
                  page-break-inside: avoid !important;
                  break-after: page !important;
                  page-break-after: always !important;
                }
                .a4-sheet-container:last-child {
                  break-after: auto !important;
                  page-break-after: auto !important;
                }
                .payslip-grid-4up {
                  display: grid !important;
                  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
                  grid-template-rows: repeat(2, minmax(0, 1fr)) !important;
                  gap: 2.5mm !important;
                  width: 100% !important;
                  height: 290mm !important;
                  box-sizing: border-box !important;
                }
                .payslip-quarter-block {
                  height: 100% !important;
                  min-height: 0 !important;
                  display: flex !important;
                  flex-direction: column !important;
                  overflow: hidden !important;
                  box-sizing: border-box !important;
                  break-inside: avoid !important;
                  page-break-inside: avoid !important;
                }
              }
            `,
          }}
        />

        {pairedSheets.length === 0 ? (
          <div className="bg-white p-12 rounded-xl border border-slate-200 text-center max-w-md mx-auto print:hidden">
            <FileText className="w-12 h-12 text-slate-300 mx-auto mb-2" />
            <h3 className="text-sm font-bold text-slate-700">No Employees Selected</h3>
            <p className="text-xs text-slate-500 mt-1">
              Please select one or more employees from the checkbox list above to generate payslips.
            </p>
          </div>
        ) : (
          pairedSheets.map((quad, sheetIndex) => {
            const filledSlips = quad.filter((s): s is PayrollCalculationBreakdown => s !== null);

            return (
              <div
                key={`sheet-${sheetIndex}`}
                className="a4-sheet-container bg-white rounded-2xl border border-slate-300/90 shadow-lg ring-1 ring-slate-200/60 max-w-[960px] mx-auto p-4 sm:p-5 mb-8 relative"
              >
                {/* On-Screen Sheet Badge */}
                <div className="print:hidden flex flex-wrap justify-between items-center gap-2 text-[11px] font-bold text-slate-400 pb-2 mb-3 border-b border-slate-200">
                  <span>A4 Sheet #{sheetIndex + 1} of {pairedSheets.length} (Full A4 • 4-Up Format)</span>
                  <span className="truncate max-w-xl">
                    {filledSlips.map((s, i) => `#${i + 1} EPF ${s.epfNo} ${s.name}`).join(' | ')}
                  </span>
                </div>

                {/* 2x2 Grid of 4 Full-Quadrant Payslips */}
                <div className="payslip-grid-4up grid grid-cols-1 md:grid-cols-2 md:grid-rows-2 gap-3 md:min-h-[1180px]">
                  {quad.map((slip, slotIdx) => (
                    <div
                      key={`slot-${sheetIndex}-${slotIdx}`}
                      className="payslip-quarter-block border border-dashed border-slate-300 p-1.5 flex flex-col print:border-slate-400 print:p-[1mm]"
                    >
                      {slip ? (
                        <PayslipSingleItem record={slip} formatLkr={formatLkr} />
                      ) : (
                        <div className="h-full min-h-[260px] border border-dashed border-slate-200 rounded flex items-center justify-center text-xs text-slate-400 print:hidden">
                          Empty slot #{slotIdx + 1} on this A4 page
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/**
 * Full-Quadrant Single Payslip designed to use 100% of an A4 Portrait sheet (4-up, 2x2)
 * with large, crisp, easy-to-read Sinhala & numeric typography.
 */
function PayslipSingleItem({
  record,
  formatLkr,
}: {
  record: PayrollCalculationBreakdown;
  formatLkr: (n: number) => string;
}) {
  return (
    <div className="h-full flex flex-col justify-between font-['Nirmala_UI','Iskoola_Pota','Segoe_UI',Arial,sans-serif] text-black border-[1.5px] border-black p-2.5 print:p-[2mm] text-[11px] leading-[1.3] bg-white">
      {/* Top Section: Title + Employee Meta Grid */}
      <div>
        {/* Company Name & Title */}
        <div className="text-center border-b-[1.5px] border-black pb-1 mb-1.5">
          <div className="text-[12.5px] print:text-[12px] font-black tracking-widest uppercase text-black leading-tight">
            DINUSHA EMBROIDERY
          </div>
          <h2 className="text-[14.5px] print:text-[14px] font-black tracking-wide text-black leading-tight mt-0.5">
            වැටුප් පත්‍රිකාව ({record.month})
          </h2>
        </div>

        {/* Top Meta Info Grid */}
        <div className="border border-black mb-2 text-[10.5px] print:text-[10px] leading-[1.25]">
          <table className="w-full border-collapse table-fixed">
            <tbody>
              <tr className="border-b border-black">
                <td className="w-[21%] py-[2px] px-1.5 font-bold border-r border-black bg-slate-50 truncate">
                  නම
                </td>
                <td className="w-[41%] py-[2px] px-1.5 font-bold border-r border-black truncate">
                  {record.name}
                </td>
                <td colSpan={2} className="w-[38%] py-[2px] px-1 font-bold text-center bg-slate-50 truncate text-[9.5px]">
                  ආයතනය වෙතින් ගෙවීම්
                </td>
              </tr>

              <tr className="border-b border-black">
                <td className="py-[2px] px-1.5 font-bold border-r border-black bg-slate-50 truncate">
                  මාසය
                </td>
                <td className="py-[2px] px-1.5 border-r border-black font-semibold truncate">
                  {record.month}
                </td>
                <td className="w-[19%] py-[2px] px-1 font-bold border-r border-black bg-slate-50 truncate text-[9px]">
                  සේ.භා.අ 3%
                </td>
                <td className="w-[19%] py-[2px] px-1 text-right font-mono font-bold text-[9.5px]">
                  {formatLkr(record.etf3)}
                </td>
              </tr>

              <tr className="border-b border-black">
                <td className="py-[2px] px-1.5 font-bold border-r border-black bg-slate-50 truncate">
                  සේ.අ.අ අංකය
                </td>
                <td className="py-[2px] px-1.5 border-r border-black font-mono font-black text-[11px]">
                  {isNonEpfEmployee(record) ? 'Non-EPF' : record.epfNo}
                </td>
                <td className="py-[2px] px-1 font-bold border-r border-black bg-slate-50 truncate text-[9px]">
                  සේ.අ.අ 12%
                </td>
                <td className="py-[2px] px-1 text-right font-mono font-bold text-[9.5px]">
                  {formatLkr(record.epf12)}
                </td>
              </tr>

              <tr className="border-b border-black">
                <td className="py-[2px] px-1.5 font-bold border-r border-black bg-slate-50 truncate">
                  තනතුර
                </td>
                <td colSpan={3} className="py-[2px] px-1.5 truncate font-semibold">
                  {record.role}
                </td>
              </tr>

              <tr className="border-b border-black">
                <td className="py-[2px] px-1.5 font-bold border-r border-black bg-slate-50 truncate">
                  අංශය
                </td>
                <td className="py-[2px] px-1.5 border-r border-black truncate font-medium">
                  {record.department || 'නිෂ්පාදන අංශය'}
                </td>
                <td className="py-[2px] px-1 font-bold border-r border-black bg-slate-50 truncate text-[9.5px]">
                  ශ්‍රේණිය
                </td>
                <td className="py-[2px] px-1 truncate font-semibold text-center">
                  {record.grade || '-'}
                </td>
              </tr>

              <tr>
                <td className="py-[2px] px-1.5 font-bold border-r border-black bg-slate-50 truncate">
                  බැංකුව
                </td>
                <td className="py-[2px] px-1.5 border-r border-black truncate font-medium">
                  {record.bankName || '-'}
                </td>
                <td className="py-[2px] px-1 font-bold border-r border-black bg-slate-50 truncate text-[9px]">
                  ගිණුම
                </td>
                <td className="py-[2px] px-1 font-mono font-semibold truncate text-[9.5px]">
                  {record.accountNo || '-'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Middle Section (Flex-1): Two Columns — Earnings (එකතු කිරීම්) & Deductions (අඩුකිරීම්) */}
      <div className="flex-1 grid grid-cols-2 gap-2.5 text-[11px] print:text-[10.5px] leading-[1.35]">
        {/* Earnings */}
        <div className="flex flex-col justify-between">
          <div>
            <div className="text-center font-black text-[11.5px] border-b-[1.5px] border-black pb-0.5 mb-1">
              එකතු කිරීම්
            </div>

            <div className="space-y-[2.5px]">
              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">මූලික වැටුප</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.basic)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">නිෂ්පාදන දීමනාව</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.prodAllow)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">ශ්‍රේණිගත දීමනාව</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.gradeAllow)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">පැමිණීමේ දීමනාව</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.attAllow)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">ප්‍රවාහන දීමනාව</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.transAllow)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">රාත්‍රී දීමනාව</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.nightAllow)}</span>
              </div>

              {/* Normal OT */}
              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">සාමාන්‍ය OT</span>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="inline-block border border-black px-1 text-[9px] font-mono font-bold bg-slate-50 min-w-6 text-center">
                    {record.otHours}
                  </span>
                  <span className="font-mono font-bold text-right">
                    {formatLkr(record.otAmt)}
                  </span>
                </div>
              </div>

              {/* Double OT */}
              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">ද්විත්ව OT</span>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="inline-block border border-black px-1 text-[9px] font-mono font-bold bg-slate-50 min-w-6 text-center">
                    {record.sotHours}
                  </span>
                  <span className="font-mono font-bold text-right">
                    {formatLkr(record.sotAmt)}
                  </span>
                </div>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">ත්‍රිත්ව OT</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.totAmt)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">පොහෝය දින</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.poyaDayAmt)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">ඉරිදා ගෙවීම්</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.sundayAmt)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">විශේෂ නිවාඩු</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.specialLeaveAmt)}</span>
              </div>
            </div>
          </div>

          <div className="mt-1.5 py-0.5 border-t border-b border-black flex justify-between items-center font-black text-[11.5px]">
            <span>දළ වැටුප</span>
            <span className="font-mono font-black">{formatLkr(record.gross)}</span>
          </div>
        </div>

        {/* Deductions */}
        <div className="flex flex-col justify-between border-l border-slate-400 pl-2">
          <div>
            <div className="text-center font-black text-[11.5px] border-b-[1.5px] border-black pb-0.5 mb-1">
              අඩුකිරීම්
            </div>

            <div className="space-y-[3px]">
              <div className="flex justify-between items-center gap-1">
                <span className="font-extrabold text-black truncate">දළ වැටුප</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.gross)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">සේ.අ.අ 8%</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.epf8)}</span>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">ප්‍රමාද පිටවීම</span>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="inline-block border border-black px-1 text-[9px] font-mono font-bold bg-slate-50 min-w-6 text-center">
                    {Number((record.lateHours || 0).toFixed(2))}
                  </span>
                  <span className="font-mono font-bold text-right">
                    {formatLkr(record.lateDeduction)}
                  </span>
                </div>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">නිවාඩු (දින)</span>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="inline-block border border-black px-1 text-[9px] font-mono font-bold bg-slate-50 min-w-6 text-center">
                    {Number((record.unpaidDays || 0).toFixed(2))}
                  </span>
                  <span className="font-mono font-bold text-right">
                    {formatLkr(record.unpaidDeduction)}
                  </span>
                </div>
              </div>

              <div className="flex justify-between items-center gap-1">
                <span className="truncate font-bold text-black">වැටුප් අත්තිකාරම්</span>
                <span className="font-mono font-bold shrink-0">{formatLkr(record.advance)}</span>
              </div>
            </div>
          </div>

          <div className="mt-1.5 py-0.5 border-t border-b border-black flex justify-between items-center font-black text-[11.5px]">
            <span>මුළු අඩුකිරීම්</span>
            <span className="font-mono font-black">{formatLkr(record.totalDeductions)}</span>
          </div>
        </div>
      </div>

      {/* Bottom Section: Final Net Pay Row + Footer */}
      <div>
        <div className="mt-2 pt-1.5 border-t-[1.5px] border-black flex justify-between items-center text-[11.5px]">
          <div className="font-bold text-black">
            දළ: <span className="font-mono font-bold">{formatLkr(record.gross)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-black text-[12.5px]">ශුද්ධ වැටුප:</span>
            <span className="font-mono font-black text-[14.5px] border-b-2 border-double border-black">
              {formatLkr(record.net)}
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-1.5 pt-1 text-center text-[10px] font-bold text-black border-t border-slate-400">
          <span>ඔබගේ සේවය සඳහා ස්තූතියි</span> —{' '}
          <span className="font-mono text-[9.5px] font-bold text-black">දුරකථන - 0760958645 / 0332258961</span>
        </div>
      </div>
    </div>
  );
}
