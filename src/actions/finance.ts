'use server';

import { supabaseAdmin, formatSupabaseError } from '@/lib/supabase/admin';
import { readCloudLedger, writeCloudLedger } from '@/lib/supabase/cloud-kv';
import { checkErpSessionAction } from '@/actions/auth';
import { recordAuditLog } from '@/lib/audit';
import { fetchMonthlyRecordsAction } from '@/actions/payroll';

export interface FinanceRevenueLog {
  id: string;
  date: string;
  machine: string;
  styleCode: string;
  qty: number;
  paymentStatus: 'Received' | 'Pending';
}

export interface FinanceSalaryLog {
  id: string;
  month: string;
  name: string;
  basic: number;
  ot: number;
  epf12: number;
  etf3: number;
  status: 'Paid' | 'Pending';
}

export interface FinanceCogsLog {
  id: string;
  date: string;
  category: string;
  desc: string;
  amount: number;
}

export interface FinanceOpexLog {
  id: string;
  date: string;
  category: string;
  desc: string;
  amount: number;
  billBase64: string | null;
}

export interface FinanceBundle {
  cloudReady: boolean;
  revenueLogs: FinanceRevenueLog[];
  salaryLogs: FinanceSalaryLog[];
  erpPayrollLogs: FinanceSalaryLog[];
  cogsLogs: FinanceCogsLog[];
  opexLogs: FinanceOpexLog[];
}

function normalizePayrollMonth(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^\d{4}-\d{2}$/.test(trimmed)) return trimmed;
  const monthNames = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ];
  const parts = trimmed.toLowerCase().split(/\s+/);
  if (parts.length === 2) {
    const mIdx = monthNames.indexOf(parts[0]);
    const year = parseInt(parts[1], 10);
    if (mIdx >= 0 && year > 2000) {
      return `${year}-${String(mIdx + 1).padStart(2, '0')}`;
    }
  }
  return trimmed;
}

async function ensureFinanceSession() {
  const session = await checkErpSessionAction();
  if (!session.authenticated) {
    return { ok: false as const, error: 'Authentication required' };
  }
  if (!session.allowedModules.includes('finance')) {
    return { ok: false as const, error: 'You do not have access to Financial Governance' };
  }
  return { ok: true as const, session };
}

async function ensureExpensesSession() {
  const session = await checkErpSessionAction();
  if (!session.authenticated) {
    return { ok: false as const, error: 'Authentication required' };
  }
  if (
    !session.allowedModules.includes('expenses') &&
    !session.allowedModules.includes('finance')
  ) {
    return { ok: false as const, error: 'You do not have access to Factory Expenses & Bills' };
  }
  return { ok: true as const, session };
}

const FINANCE_CLOUD_KEY = 'finance_ledgers_v1';

interface CloudFinanceStore {
  revenueLogs: FinanceRevenueLog[];
  salaryLogs: FinanceSalaryLog[];
  cogsLogs: FinanceCogsLog[];
  opexLogs: FinanceOpexLog[];
  fxRates?: { usd: number; eur: number; gbp: number };
}

const EMPTY_CLOUD_FINANCE: CloudFinanceStore = {
  revenueLogs: [],
  salaryLogs: [],
  cogsLogs: [],
  opexLogs: [],
};

export async function syncLocalFinanceToCloudAction(input: Partial<CloudFinanceStore>): Promise<{
  success: boolean;
}> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false };

  const current = await readCloudLedger<CloudFinanceStore>(FINANCE_CLOUD_KEY, EMPTY_CLOUD_FINANCE);
  if (!current.cloudReady) return { success: false };

  const mergeById = <T extends { id: string }>(cloudArr: T[], localArr?: T[]): T[] => {
    const map = new Map<string, T>();
    cloudArr.forEach((x) => map.set(x.id, x));
    (localArr || []).forEach((x) => {
      if (!map.has(x.id)) map.set(x.id, x);
    });
    return Array.from(map.values());
  };

  await writeCloudLedger(FINANCE_CLOUD_KEY, {
    revenueLogs: mergeById(current.data.revenueLogs || [], input.revenueLogs),
    salaryLogs: mergeById(current.data.salaryLogs || [], input.salaryLogs),
    cogsLogs: mergeById(current.data.cogsLogs || [], input.cogsLogs),
    opexLogs: mergeById(current.data.opexLogs || [], input.opexLogs),
    fxRates: input.fxRates || current.data.fxRates,
  });

  return { success: true };
}

