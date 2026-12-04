'use server';

import { checkErpSessionAction } from '@/actions/auth';
import { readCloudLedger, writeCloudLedger } from '@/lib/supabase/cloud-kv';
import {
  CustomerTaxProfile,
  DEFAULT_SUPPLIER_TAX_PROFILE,
  EMPTY_TAX_COMPLIANCE_STORE,
  InputVatPurchaseRecord,
  SupplierTaxProfile,
  TaxComplianceStore,
  normalizeCustomerTaxKey,
  normalizeTin9,
} from '@/lib/tax-invoice-utils';

const TAX_COMPLIANCE_LEDGER_KEY = 'tax_compliance_v1';

async function ensureTaxSession() {
  const session = await checkErpSessionAction();
  if (!session.authenticated) {
    return { ok: false as const, error: 'Authentication required' };
  }
  if (
    !session.allowedModules.includes('quotations') &&
    !session.allowedModules.includes('finance') &&
    !session.allowedModules.includes('production')
  ) {
    return { ok: false as const, error: 'You do not have access to Tax & Billing settings' };
  }
  return { ok: true as const, session };
}

function hydrateStore(raw?: Partial<TaxComplianceStore> | null): TaxComplianceStore {
  const sp = raw?.supplierProfile;
  return {
    supplierProfile: {
      ...DEFAULT_SUPPLIER_TAX_PROFILE,
      ...(sp || {}),
      supplierTin: normalizeTin9(sp?.supplierTin || DEFAULT_SUPPLIER_TAX_PROFILE.supplierTin) || DEFAULT_SUPPLIER_TAX_PROFILE.supplierTin,
      branchCode:
        String(sp?.branchCode || DEFAULT_SUPPLIER_TAX_PROFILE.branchCode)
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 15) || 'DINUE',
      defaultVatRate:
        Number.isFinite(Number(sp?.defaultVatRate)) && Number(sp?.defaultVatRate) >= 0
          ? Number(sp?.defaultVatRate)
          : 18,
      nextTaxSerialNo: Math.max(1, Math.floor(Number(sp?.nextTaxSerialNo || 1))),
    },
    customerProfiles:
      raw?.customerProfiles && typeof raw.customerProfiles === 'object'
        ? raw.customerProfiles
        : {},
    inputVatRecords: Array.isArray(raw?.inputVatRecords) ? raw.inputVatRecords : [],
  };
}

export async function fetchTaxComplianceAction(): Promise<{
  success: boolean;
  cloudReady: boolean;
  data: TaxComplianceStore;
  error?: string;
}> {
  const auth = await ensureTaxSession();
  if (!auth.ok) {
    return {
      success: false,
      cloudReady: false,
      data: EMPTY_TAX_COMPLIANCE_STORE,
      error: auth.error,
    };
  }

  const res = await readCloudLedger<TaxComplianceStore>(
    TAX_COMPLIANCE_LEDGER_KEY,
    EMPTY_TAX_COMPLIANCE_STORE
  );
  return {
    success: true,
    cloudReady: res.cloudReady,
    data: hydrateStore(res.data),
  };
}

