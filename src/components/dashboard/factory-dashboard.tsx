'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { EmployeeEntity } from '@/modules/payroll/domain/entities';
import { ProductionBundle } from '@/actions/production';
import { QualityBundle } from '@/actions/quality';
import { fetchBillingBundleAction, type BillingInvoice } from '@/actions/billing';
import { fetchInventoryCloudAction, fetchNeedleCloudAction } from '@/actions/operations-cloud';
import { fetchApprovalRequestsAction } from '@/actions/admin-users';
import type { ErpModuleId } from '@/lib/rbac';
import {
  AlertTriangle,
  Users,
  Cpu,
  ArrowRight,
  Calculator,
  Printer,
  Table2,
  Layers,
  Boxes,
  Pin,
  FileWarning,
  ShieldAlert,
} from 'lucide-react';

export type DashboardTargetTab =
  | 'employees'
  | 'calculator'
  | 'printManager'
  | 'salarySheet'
  | 'needle'
  | 'inventory'
  | 'expenses'
  | 'production'
  | 'quality'
  | 'quotations'
  | 'adminUsers'
  | 'finance';

interface FactoryDashboardProps {
  employees: EmployeeEntity[];
  productionBundle: ProductionBundle;
  qualityBundle?: QualityBundle;
  allowedModules?: ErpModuleId[];
  onNavigate: (tab: DashboardTargetTab) => void;
}