export async function fetchExpensesBundleAction(): Promise<{
  success: boolean;
  data?: {
    cloudReady: boolean;
    cogsLogs: FinanceCogsLog[];
    opexLogs: FinanceOpexLog[];
  };
  error?: string;
}> {
  try {
    const auth = await ensureExpensesSession();
    if (!auth.ok) return { success: false, error: auth.error };

    const [cogsRes, opexRes] = await Promise.all([
      supabaseAdmin.from('finance_cogs_logs').select('*').order('log_date', { ascending: false }),
      supabaseAdmin.from('finance_opex_logs').select('*').order('log_date', { ascending: false }),
    ]);

    const firstError = cogsRes.error || opexRes.error;
    if (firstError) {
      if (isMissingTableError(firstError)) {
        const cloud = await readCloudLedger<CloudFinanceStore>(
          FINANCE_CLOUD_KEY,
          EMPTY_CLOUD_FINANCE
        );
        return {
          success: true,
          data: {
            cloudReady: cloud.cloudReady,
            cogsLogs: cloud.data.cogsLogs || [],
            opexLogs: cloud.data.opexLogs || [],
          },
        };
      }
      return { success: false, error: formatSupabaseError(firstError) };
    }

    return {
      success: true,
      data: {
        cloudReady: true,
        cogsLogs: (cogsRes.data || []).map((r) => ({
          id: String(r.id),
          date: String(r.log_date),
          category: String(r.category),
          desc: String(r.description),
          amount: Number(r.amount) || 0,
        })),
        opexLogs: (opexRes.data || []).map((r) => ({
          id: String(r.id),
          date: String(r.log_date),
          category: String(r.category),
          desc: String(r.description),
          amount: Number(r.amount) || 0,
          billBase64: r.bill_data_url ? String(r.bill_data_url) : null,
        })),
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load expenses data',
    };
  }
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const msg = String((err as { message?: string }).message || '');
  return code === 'PGRST205' || msg.includes('Could not find the table');
}

export async function fetchFinanceBundleAction(): Promise<{
  success: boolean;
  data?: FinanceBundle;
  error?: string;
}> {
  try {
    const auth = await ensureFinanceSession();
    if (!auth.ok) return { success: false, error: auth.error };

    const [revRes, salRes, cogsRes, opexRes, erpPayRes, activeEmpRes] = await Promise.all([
      supabaseAdmin.from('finance_revenue_logs').select('*').order('log_date', { ascending: false }),
      supabaseAdmin.from('finance_salary_logs').select('*').order('payroll_month', { ascending: false }),
      supabaseAdmin.from('finance_cogs_logs').select('*').order('log_date', { ascending: false }),
      supabaseAdmin.from('finance_opex_logs').select('*').order('log_date', { ascending: false }),
      supabaseAdmin
        .from('payroll_records')
        .select('*')
        .order('month', { ascending: false }),
      supabaseAdmin
        .from('employees')
        .select('id')
        .eq('is_active', true),
    ]);

    const activeEmpIds = new Set(
      (activeEmpRes.data || []).map((e) => String(e.id))
    );

    const erpPayrollLogs: FinanceSalaryLog[] = (erpPayRes.data || [])
      .filter((r) => activeEmpIds.size === 0 || activeEmpIds.has(String(r.employee_id || '')))
      .map((r) => {
        const otAndAllowances =
          (Number(r.prod_allow) || 0) +
          (Number(r.grade_allow) || 0) +
          (Number(r.att_allow) || 0) +
          (Number(r.trans_allow) || 0) +
          (Number(r.night_allow) || 0) +
          (Number(r.checking_allow) || 0) +
          (Number(r.ot_amt) || 0) +
          (Number(r.sot_amt) || 0) +
          (Number(r.tot_amt) || 0) +
          (Number(r.poya_day_amt) || 0) +
          (Number(r.sunday_amt) || 0) +
          (Number(r.special_leave_amt) || 0);

        const basic = Number(r.basic) || 0;
        const epfNoNum = Number(r.epf_no) || 0;
        const isNonEpf =
          epfNoNum >= 900000 || String(r.nic || '').toUpperCase().startsWith('NON-EPF');
        const rawEpf12 = r.epf12 ?? r.epf_12;
        const rawEtf3 = r.etf3 ?? r.etf_3;
        const epf12 = isNonEpf
          ? 0
          : rawEpf12 !== null && rawEpf12 !== undefined
            ? Number(rawEpf12) || 0
            : Math.round(basic * 0.12 * 100) / 100;
        const etf3 = isNonEpf
          ? 0
          : rawEtf3 !== null && rawEtf3 !== undefined
            ? Number(rawEtf3) || 0
            : Math.round(basic * 0.03 * 100) / 100;

        return {
          id: `erp-${String(r.id)}`,
          month: normalizePayrollMonth(String(r.month || '')),
          name: isNonEpf
            ? `${String(r.name || 'Employee')} (Non-EPF)`
            : `${String(r.name || 'Employee')} (EPF #${String(r.epf_no || '')})`,
          basic,
          ot: Math.round(otAndAllowances * 100) / 100,
          epf12,
          etf3,
          status: String(r.status || '').toUpperCase() === 'PAID' ? 'Paid' : 'Pending',
        };
      });

    const firstError = revRes.error || salRes.error || cogsRes.error || opexRes.error;
    if (firstError) {
      if (isMissingTableError(firstError)) {
        const cloud = await readCloudLedger<CloudFinanceStore>(
          FINANCE_CLOUD_KEY,
          EMPTY_CLOUD_FINANCE
        );
        return {
          success: true,
          data: {
            cloudReady: cloud.cloudReady,
            revenueLogs: cloud.data.revenueLogs || [],
            salaryLogs: cloud.data.salaryLogs || [],
            erpPayrollLogs,
            cogsLogs: cloud.data.cogsLogs || [],
            opexLogs: cloud.data.opexLogs || [],
          },
        };
      }
      return { success: false, error: formatSupabaseError(firstError) };
    }

    return {
      success: true,
      data: {
        cloudReady: true,
        revenueLogs: (revRes.data || []).map((r) => ({
          id: String(r.id),
          date: String(r.log_date),
          machine: String(r.machine_name),
          styleCode: String(r.style_code),
          qty: Number(r.qty) || 0,
          paymentStatus: r.payment_status === 'Pending' ? 'Pending' : 'Received',
        })),
        salaryLogs: (salRes.data || []).map((r) => ({
          id: String(r.id),
          month: String(r.payroll_month),
          name: String(r.employee_name),
          basic: Number(r.basic_salary) || 0,
          ot: Number(r.ot_allowances) || 0,
          epf12: Number(r.epf_12) || 0,
          etf3: Number(r.etf_3) || 0,
          status: r.payment_status === 'Pending' ? 'Pending' : 'Paid',
        })),
        erpPayrollLogs,
        cogsLogs: (cogsRes.data || []).map((r) => ({
          id: String(r.id),
          date: String(r.log_date),
          category: String(r.category),
          desc: String(r.description),
          amount: Number(r.amount) || 0,
        })),
        opexLogs: (opexRes.data || []).map((r) => ({
          id: String(r.id),
          date: String(r.log_date),
          category: String(r.category),
          desc: String(r.description),
          amount: Number(r.amount) || 0,
          billBase64: r.bill_data_url ? String(r.bill_data_url) : null,
        })),
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load financial data',
    };
  }
}

export async function createFinanceRevenueAction(input: {
  date: string;
  machine: string;
  styleCode: string;
  qty: number;
  paymentStatus: 'Received' | 'Pending';
}): Promise<{ success: boolean; data?: FinanceRevenueLog; cloudSaved?: boolean; error?: string }> {
  const auth = await ensureFinanceSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const { data, error } = await supabaseAdmin
    .from('finance_revenue_logs')
    .insert({
      log_date: input.date,
      machine_name: input.machine,
      style_code: input.styleCode,
      qty: input.qty,
      payment_status: input.paymentStatus,
      created_by: auth.session.userId,
    })
    .select('*')
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      const created: FinanceRevenueLog = {
        id: `cloud-rev-${Date.now()}`,
        date: input.date,
        machine: input.machine,
        styleCode: input.styleCode,
        qty: input.qty,
        paymentStatus: input.paymentStatus,
      };
      const store = await readCloudLedger<CloudFinanceStore>(FINANCE_CLOUD_KEY, EMPTY_CLOUD_FINANCE);
      if (store.cloudReady) {
        await writeCloudLedger(FINANCE_CLOUD_KEY, {
          ...store.data,
          revenueLogs: [created, ...(store.data.revenueLogs || [])],
        });
      }
      return { success: true, cloudSaved: store.cloudReady, data: created };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  await recordAuditLog({
    actor: {
      userId: auth.session.userId,
      email: auth.session.email,
      role: auth.session.role,
    },
    module: 'finance',
    action: 'create_revenue_log',
    summary: `Logged machine revenue ${input.machine} (${input.styleCode}) x${input.qty} [${input.paymentStatus}]`,
    metadata: { id: data.id },
  });

  return {
    success: true,
    cloudSaved: true,
    data: {
      id: String(data.id),
      date: String(data.log_date),
      machine: String(data.machine_name),
      styleCode: String(data.style_code),
      qty: Number(data.qty),
      paymentStatus: data.payment_status === 'Pending' ? 'Pending' : 'Received',
    },
  };
}

export async function toggleFinanceRevenueStatusAction(
  id: string,
  nextStatus: 'Received' | 'Pending'
): Promise<{ success: boolean; error?: string }> {
  const auth = await ensureFinanceSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const { error } = await supabaseAdmin
    .from('finance_revenue_logs')
    .update({ payment_status: nextStatus })
    .eq('id', id);

  if (error) {
    if (isMissingTableError(error)) {
      const store = await readCloudLedger<CloudFinanceStore>(FINANCE_CLOUD_KEY, EMPTY_CLOUD_FINANCE);
      if (store.cloudReady) {
        await writeCloudLedger(FINANCE_CLOUD_KEY, {
          ...store.data,
          revenueLogs: (store.data.revenueLogs || []).map((r) =>
            r.id === id ? { ...r, paymentStatus: nextStatus } : r
          ),
        });
      }
      return { success: true };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  await recordAuditLog({
    actor: {
      userId: auth.session.userId,
      email: auth.session.email,
      role: auth.session.role,
    },
    module: 'finance',
    action: 'toggle_revenue_status',
    summary: `Marked machine revenue ${id} as ${nextStatus}`,
    metadata: { id },
  });

  return { success: true };
}

export async function deleteFinanceRecordAction(
  table: 'finance_revenue_logs' | 'finance_salary_logs' | 'finance_cogs_logs' | 'finance_opex_logs',
  id: string
): Promise<{ success: boolean; error?: string }> {
  const isExpenseTable = table === 'finance_cogs_logs' || table === 'finance_opex_logs';
  const auth = isExpenseTable ? await ensureExpensesSession() : await ensureFinanceSession();
  if (!auth.ok) return { success: false, error: auth.error };

  if (id.startsWith('cloud-') || id.startsWith('rev-') || id.startsWith('sal-') || id.startsWith('cogs-') || id.startsWith('opex-')) {
    const store = await readCloudLedger<CloudFinanceStore>(FINANCE_CLOUD_KEY, EMPTY_CLOUD_FINANCE);
    if (store.cloudReady) {
      await writeCloudLedger(FINANCE_CLOUD_KEY, {
        ...store.data,
        revenueLogs:
          table === 'finance_revenue_logs'
            ? (store.data.revenueLogs || []).filter((x) => x.id !== id)
            : store.data.revenueLogs || [],
        salaryLogs:
          table === 'finance_salary_logs'
            ? (store.data.salaryLogs || []).filter((x) => x.id !== id)
            : store.data.salaryLogs || [],
        cogsLogs:
          table === 'finance_cogs_logs'
            ? (store.data.cogsLogs || []).filter((x) => x.id !== id)
            : store.data.cogsLogs || [],
        opexLogs:
          table === 'finance_opex_logs'
            ? (store.data.opexLogs || []).filter((x) => x.id !== id)
            : store.data.opexLogs || [],
      });
    }
    return { success: true };
  }

  const { error } = await supabaseAdmin.from(table).delete().eq('id', id);
  if (error) {
    if (isMissingTableError(error)) {
      const store = await readCloudLedger<CloudFinanceStore>(FINANCE_CLOUD_KEY, EMPTY_CLOUD_FINANCE);
      if (store.cloudReady) {
        await writeCloudLedger(FINANCE_CLOUD_KEY, {
          ...store.data,
          revenueLogs:
            table === 'finance_revenue_logs'
              ? (store.data.revenueLogs || []).filter((x) => x.id !== id)
              : store.data.revenueLogs || [],
          salaryLogs:
            table === 'finance_salary_logs'
              ? (store.data.salaryLogs || []).filter((x) => x.id !== id)
              : store.data.salaryLogs || [],
          cogsLogs:
            table === 'finance_cogs_logs'
              ? (store.data.cogsLogs || []).filter((x) => x.id !== id)
              : store.data.cogsLogs || [],
          opexLogs:
            table === 'finance_opex_logs'
              ? (store.data.opexLogs || []).filter((x) => x.id !== id)
              : store.data.opexLogs || [],
        });
      }
      return { success: true };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  await recordAuditLog({
    actor: {
      userId: auth.session.userId,
      email: auth.session.email,
      role: auth.session.role,
    },
    module: 'finance',
    action: 'delete_finance_record',
    summary: `Deleted record ${id} from ${table}`,
    metadata: { table, id },
  });

  return { success: true };
}

export async function createFinanceSalaryAction(input: {
  month: string;
  name: string;
  basic: number;
  ot: number;
  epf12: number;
  etf3: number;
  status: 'Paid' | 'Pending';
}): Promise<{ success: boolean; data?: FinanceSalaryLog; cloudSaved?: boolean; error?: string }> {
  const auth = await ensureFinanceSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const { data, error } = await supabaseAdmin
    .from('finance_salary_logs')
    .insert({
      payroll_month: input.month,
      employee_name: input.name,
      basic_salary: input.basic,
      ot_allowances: input.ot,
      epf_12: input.epf12,
      etf_3: input.etf3,
      payment_status: input.status,
      created_by: auth.session.userId,
    })
    .select('*')
    .single();

  if (error) {
    if (isMissingTableError(error)) return { success: true, cloudSaved: false };
    return { success: false, error: formatSupabaseError(error) };
  }

  await recordAuditLog({
    actor: {
      userId: auth.session.userId,
      email: auth.session.email,
      role: auth.session.role,
    },
    module: 'finance',
    action: 'create_salary_log',
    summary: `Logged salary for ${input.name} (${input.month}) [${input.status}]`,
    metadata: { id: data.id },
  });

  return {
    success: true,
    cloudSaved: true,
    data: {
      id: String(data.id),
      month: String(data.payroll_month),
      name: String(data.employee_name),
      basic: Number(data.basic_salary),
      ot: Number(data.ot_allowances),
      epf12: Number(data.epf_12),
      etf3: Number(data.etf_3),
      status: data.payment_status === 'Pending' ? 'Pending' : 'Paid',
    },
  };
}

export async function toggleFinanceSalaryStatusAction(
  id: string,
  nextStatus: 'Paid' | 'Pending'
): Promise<{ success: boolean; error?: string }> {
  const auth = await ensureFinanceSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const { error } = await supabaseAdmin
    .from('finance_salary_logs')
    .update({ payment_status: nextStatus })
    .eq('id', id);

  if (error) {
    if (isMissingTableError(error)) return { success: true };
    return { success: false, error: formatSupabaseError(error) };
  }

  return { success: true };
}

export async function createFinanceCogsAction(input: {
  date: string;
  category: string;
  desc: string;
  amount: number;
}): Promise<{ success: boolean; data?: FinanceCogsLog; cloudSaved?: boolean; error?: string }> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false, error: 'Authentication required' };
  if (
    !session.allowedModules.includes('expenses') &&
    !session.allowedModules.includes('finance') &&
    !session.allowedModules.includes('inventory') &&
    !session.allowedModules.includes('needle')
  ) {
    return { success: false, error: 'Access denied' };
  }

  const { data, error } = await supabaseAdmin
    .from('finance_cogs_logs')
    .insert({
      log_date: input.date,
      category: input.category,
      description: input.desc,
      amount: input.amount,
      created_by: session.userId,
    })
    .select('*')
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      const created: FinanceCogsLog = {
        id: `cloud-cogs-${Date.now()}`,
        date: input.date,
        category: input.category,
        desc: input.desc,
        amount: input.amount,
      };
      const store = await readCloudLedger<CloudFinanceStore>(FINANCE_CLOUD_KEY, EMPTY_CLOUD_FINANCE);
      if (store.cloudReady) {
        await writeCloudLedger(FINANCE_CLOUD_KEY, {
          ...store.data,
          cogsLogs: [created, ...(store.data.cogsLogs || [])],
        });
      }
      return { success: true, cloudSaved: store.cloudReady, data: created };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  await recordAuditLog({
    actor: {
      userId: session.userId,
      email: session.email,
      role: session.role,
    },
    module: 'finance',
    action: 'create_cogs_log',
    summary: `Logged COGS ${input.category}: ${input.desc} (LKR ${input.amount})`,
    metadata: { id: data.id },
  });

  return {
    success: true,
    cloudSaved: true,
    data: {
      id: String(data.id),
      date: String(data.log_date),
      category: String(data.category),
      desc: String(data.description),
      amount: Number(data.amount),
    },
  };
}

export async function createFinanceOpexAction(input: {
  date: string;
  category: string;
  desc: string;
  amount: number;
  billBase64: string | null;
}): Promise<{ success: boolean; data?: FinanceOpexLog; cloudSaved?: boolean; error?: string }> {
  const auth = await ensureExpensesSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const { data, error } = await supabaseAdmin
    .from('finance_opex_logs')
    .insert({
      log_date: input.date,
      category: input.category,
      description: input.desc,
      amount: input.amount,
      bill_data_url: input.billBase64,
      created_by: auth.session.userId,
    })
    .select('*')
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      const created: FinanceOpexLog = {
        id: `cloud-opex-${Date.now()}`,
        date: input.date,
        category: input.category,
        desc: input.desc,
        amount: input.amount,
        billBase64: input.billBase64,
      };
      const store = await readCloudLedger<CloudFinanceStore>(FINANCE_CLOUD_KEY, EMPTY_CLOUD_FINANCE);
      if (store.cloudReady) {
        await writeCloudLedger(FINANCE_CLOUD_KEY, {
          ...store.data,
          opexLogs: [created, ...(store.data.opexLogs || [])],
        });
      }
      return { success: true, cloudSaved: store.cloudReady, data: created };
    }
    return { success: false, error: formatSupabaseError(error) };
  }

  await recordAuditLog({
    actor: {
      userId: auth.session.userId,
      email: auth.session.email,
      role: auth.session.role,
    },
    module: 'finance',
    action: 'create_opex_log',
    summary: `Logged OPEX ${input.category}: ${input.desc} (LKR ${input.amount})`,
    metadata: { id: data.id },
  });

  return {
    success: true,
    cloudSaved: true,
    data: {
      id: String(data.id),
      date: String(data.log_date),
      category: String(data.category),
      desc: String(data.description),
      amount: Number(data.amount),
      billBase64: data.bill_data_url ? String(data.bill_data_url) : null,
    },
  };
}

export async function importErpPayrollMonthAction(month: string): Promise<{
  success: boolean;
  data?: Omit<FinanceSalaryLog, 'id'>[];
  error?: string;
}> {
  const auth = await ensureFinanceSession();
  if (!auth.ok) return { success: false, error: auth.error };

  let res = await fetchMonthlyRecordsAction(month);
  if (res.success && (!res.data || res.data.length === 0)) {
    const [y, m] = month.split('-');
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    const mIdx = parseInt(m, 10) - 1;
    if (y && mIdx >= 0 && mIdx < 12) {
      res = await fetchMonthlyRecordsAction(`${monthNames[mIdx]} ${y}`);
    }
  }

  if (!res.success || !res.data) {
    return { success: false, error: res.error || 'Failed to read ERP payroll records' };
  }

  const mapped: Omit<FinanceSalaryLog, 'id'>[] = res.data.map((rec) => {
    const otAndAllowances =
      (Number(rec.totalOt) || 0) +
      (Number(rec.totalAllowances) || 0) +
      (Number(rec.totalSpecialIncentives) || 0);

    return {
      month,
      name: `${rec.name} (EPF-${rec.epfNo})`,
      basic: Number(rec.basic) || 0,
      ot: Math.round(otAndAllowances * 100) / 100,
      epf12: Number(rec.epf12) || 0,
      etf3: Number(rec.etf3) || 0,
      status: rec.status === 'PAID' ? 'Paid' : 'Pending',
    };
  });

  return { success: true, data: mapped };
}
