import type { UserRole } from '@/db/schema/users';

export type ErpModuleId =
  | 'dashboard'
  | 'employees'
  | 'calculator'
  | 'printManager'
  | 'salarySheet'
  | 'etf'
  | 'epf'
  | 'needle'
  | 'inventory'
  | 'expenses'
  | 'production'
  | 'styleInOut'
  | 'quality'
  | 'quotations'
  | 'adminUsers'
  | 'finance';

export interface ErpModuleMeta {
  id: ErpModuleId;
  label: string;
  category: 'Core' | 'Payroll' | 'Operations' | 'Administration';
  description: string;
}

export const ALL_ERP_MODULES: ErpModuleMeta[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    category: 'Core',
    description: 'Factory Overview & Production Plan',
  },
  {
    id: 'finance',
    label: 'Financial Governance',
    category: 'Core',
    description: 'P&L, Invoice & Machine Revenue, and Payroll Governance',
  },
  {
    id: 'employees',
    label: 'Employees',
    category: 'Payroll',
    description: 'Profiles, Photos & Personal Files',
  },
  {
    id: 'calculator',
    label: 'Salary Calculator',
    category: 'Payroll',
    description: 'OT, Allowances & Net Pay',
  },
  {
    id: 'printManager',
    label: 'Payslip Print Manager',
    category: 'Payroll',
    description: 'Bulk & Individual Bilingual Slips',
  },
  {
    id: 'salarySheet',
    label: 'Monthly Salary Sheet',
    category: 'Payroll',
    description: 'Master Payroll Register & CSV',
  },
  {
    id: 'etf',
    label: 'ETF Return',
    category: 'Payroll',
    description: '3% Statutory Schedule',
  },
  {
    id: 'epf',
    label: 'EPF Form C',
    category: 'Payroll',
    description: '8% + 12% Monthly Remittance',
  },
  {
    id: 'needle',
    label: 'Needle Management',
    category: 'Operations',
    description: 'Broken Needle Log & Stock Control',
  },
  {
    id: 'inventory',
    label: 'Normal Inventory',
    category: 'Operations',
    description: 'Backing, Double Side, Bobbin, Thread Cone & Low Stock Control',
  },
  {
    id: 'expenses',
    label: 'Factory Expenses & Bills',
    category: 'Operations',
    description: 'Material Purchases (COGS), Utility Bills & Overhead Ledger',
  },
  {
    id: 'production',
    label: 'Production Management',
    category: 'Operations',
    description: 'Style Master, Machines & Gantt Matrix',
  },
  {
    id: 'styleInOut',
    label: 'Style In & Out',
    category: 'Operations',
    description: 'Cut-In Batches, Yellow Bundle Check List, Despatch Note & Gate Pass',
  },
  {
    id: 'quality',
    label: 'Quality Checking',
    category: 'Operations',
    description: 'Checking Plan, Live Floor & Checkers',
  },
  {
    id: 'quotations',
    label: 'Invoices & Quotations',
    category: 'Core',
    description: 'Zoho-Style Invoices, Quotes & Production Reconciliation',
  },
  {
    id: 'adminUsers',
    label: 'User Access & Audit',
    category: 'Administration',
    description: 'Role Access Control, Password Reset & Audit Logs',
  },
];

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  CEO: 'CEO',
  FACTORY_MANAGER: 'Factory Manager',
  HR_NEEDLE_MANAGER: 'HR & Needle Manager',
  PRODUCTION_MANAGER: 'Production Manager',
  QUALITY_MANAGER: 'Quality Manager',
};

export const ROLE_DEFAULT_MODULES: Record<UserRole, ErpModuleId[]> = {
  SUPER_ADMIN: ALL_ERP_MODULES.map((m) => m.id),
  CEO: [
    'dashboard',
    'finance',
    'expenses',
    'employees',
    'calculator',
    'printManager',
    'salarySheet',
    'etf',
    'epf',
    'needle',
    'inventory',
    'production',
    'styleInOut',
    'quality',
    'quotations',
  ],
  FACTORY_MANAGER: [
    'dashboard',
    'expenses',
    'employees',
    'needle',
    'inventory',
    'production',
    'styleInOut',
    'quality',
    'quotations',
  ],
  HR_NEEDLE_MANAGER: [
    'dashboard',
    'employees',
    'calculator',
    'printManager',
    'salarySheet',
    'etf',
    'epf',
    'needle',
    'inventory',
    'expenses',
  ],
  PRODUCTION_MANAGER: ['dashboard', 'inventory', 'production', 'styleInOut', 'quotations'],
  QUALITY_MANAGER: ['dashboard', 'styleInOut', 'quality'],
};

export function resolveAllowedModules(
  role: UserRole,
  customModules?: string[] | null
): ErpModuleId[] {
  if (role === 'SUPER_ADMIN') {
    return ALL_ERP_MODULES.map((m) => m.id);
  }
  if (Array.isArray(customModules) && customModules.length > 0) {
    const validIds = new Set<string>(ALL_ERP_MODULES.map((m) => m.id));
    const filtered = customModules.filter((m): m is ErpModuleId => validIds.has(m));
    if (
      (filtered.includes('needle') || filtered.includes('production')) &&
      !filtered.includes('inventory')
    ) {
      filtered.push('inventory');
    }
    if (
      (filtered.includes('production') || filtered.includes('quality')) &&
      !filtered.includes('styleInOut')
    ) {
      filtered.push('styleInOut');
    }
    if (role === 'HR_NEEDLE_MANAGER' && !filtered.includes('expenses')) {
      filtered.push('expenses');
    }
    if (filtered.length > 0) return filtered;
  }
  return ROLE_DEFAULT_MODULES[role] || ['dashboard'];
}