export function FactoryDashboard({
  employees,
  productionBundle,
  qualityBundle,
  allowedModules = [],
  onNavigate,
}: FactoryDashboardProps) {
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);
  const allowedSet = useMemo(() => new Set(allowedModules), [allowedModules]);

  const [overdueInvoiceCount, setOverdueInvoiceCount] = useState(0);
  const [lowNeedleCount, setLowNeedleCount] = useState(0);
  const [lowMaterialCount, setLowMaterialCount] = useState(0);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);

  useEffect(() => {
    let active = true;
    const todayMs = new Date(`${todayStr}T00:00:00`).getTime();

    if (allowedSet.has('quotations') || allowedSet.has('finance')) {
      fetchBillingBundleAction()
        .then((res) => {
          if (!active) return;
          let invs: BillingInvoice[] = res.data?.invoices || [];
          if (invs.length === 0 && typeof window !== 'undefined') {
            try {
              invs = JSON.parse(
                window.localStorage.getItem('dinusha_billing_invoices_v3') || '[]'
              ) as BillingInvoice[];
            } catch {
              invs = [];
            }
          }
          const overdue = invs.filter((inv) => {
            if (inv.status === 'VOID' || (Number(inv.balanceDue) || 0) <= 0 || !inv.dueDate) {
              return false;
            }
            return new Date(`${inv.dueDate}T00:00:00`).getTime() < todayMs;
          }).length;
          setOverdueInvoiceCount(overdue);
        })
        .catch(() => {});
    }

    if (allowedSet.has('needle')) {
      fetchNeedleCloudAction()
        .then((res) => {
          if (!active) return;
          let types = (res.data?.types || []) as Array<{ stock: number; lowStockQty?: number }>;
          if (types.length === 0 && typeof window !== 'undefined') {
            try {
              types = JSON.parse(
                window.localStorage.getItem('dinusha_needle_types_v2') || '[]'
              );
            } catch {
              types = [];
            }
          }
          const low = types.filter((n) => n.stock <= (n.lowStockQty ?? 200)).length;
          setLowNeedleCount(low);
        })
        .catch(() => {});
    }

    if (allowedSet.has('inventory')) {
      fetchInventoryCloudAction()
        .then((res) => {
          if (!active) return;
          let items = (res.data?.items || []) as Array<{
            stock: number;
            lowStockThreshold: number;
          }>;
          if (items.length === 0 && typeof window !== 'undefined') {
            try {
              items = JSON.parse(
                window.localStorage.getItem('dinusha_normal_inventory_items_v1') || '[]'
              );
            } catch {
              items = [];
            }
          }
          const low = items.filter((i) => i.stock <= i.lowStockThreshold).length;
          setLowMaterialCount(low);
        })
        .catch(() => {});
    }

    if (allowedSet.has('adminUsers')) {
      fetchApprovalRequestsAction()
        .then((res) => {
          if (!active) return;
          const pending = (res.requests || []).filter((r) => r.status === 'PENDING').length;
          setPendingApprovalsCount(pending);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [allowedSet, todayStr]);

  const stats = useMemo(() => {
    const totalStaff = employees.length;
    const activeStaff = employees.filter((e) => e.isActive).length;
    const supervisors = employees.filter((e) =>
      e.role.toLowerCase().includes('supervisor')
    ).length;
    const operators = totalStaff - supervisors;

    const roleMap = new Map<string, number>();
    for (const emp of employees) {
      roleMap.set(emp.role, (roleMap.get(emp.role) || 0) + 1);
    }
    const roleBreakdown = Array.from(roleMap.entries()).sort((a, b) => b[1] - a[1]);

    return {
      totalStaff,
      activeStaff,
      supervisors,
      operators,
      roleBreakdown,
    };
  }, [employees]);

  const prodStats = useMemo(() => {
    const { companies, machines, styles, plans } = productionBundle;
    const qualityBlocks = qualityBundle?.blocks || [];

    const activeStylesWithMetrics: Array<{
      id: string;
      code: string;
      name: string;
      company: string;
      orderQty: number;
      plannedQty: number;
      doneQty: number;
      remaining: number;
    }> = [];

    const doneStyleIds = new Set<string>();
    const doneStyleCodes = new Set<string>();
    const doneStyleNames = new Set<string>();

    for (const s of styles) {
      const stylePlans = plans.filter(
        (p) =>
          (p.styleId && p.styleId === s.id) ||
          (p.styleCode && s.code && p.styleCode === s.code) ||
          p.styleName.trim().toLowerCase() === s.name.trim().toLowerCase()
      );
      const planned = stylePlans.reduce((sum, p) => sum + p.planQty, 0);
      const manualDone = (s.sizeBreakdown || []).reduce(
        (sum, sz) => sum + Math.max(0, Math.round(Number(sz.manualDoneQty || 0))),
        0
      );
      const done = stylePlans.reduce((sum, p) => sum + p.actualQty, 0) + manualDone;

      const qualityDone = qualityBlocks
        .filter(
          (b) =>
            (b.styleId && b.styleId === s.id) ||
            (b.styleCode && s.code && b.styleCode === s.code) ||
            b.styleName.trim().toLowerCase() === s.name.trim().toLowerCase()
        )
        .reduce((sum, b) => sum + b.actualQty, 0);

      const isDone =
        s.isCompleted === true ||
        (s.qty > 0 && done >= s.qty) ||
        (s.qty > 0 && qualityDone >= s.qty);

      if (isDone) {
        doneStyleIds.add(s.id);
        if (s.code) doneStyleCodes.add(s.code.trim().toLowerCase());
        if (s.name) doneStyleNames.add(s.name.trim().toLowerCase());
        continue;
      }

      activeStylesWithMetrics.push({
        id: s.id,
        code: s.code,
        name: s.name,
        company: s.company,
        orderQty: s.qty,
        plannedQty: planned,
        doneQty: done,
        remaining: Math.max(0, s.qty - done),
      });
    }

    const todayPlans = plans.filter((p) => {
      if (p.date !== todayStr) return false;
      if (p.styleId && doneStyleIds.has(p.styleId)) return false;
      if (p.styleCode && doneStyleCodes.has(p.styleCode.trim().toLowerCase())) return false;
      if (p.styleName && doneStyleNames.has(p.styleName.trim().toLowerCase())) return false;
      return true;
    });
    const todayPlanQty = todayPlans.reduce((sum, p) => sum + p.planQty, 0);
    const todayActualQty = todayPlans.reduce((sum, p) => sum + p.actualQty, 0);
    const todayPct = todayPlanQty > 0 ? Math.round((todayActualQty / todayPlanQty) * 100) : 0;

    const activeMachines = machines.filter((m) => m.status === 'Active').length;
    const styleCards = activeStylesWithMetrics.slice(0, 6);

    return {
      companyCount: companies.length,
      machineCount: machines.length,
      activeMachines,
      styleCount: activeStylesWithMetrics.length,
      todayPlanQty,
      todayActualQty,
      todayPct,
      todayPlans,
      styleCards,
      machines,
    };
  }, [productionBundle, qualityBundle, todayStr]);

  return (
    <div className="space-y-5">
      {/* Executive Action Alerts Strip (Role-Filtered) */}
      {(overdueInvoiceCount > 0 ||
        lowNeedleCount > 0 ||
        lowMaterialCount > 0 ||
        pendingApprovalsCount > 0) && (
        <div className="bg-white rounded-2xl border border-amber-200/90 shadow-xs px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-800">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Action Alerts</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {overdueInvoiceCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('quotations')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-extrabold transition cursor-pointer"
              >
                <FileWarning className="w-3.5 h-3.5 text-rose-600" />
                {overdueInvoiceCount} Overdue {overdueInvoiceCount === 1 ? 'Invoice' : 'Invoices'}
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            {lowNeedleCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('needle')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-extrabold transition cursor-pointer"
              >
                <Pin className="w-3.5 h-3.5 text-amber-600" />
                {lowNeedleCount} Low Needle {lowNeedleCount === 1 ? 'Type' : 'Types'}
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            {lowMaterialCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-900 border border-orange-200 text-xs font-extrabold transition cursor-pointer"
              >
                <Boxes className="w-3.5 h-3.5 text-orange-600" />
                {lowMaterialCount} Low Material {lowMaterialCount === 1 ? 'Stock' : 'Stocks'}
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            {pendingApprovalsCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('adminUsers')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-extrabold transition cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-indigo-600" />
                {pendingApprovalsCount} Pending Admin{' '}
                {pendingApprovalsCount === 1 ? 'Approval' : 'Approvals'}
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Left 2 Cols: Live Production Plan & Machine Floor Summary */}
        <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col justify-between">
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-indigo-600" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                Production Plan &amp; Machine Floor ({todayStr})
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                {prodStats.machineCount} Machines • {prodStats.styleCount} Active Styles •{' '}
                {prodStats.companyCount} Clients
              </span>
              <button
                type="button"
                onClick={() => onNavigate('production')}
                className="px-3 py-1 rounded-xl bg-persian-800 hover:bg-persian-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
              >
                Open Production Studio <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="p-5 space-y-5 flex-1">
            {/* Daily Output vs Target Bar */}
            <div className="bg-slate-50 rounded-xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Today&apos;s Scheduled Floor Output ({todayStr})
                </span>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-black text-persian-800 font-mono">
                    {prodStats.todayActualQty.toLocaleString()}
                  </span>
                  <span className="text-xs font-semibold text-slate-500">
                    / <span className="font-mono">{prodStats.todayPlanQty.toLocaleString()}</span>{' '}
                    Planned Pcs
                  </span>
                </div>
              </div>
              <div className="sm:w-64 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-600">
                    {prodStats.activeMachines}/{prodStats.machineCount} Running
                  </span>
                  <span className="text-emerald-700">{prodStats.todayPct}% Met</span>
                </div>
                <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-500 h-full rounded-full transition-all"
                    style={{ width: `${Math.min(prodStats.todayPct, 100)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Active Style Orders Breakdown */}
            {prodStats.styleCards.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-persian-500" />
                  Active Style Order Balances
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {prodStats.styleCards.map((sc) => (
                    <div
                      key={sc.id}
                      className="p-3 rounded-xl border border-slate-200 bg-white space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold uppercase text-slate-400 truncate">
                          {sc.company}
                        </span>
                        <span className="font-mono font-extrabold text-persian-700">{sc.code}</span>
                      </div>
                      <div className="text-xs font-extrabold text-slate-800 truncate">{sc.name}</div>
                      <div className="grid grid-cols-3 gap-1 pt-1 text-[10px] font-mono">
                        <div className="bg-slate-50 p-1.5 rounded border border-slate-100">
                          <span className="text-slate-400 block font-sans text-[9px]">Order</span>
                          <strong className="text-slate-800">{sc.orderQty}</strong>
                        </div>
                        <div className="bg-emerald-50 p-1.5 rounded border border-emerald-100">
                          <span className="text-emerald-700 block font-sans text-[9px]">Done</span>
                          <strong className="text-emerald-800">{sc.doneQty}</strong>
                        </div>
                        <div className="bg-indigo-50 p-1.5 rounded border border-indigo-100">
                          <span className="text-indigo-700 block font-sans text-[9px]">Rem</span>
                          <strong className="text-indigo-800">{sc.remaining}</strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Machine Floor Grid */}
            {prodStats.machines.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 space-y-2">
                <p className="text-xs font-semibold text-slate-600">
                  No machines or styles registered yet in Production Management.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('production')}
                  className="px-4 py-2 rounded-xl bg-persian-800 hover:bg-persian-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  Configure Machines, Styles &amp; Daily Plan <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {prodStats.machines.slice(0, 6).map((mac) => {
                  const blocks = prodStats.todayPlans.filter(
                    (b) => b.machineId === mac.id || b.machineName === mac.name
                  );
                  const plan = blocks.reduce((sum, b) => sum + b.planQty, 0);
                  const actual = blocks.reduce((sum, b) => sum + b.actualQty, 0);
                  const pct = plan > 0 ? Math.round((actual / plan) * 100) : 0;
                  return (
                    <div
                      key={mac.id}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-slate-800">{mac.name}</span>
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                            mac.status === 'Active'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : mac.status === 'Setup'
                              ? 'bg-amber-100 text-amber-800 border-amber-200'
                              : 'bg-rose-100 text-rose-800 border-rose-200'
                          }`}
                        >
                          {mac.status === 'Active' ? 'Running' : mac.status}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {mac.brand} • {mac.heads} Heads • Op: {mac.operatorName || 'Unassigned'}
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono font-bold text-slate-700">
                        <span>
                          Out: {actual}/{plan}
                        </span>
                        <span>{pct}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Col: Workforce Summary + Role Breakdown & Quick Links */}
        <div className="space-y-5">
          {/* Live Factory Workforce Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Factory Workforce
                </span>
                <div className="text-2xl font-black text-slate-900 mt-1 font-mono">
                  {stats.totalStaff}{' '}
                  <span className="text-xs font-semibold text-emerald-600 font-sans">
                    ({stats.activeStaff} Active)
                  </span>
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>Supervisors: {stats.supervisors}</span>
              <span className="font-semibold text-indigo-700">Floor Staff: {stats.operators}</span>
            </div>
          </div>

          {/* Role Breakdown & Quick Payroll Shortcuts */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              Staff Breakdown by Role
            </h3>
            {stats.roleBreakdown.length === 0 ? (
              <p className="text-xs text-slate-400">No employees registered yet.</p>
            ) : (
              <div className="space-y-1.5">
                {stats.roleBreakdown.map(([role, count]) => (
                  <div
                    key={role}
                    className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100"
                  >
                    <span className="font-medium text-slate-700 truncate pr-2">{role}</span>
                    <span className="font-mono font-extrabold text-indigo-700">{count}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onNavigate('employees')}
                className="px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Users className="w-3.5 h-3.5" /> Employees
              </button>
              <button
                type="button"
                onClick={() => onNavigate('calculator')}
                className="px-2.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Calculator className="w-3.5 h-3.5" /> Calculator
              </button>
              <button
                type="button"
                onClick={() => onNavigate('printManager')}
                className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Printer className="w-3.5 h-3.5" /> Payslips (4/A4)
              </button>
              <button
                type="button"
                onClick={() => onNavigate('salarySheet')}
                className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Table2 className="w-3.5 h-3.5" /> Salary Sheet
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