export async function saveSupplierTaxProfileAction(
  profile: SupplierTaxProfile
): Promise<{ success: boolean; data?: SupplierTaxProfile; error?: string }> {
  const auth = await ensureTaxSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const cleanedTin = normalizeTin9(profile.supplierTin);
  if (!/^\d{9}$/.test(cleanedTin)) {
    return {
      success: false,
      error: 'Supplier TIN must be exactly 9 digits as per Gazette 2481/22.',
    };
  }

  const cleanBranch =
    String(profile.branchCode || 'DINUE')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 15) || 'DINUE';

  const normalized: SupplierTaxProfile = {
    supplierLegalName:
      profile.supplierLegalName.trim() || DEFAULT_SUPPLIER_TAX_PROFILE.supplierLegalName,
    companyRegNo: profile.companyRegNo.trim() || DEFAULT_SUPPLIER_TAX_PROFILE.companyRegNo,
    supplierTin: cleanedTin,
    supplierAddress:
      profile.supplierAddress.trim() || DEFAULT_SUPPLIER_TAX_PROFILE.supplierAddress,
    supplierPhone: profile.supplierPhone.trim(),
    supplierEmail: profile.supplierEmail.trim(),
    branchCode: cleanBranch,
    defaultVatRate: Math.max(0, Math.min(100, Number(profile.defaultVatRate) || 0)),
    nextTaxSerialNo: Math.max(1, Math.floor(Number(profile.nextTaxSerialNo) || 1)),
    usdBankDetails: profile.usdBankDetails || '',
    defaultPlaceOfSupply: profile.defaultPlaceOfSupply.trim() || 'Weliweriya',
  };

  const current = await readCloudLedger<TaxComplianceStore>(
    TAX_COMPLIANCE_LEDGER_KEY,
    EMPTY_TAX_COMPLIANCE_STORE
  );
  const nextStore: TaxComplianceStore = {
    ...hydrateStore(current.data),
    supplierProfile: normalized,
  };
  await writeCloudLedger(TAX_COMPLIANCE_LEDGER_KEY, nextStore);

  return { success: true, data: normalized };
}

export async function saveCustomerTaxProfileAction(input: {
  keys: string[];
  profile: CustomerTaxProfile;
}): Promise<{ success: boolean; error?: string }> {
  const auth = await ensureTaxSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const current = await readCloudLedger<TaxComplianceStore>(
    TAX_COMPLIANCE_LEDGER_KEY,
    EMPTY_TAX_COMPLIANCE_STORE
  );
  const store = hydrateStore(current.data);
  const nextProfiles = { ...store.customerProfiles };

  const cleanProfile: CustomerTaxProfile = {
    isTaxCustomer: Boolean(input.profile.isTaxCustomer),
    taxTin: normalizeTin9(input.profile.taxTin),
    taxLegalName: (input.profile.taxLegalName || '').trim(),
    taxAddress: (input.profile.taxAddress || '').trim(),
    taxPhone: (input.profile.taxPhone || '').trim(),
    defaultVatRate: Math.max(0, Number(input.profile.defaultVatRate ?? 18)),
  };

  for (const rawKey of input.keys) {
    const k = normalizeCustomerTaxKey(rawKey);
    if (!k) continue;
    nextProfiles[k] = cleanProfile;
  }

  await writeCloudLedger(TAX_COMPLIANCE_LEDGER_KEY, {
    ...store,
    customerProfiles: nextProfiles,
  });

  return { success: true };
}

export async function saveInputVatRecordAction(
  record: Omit<InputVatPurchaseRecord, 'id' | 'createdAt'>
): Promise<{ success: boolean; data?: InputVatPurchaseRecord; error?: string }> {
  const auth = await ensureTaxSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const item: InputVatPurchaseRecord = {
    ...record,
    supplierTin: normalizeTin9(record.supplierTin),
    month: (record.month || record.date.slice(0, 7)).trim(),
    id: `invat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };

  const current = await readCloudLedger<TaxComplianceStore>(
    TAX_COMPLIANCE_LEDGER_KEY,
    EMPTY_TAX_COMPLIANCE_STORE
  );
  const store = hydrateStore(current.data);
  await writeCloudLedger(TAX_COMPLIANCE_LEDGER_KEY, {
    ...store,
    inputVatRecords: [item, ...store.inputVatRecords],
  });

  return { success: true, data: item };
}

export async function deleteInputVatRecordAction(
  id: string
): Promise<{ success: boolean; error?: string }> {
  const auth = await ensureTaxSession();
  if (!auth.ok) return { success: false, error: auth.error };

  const current = await readCloudLedger<TaxComplianceStore>(
    TAX_COMPLIANCE_LEDGER_KEY,
    EMPTY_TAX_COMPLIANCE_STORE
  );
  const store = hydrateStore(current.data);
  await writeCloudLedger(TAX_COMPLIANCE_LEDGER_KEY, {
    ...store,
    inputVatRecords: store.inputVatRecords.filter((r) => r.id !== id),
  });

  return { success: true };
}
