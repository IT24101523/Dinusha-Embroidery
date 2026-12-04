'use server';

import { supabaseAdmin, formatSupabaseError } from '@/lib/supabase/admin';
import { revalidatePath } from 'next/cache';
import { checkErpSessionAction } from '@/actions/auth';
import { recordAuditLog } from '@/lib/audit';
import { computeStyleProductionMetrics } from '@/lib/production-set-metrics';

export interface ClientCompanyEntity {
  id: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  address?: string;
  colorScheme: string;
  isActive: boolean;
  isTaxCustomer?: boolean;
  taxTin?: string;
  taxLegalName?: string;
  taxAddress?: string;
  taxPhone?: string;
  defaultVatRate?: number;
}

export type EmbroideryTypeOption = 'Normal' | 'Chenille' | 'Sequence';
export type MachineOperationalStatus = 'Active' | 'Setup' | 'Maintenance';

export interface MachineEntity {
  id: string;
  machineNumber: number | null;
  name: string;
  brand: string;
  heads: number;
  speed: number;
  embroideryTypes: EmbroideryTypeOption[];
  status: MachineOperationalStatus;
  operatorName: string;
  helperName: string;
  isActive: boolean;
}

export interface StyleThreadItem {
  color: string;
  shade: string;
  brand: string;
  mLen: number;
  cLen: number;
}

export interface StylePartItem {
  name: string;
  qty: number;
  backing: string;
  needle: string;
  threads: StyleThreadItem[];
}

export interface StyleSizeItem {
  size: string;
  qty: number;
  manualDoneQty?: number;
}

export interface StyleMasterEntity {
  id: string;
  clientId: string | null;
  code: string;
  company: string;
  name: string;
  fabric: string;
  target: number;
  currency: string;
  price: number;
  qty: number;
  sizeBreakdown: StyleSizeItem[];
  parts: StylePartItem[];
  isCompleted: boolean;
  completedAt: string | null;
  isActive: boolean;
}

export interface ProductionBlockEntity {
  id: string;
  machineId: string | null;
  machineName: string;
  styleId: string | null;
  styleCode: string;
  styleName: string;
  partName: string;
  clientName: string;
  date: string;
  shift: string;
  size: string;
  startHour: number; // 1..11 (representing column 1..11 for 08:00..18:00)
  spanHours: number; // 1..11
  planQty: number;
  actualQty: number;
  operatorName: string;
  helperName: string;
}

export interface ProductionBundle {
  companies: ClientCompanyEntity[];
  machines: MachineEntity[];
  styles: StyleMasterEntity[];
  plans: ProductionBlockEntity[];
  needles?: string[];
}

const COLOR_SCHEMES = ['indigo', 'amber', 'emerald', 'purple', 'rose', 'cyan', 'blue'];

function mapCompany(row: Record<string, unknown>, idx = 0): ClientCompanyEntity {
  const rawContact = String(row.contact_person || '');
  const [contactPart, packedAddress] = rawContact.includes(' ||| ')
    ? rawContact.split(' ||| ')
    : [rawContact, ''];
  const address = String(row.billing_address || row.address || packedAddress || '').trim();
  const taxTin = String(row.tax_tin || row.tax_no || '').trim();
  return {
    id: String(row.id),
    name: String(row.name || ''),
    contactPerson: contactPart.trim(),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    address,
    colorScheme: String(row.color_scheme || COLOR_SCHEMES[idx % COLOR_SCHEMES.length]),
    isActive: row.is_active !== false,
    isTaxCustomer: typeof row.is_tax_customer === 'boolean' ? row.is_tax_customer : Boolean(taxTin),
    taxTin: taxTin || undefined,
    taxLegalName: row.tax_legal_name ? String(row.tax_legal_name) : undefined,
    taxAddress: row.tax_address ? String(row.tax_address) : undefined,
    taxPhone: row.tax_phone ? String(row.tax_phone) : undefined,
    defaultVatRate: Number.isFinite(Number(row.default_vat_rate))
      ? Number(row.default_vat_rate)
      : undefined,
  };
}

function mapMachine(row: Record<string, unknown>): MachineEntity {
  let types: EmbroideryTypeOption[] = ['Normal'];
  if (Array.isArray(row.embroidery_types)) {
    types = row.embroidery_types.filter(
      (t): t is EmbroideryTypeOption => t === 'Normal' || t === 'Chenille' || t === 'Sequence'
    );
    if (types.length === 0) types = ['Normal'];
  }
  const rawOpStatus = String(row.operational_status || '');
  const dbEnumStatus = String(row.status || 'RUNNING');
  let status: MachineOperationalStatus = 'Active';
  if (rawOpStatus === 'Maintenance' || dbEnumStatus === 'MAINTENANCE') {
    status = 'Maintenance';
  } else if (rawOpStatus === 'Setup' || dbEnumStatus === 'SETUP') {
    status = 'Setup';
  }

  return {
    id: String(row.id),
    machineNumber: row.machine_number !== null && row.machine_number !== undefined ? Number(row.machine_number) : null,
    name: String(row.machine_name || ''),
    brand: String(row.brand || 'Tajima'),
    heads: Number(row.heads || 15),
    speed: Number(row.speed || 1000),
    embroideryTypes: types,
    status,
    operatorName: String(row.operator_name || ''),
    helperName: String(row.helper_name || 'None'),
    isActive: row.is_active !== false,
  };
}

function mapStyle(
  row: Record<string, unknown>,
  clientsById?: Map<string, string>
): StyleMasterEntity {
  let parts: StylePartItem[] = [];
  if (Array.isArray(row.parts)) {
    parts = row.parts.map((p: Record<string, unknown>) => ({
      name: String(p.name || ''),
      qty: Math.max(1, Number(p.qty || 1)),
      backing: String(p.backing || 'Tearaway (Standard)'),
      needle: String(p.needle || ''),
      threads: Array.isArray(p.threads)
        ? p.threads.map((t: Record<string, unknown>) => ({
            color: String(t.color || ''),
            shade: String(t.shade || ''),
            brand: String(t.brand || 'Madeira'),
            mLen: Number(t.mLen || 0),
            cLen: Number(t.cLen || 5000),
          }))
        : [],
    }));
  }

  let sizeBreakdown: StyleSizeItem[] = [];
  if (Array.isArray(row.size_breakdown)) {
    sizeBreakdown = row.size_breakdown
      .map((sz: Record<string, unknown>) => {
        const manualDone = Math.max(
          0,
          Math.round(Number(sz.manualDoneQty ?? sz.manual_done_qty ?? 0))
        );
        return {
          size: String(sz.size || '').trim(),
          qty: Math.max(0, Math.round(Number(sz.qty || 0))),
          ...(manualDone > 0 ? { manualDoneQty: manualDone } : {}),
        };
      })
      .filter((sz) => sz.size && sz.qty > 0);
  }

  const clientIdStr = row.client_id ? String(row.client_id) : null;
  const resolvedCompany =
    String(row.company_name || '').trim() ||
    (clientIdStr && clientsById?.get(clientIdStr)) ||
    '';

  return {
    id: String(row.id),
    clientId: clientIdStr,
    code: String(row.style_code || ''),
    company: resolvedCompany,
    name: String(row.style_name || ''),
    fabric: String(row.fabric_color || 'White'),
    target: Number(row.target_per_hour || 20),
    currency: String(row.currency || 'LKR'),
    price: Number(row.garment_price || 0),
    qty: Number(row.order_qty || 1000),
    sizeBreakdown,
    parts,
    isCompleted: row.is_completed === true,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    isActive: row.is_active !== false,
  };
}

function mapPlan(row: Record<string, unknown>): ProductionBlockEntity {
  return {
    id: String(row.id),
    machineId: row.machine_id ? String(row.machine_id) : null,
    machineName: String(row.machine_name || ''),
    styleId: row.style_id ? String(row.style_id) : null,
    styleCode: String(row.style_code || ''),
    styleName: String(row.style_name || ''),
    partName: String(row.part_name || ''),
    clientName: String(row.client_name || ''),
    date: String(row.assignment_date || new Date().toISOString().split('T')[0]),
    shift: String(row.shift || 'day'),
    size: String(row.garment_size || 'L'),
    startHour: Math.min(11, Math.max(1, Number(row.start_hour || 1))),
    spanHours: Math.min(11, Math.max(1, Number(row.span_hours || 1))),
    planQty: Math.max(0, Number(row.plan_qty || 0)),
    actualQty: Math.max(0, Number(row.actual_qty || 0)),
    operatorName: String(row.operator_name || ''),
    helperName: String(row.helper_name || 'None'),
  };
}

export async function fetchProductionBundleAction(): Promise<{
  success: boolean;
  data?: ProductionBundle;
  error?: string;
}> {
  try {
    const [clientsRes, machinesRes, stylesRes, plansRes, needlesRes] = await Promise.all([
      supabaseAdmin
        .from('clients')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('machines')
        .select('*')
        .eq('is_active', true)
        .order('machine_number', { ascending: true, nullsFirst: false })
        .order('machine_name', { ascending: true }),
      supabaseAdmin
        .from('styles')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('production_assignments')
        .select('*')
        .order('assignment_date', { ascending: false })
        .order('start_hour', { ascending: true }),
      supabaseAdmin
        .from('needle_types')
        .select('*')
        .order('created_at', { ascending: true }),
    ]);

    if (clientsRes.error) throw new Error(formatSupabaseError(clientsRes.error));
    if (machinesRes.error) throw new Error(formatSupabaseError(machinesRes.error));
    if (stylesRes.error) throw new Error(formatSupabaseError(stylesRes.error));
    if (plansRes.error) throw new Error(formatSupabaseError(plansRes.error));

    const companies = (clientsRes.data || []).map((r, i) => mapCompany(r, i));
    const clientsById = new Map<string, string>(
      companies.map((c) => [c.id, c.name])
    );

    const dbNeedles = Array.from(
      new Set(
        (needlesRes.data || [])
          .filter((n: Record<string, unknown>) => n.system && n.size)
          .map((n: Record<string, unknown>) => `${String(n.system)} / ${String(n.size)}`)
      )
    );

    return {
      success: true,
      data: {
        companies,
        machines: (machinesRes.data || []).map(mapMachine),
        styles: (stylesRes.data || []).map((r) => mapStyle(r, clientsById)),
        plans: (plansRes.data || []).map(mapPlan),
        needles: dbNeedles,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to fetch production data',
    };
  }
}

export async function saveCompanyAction(
  payload: {
    name: string;
    contactPerson: string;
    email: string;
    phone: string;
    address?: string;
    colorScheme?: string;
    isTaxCustomer?: boolean;
    taxTin?: string;
    taxLegalName?: string;
    taxAddress?: string;
    taxPhone?: string;
    defaultVatRate?: number;
  },
  id?: string
): Promise<{ success: boolean; company?: ClientCompanyEntity; error?: string }> {
  try {
    const name = payload.name.trim();
    const contactPerson = payload.contactPerson.trim();
    const email = payload.email.trim();
    const phone = payload.phone.trim();
    const address = (payload.address || '').trim();
    const cleanTaxTin = payload.isTaxCustomer ? String(payload.taxTin || '').trim() : '';

    if (name.length < 2 || name.length > 120) {
      return { success: false, error: 'Company name must be between 2 and 120 characters.' };
    }
    if (contactPerson.length < 2 || contactPerson.length > 100) {
      return { success: false, error: 'Contact person must be between 2 and 100 characters.' };
    }

    const unifiedRowData = {
      name,
      contact_person: contactPerson,
      billing_address: address,
      tax_no: cleanTaxTin,
      email,
      phone,
      color_scheme: payload.colorScheme || 'indigo',
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    const legacyRowData = {
      name,
      contact_person: address ? `${contactPerson} ||| ${address}` : contactPerson,
      email,
      phone,
      color_scheme: payload.colorScheme || 'indigo',
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    const isMissingBillingAddrCol = (err: { message?: string } | null) =>
      !!err && String(err.message || '').toLowerCase().includes('billing_address');

    if (id) {
      let { data, error } = await supabaseAdmin
        .from('clients')
        .update(unifiedRowData)
        .eq('id', id)
        .select()
        .single();
      if (isMissingBillingAddrCol(error)) {
        const retry = await supabaseAdmin
          .from('clients')
          .update(legacyRowData)
          .eq('id', id)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(formatSupabaseError(error));
      await supabaseAdmin
        .from('styles')
        .update({ company_name: name })
        .eq('client_id', id);
      revalidatePath('/');
      return { success: true, company: mapCompany(data) };
    } else {
      let { data, error } = await supabaseAdmin
        .from('clients')
        .insert([unifiedRowData])
        .select()
        .single();
      if (isMissingBillingAddrCol(error)) {
        const retry = await supabaseAdmin
          .from('clients')
          .insert([legacyRowData])
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(formatSupabaseError(error));
      revalidatePath('/');
      return { success: true, company: mapCompany(data) };
    }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to save company',
    };
  }
}

export async function deleteCompanyAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabaseAdmin.from('clients').delete().eq('id', id);
    if (error) throw new Error(formatSupabaseError(error));
    revalidatePath('/');
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to delete company',
    };
  }
}

export async function saveMachineAction(
  payload: {
    name: string;
    brand: string;
    heads: number;
    speed: number;
    embroideryTypes: EmbroideryTypeOption[];
    status: MachineOperationalStatus;
    operatorName?: string;
    helperName?: string;
  },
  id?: string
): Promise<{ success: boolean; machine?: MachineEntity; error?: string }> {
  try {
    const name = payload.name.trim();
    const brand = payload.brand.trim();
    const heads = Math.round(Number(payload.heads));
    const speed = Math.round(Number(payload.speed));

    if (name.length < 2 || name.length > 60) {
      return { success: false, error: 'Machine name must be between 2 and 60 characters.' };
    }
    if (brand.length < 2 || brand.length > 60) {
      return { success: false, error: 'Machine brand must be between 2 and 60 characters.' };
    }
    if (!Number.isFinite(heads) || heads < 1 || heads > 60) {
      return { success: false, error: 'Head count must be between 1 and 60.' };
    }
    if (!Number.isFinite(speed) || speed < 100 || speed > 3000) {
      return { success: false, error: 'Speed (SPM) must be between 100 and 3,000.' };
    }
    if (!payload.embroideryTypes || payload.embroideryTypes.length === 0) {
      return { success: false, error: 'Select at least one supported embroidery type.' };
    }

    const dbEnumStatus =
      payload.status === 'Maintenance'
        ? 'MAINTENANCE'
        : payload.status === 'Setup'
        ? 'SETUP'
        : 'RUNNING';

    const rowData: Record<string, unknown> = {
      machine_name: name,
      brand,
      heads,
      speed,
      embroidery_types: payload.embroideryTypes,
      operational_status: payload.status,
      status: dbEnumStatus,
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    const opTrim = payload.operatorName !== undefined ? payload.operatorName.trim() : undefined;
    const helpTrim =
      payload.helperName !== undefined ? payload.helperName.trim() || 'None' : undefined;

    if (opTrim && helpTrim && helpTrim !== 'None' && opTrim.toLowerCase() === helpTrim.toLowerCase()) {
      return {
        success: false,
        error: 'Operator and Helper on the same machine cannot be the same employee.',
      };
    }

    if (opTrim || (helpTrim && helpTrim !== 'None')) {
      const { data: otherMachines } = await supabaseAdmin
        .from('machines')
        .select('id, machine_name, operator_name, helper_name')
        .eq('is_active', true);

      for (const om of otherMachines || []) {
        if (id && String(om.id) === id) continue;
        if (!id && String(om.machine_name || '').toLowerCase() === name.toLowerCase()) continue;

        const omOp = String(om.operator_name || '').trim();
        const omHelp = String(om.helper_name || '').trim();

        if (
          opTrim &&
          (omOp.toLowerCase() === opTrim.toLowerCase() ||
            (omHelp && omHelp !== 'None' && omHelp.toLowerCase() === opTrim.toLowerCase()))
        ) {
          return {
            success: false,
            error: `${opTrim} danatamath ${String(om.machine_name)} ekata assign karala thiyenne! Machine operatorsla duplicate wenna ba.`,
          };
        }

        if (
          helpTrim &&
          helpTrim !== 'None' &&
          (omOp.toLowerCase() === helpTrim.toLowerCase() ||
            (omHelp && omHelp !== 'None' && omHelp.toLowerCase() === helpTrim.toLowerCase()))
        ) {
          return {
            success: false,
            error: `${helpTrim} danatamath ${String(om.machine_name)} ekata assign karala thiyenne! Machine crew duplicate wenna ba.`,
          };
        }
      }
    }

    if (opTrim !== undefined) rowData.operator_name = opTrim;
    if (helpTrim !== undefined) rowData.helper_name = helpTrim;

    if (id) {
      const { data, error } = await supabaseAdmin
        .from('machines')
        .update(rowData)
        .eq('id', id)
        .select()
        .single();
      if (error) throw new Error(formatSupabaseError(error));
      revalidatePath('/');
      return { success: true, machine: mapMachine(data) };
    } else {
      const { data, error } = await supabaseAdmin
        .from('machines')
        .insert([rowData])
        .select()
        .single();
      if (error) throw new Error(formatSupabaseError(error));
      revalidatePath('/');
      return { success: true, machine: mapMachine(data) };
    }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to save machine',
    };
  }
}

export async function assignMachineCrewAction(
  machineId: string,
  operatorName: string,
  helperName: string
): Promise<{ success: boolean; machine?: MachineEntity; error?: string }> {
  try {
    const opTrim = operatorName.trim();
    const helpTrim = helperName.trim() || 'None';

    if (opTrim && helpTrim !== 'None' && opTrim.toLowerCase() === helpTrim.toLowerCase()) {
      return {
        success: false,
        error: 'Operator and Helper on the same machine cannot be the same employee.',
      };
    }

    if (opTrim || helpTrim !== 'None') {
      const { data: otherMachines } = await supabaseAdmin
        .from('machines')
        .select('id, machine_name, operator_name, helper_name')
        .eq('is_active', true)
        .neq('id', machineId);

      for (const om of otherMachines || []) {
        const omOp = String(om.operator_name || '').trim();
        const omHelp = String(om.helper_name || '').trim();

        if (
          opTrim &&
          (omOp.toLowerCase() === opTrim.toLowerCase() ||
            (omHelp && omHelp !== 'None' && omHelp.toLowerCase() === opTrim.toLowerCase()))
        ) {
          return {
            success: false,
            error: `${opTrim} danatamath ${String(om.machine_name)} ekata assign karala thiyenne! Machine operatorsla duplicate wenna ba.`,
          };
        }

        if (
          helpTrim !== 'None' &&
          (omOp.toLowerCase() === helpTrim.toLowerCase() ||
            (omHelp && omHelp !== 'None' && omHelp.toLowerCase() === helpTrim.toLowerCase()))
        ) {
          return {
            success: false,
            error: `${helpTrim} danatamath ${String(om.machine_name)} ekata assign karala thiyenne! Machine crew duplicate wenna ba.`,
          };
        }
      }
    }

    const { data, error } = await supabaseAdmin
      .from('machines')
      .update({
        operator_name: opTrim,
        helper_name: helpTrim,
        updated_at: new Date().toISOString(),
      })
      .eq('id', machineId)
      .select()
      .single();

    if (error) throw new Error(formatSupabaseError(error));

    const todayColombo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Colombo',
    }).format(new Date());

    if (opTrim) {
      await supabaseAdmin
        .from('production_assignments')
        .update({
          operator_name: opTrim,
          helper_name: helpTrim,
          updated_at: new Date().toISOString(),
        })
        .eq('machine_id', machineId)
        .gte('assignment_date', todayColombo);
    }

    revalidatePath('/');
    return { success: true, machine: mapMachine(data) };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to assign machine operator',
    };
  }
}

export async function deleteMachineAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabaseAdmin.from('machines').delete().eq('id', id);
    if (error) throw new Error(formatSupabaseError(error));
    revalidatePath('/');
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to delete machine',
    };
  }
}

export async function saveStyleAction(
  payload: {
    clientId?: string | null;
    code: string;
    company: string;
    name: string;
    fabric: string;
    target?: number;
    currency: string;
    price: number;
    qty: number;
    sizeBreakdown: StyleSizeItem[];
    parts: StylePartItem[];
  },
  id?: string
): Promise<{ success: boolean; style?: StyleMasterEntity; error?: string }> {
  try {
    const code = payload.code.trim();
    const company = payload.company.trim();
    const name = payload.name.trim();
    const fabric = payload.fabric.trim() || 'White';
    const target = Number.isFinite(Number(payload.target))
      ? Math.max(0, Math.round(Number(payload.target)))
      : 0;
    const currency = payload.currency.trim() || 'LKR';
    const price = Number(payload.price);
    const qty = Math.round(Number(payload.qty));

    if (!code || code.length > 60) {
      return { success: false, error: 'Style Code is required (max 60 characters).' };
    }
    if (!company) {
      return { success: false, error: 'Please select a registered Client / Company.' };
    }
    if (!name || name.length > 120) {
      return { success: false, error: 'Style Name is required (max 120 characters).' };
    }
    if (!Number.isFinite(price) || price < 0 || price > 1000000) {
      return { success: false, error: 'Garment Price must be between 0 and 1,000,000.' };
    }
    if (!Number.isFinite(qty) || qty < 1 || qty > 1000000) {
      return { success: false, error: 'Total Order Qty must be between 1 and 1,000,000.' };
    }
    const existingManualBySize = new Map<string, number>();
    if (id) {
      const { data: existingStyleRow } = await supabaseAdmin
        .from('styles')
        .select('size_breakdown')
        .eq('id', id)
        .maybeSingle();
      if (existingStyleRow && Array.isArray(existingStyleRow.size_breakdown)) {
        for (const rawSz of existingStyleRow.size_breakdown as Array<Record<string, unknown>>) {
          const sKey = String(rawSz.size || '').trim().toUpperCase();
          const mVal = Math.max(
            0,
            Math.round(Number(rawSz.manualDoneQty ?? rawSz.manual_done_qty ?? 0))
          );
          if (sKey && mVal > 0) {
            existingManualBySize.set(sKey, mVal);
          }
        }
      }
    }

    const cleanedSizes: StyleSizeItem[] = (payload.sizeBreakdown || [])
      .map((sz) => {
        const sizeLabel = String(sz.size || '').trim();
        const sizeQty = Math.max(0, Math.round(Number(sz.qty || 0)));
        const fallbackManual = existingManualBySize.get(sizeLabel.toUpperCase()) ?? 0;
        const rawManual =
          sz.manualDoneQty !== undefined && sz.manualDoneQty !== null
            ? Math.max(0, Math.round(Number(sz.manualDoneQty || 0)))
            : fallbackManual;
        const clampedManual = Math.min(sizeQty, rawManual);
        return {
          size: sizeLabel,
          qty: sizeQty,
          ...(clampedManual > 0 ? { manualDoneQty: clampedManual } : {}),
        };
      })
      .filter((sz) => sz.size && sz.qty > 0);

    if (cleanedSizes.length === 0) {
      return {
        success: false,
        error: 'Please enter at least one Garment Size and Quantity.',
      };
    }

    const sizeTotal = cleanedSizes.reduce((sum, item) => sum + item.qty, 0);
    if (sizeTotal > qty) {
      return {
        success: false,
        error: `Size Breakdown total (${sizeTotal.toLocaleString()} Pcs) cannot exceed Total Order Qty (${qty.toLocaleString()} Pcs).`,
      };
    }

    if (!payload.parts || payload.parts.length === 0) {
      return { success: false, error: 'Please add at least one Garment Part.' };
    }

    const rowData = {
      client_id: payload.clientId || null,
      style_code: code,
      company_name: company,
      style_name: name,
      fabric_color: fabric,
      target_per_hour: target,
      currency,
      garment_price: price,
      order_qty: qty,
      size_breakdown: cleanedSizes,
      parts: payload.parts,
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    if (id) {
      const { data, error } = await supabaseAdmin
        .from('styles')
        .update(rowData)
        .eq('id', id)
        .select()
        .single();
      if (error) throw new Error(formatSupabaseError(error));
      revalidatePath('/');
      return { success: true, style: mapStyle(data) };
    } else {
      const { data, error } = await supabaseAdmin
        .from('styles')
        .insert([rowData])
        .select()
        .single();
      if (error) throw new Error(formatSupabaseError(error));
      revalidatePath('/');
      return { success: true, style: mapStyle(data) };
    }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to save style',
    };
  }
}

export async function toggleStyleCompletedAction(
  id: string,
  isCompleted: boolean
): Promise<{ success: boolean; style?: StyleMasterEntity; error?: string }> {
  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from('styles')
      .update({
        is_completed: isCompleted,
        completed_at: isCompleted ? nowIso : null,
        updated_at: nowIso,
      })
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(formatSupabaseError(error));
    revalidatePath('/');
    return { success: true, style: mapStyle(data) };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to update style completion status',
    };
  }
}

export async function updateStyleSizeDoneQtyAction(input: {
  styleId: string;
  sizeUpdates: Array<{ size: string; manualDoneQty: number }>;
  note?: string;
}): Promise<{ success: boolean; style?: StyleMasterEntity; error?: string }> {
  try {
    const session = await checkErpSessionAction();
    if (!session.authenticated || session.role !== 'SUPER_ADMIN') {
      return {
        success: false,
        error: 'Only Super Admin can update per-size unrecorded Done Quantities.',
      };
    }

    const styleId = String(input.styleId || '').trim();
    if (!styleId) {
      return { success: false, error: 'Style ID is required.' };
    }

    const { data: styleRow, error: styleErr } = await supabaseAdmin
      .from('styles')
      .select('*')
      .eq('id', styleId)
      .single();

    if (styleErr || !styleRow) {
      throw new Error(styleErr ? formatSupabaseError(styleErr) : 'Style not found.');
    }

    const styleCodeStr = String(styleRow.style_code || '').trim();
    const styleNameStr = String(styleRow.style_name || '').trim();

    const { data: allPlans } = await supabaseAdmin
      .from('production_assignments')
      .select('style_id, style_code, style_name, part_name, garment_size, plan_qty, actual_qty');

    const matchingPlans = ((allPlans || []) as Array<Record<string, unknown>>)
      .filter((r) => {
        const rStyleId = r.style_id ? String(r.style_id) : '';
        const rStyleCode = String(r.style_code || '').trim().toLowerCase();
        const rStyleName = String(r.style_name || '').trim().toLowerCase();
        return (
          rStyleId === styleId ||
          (styleCodeStr && rStyleCode === styleCodeStr.toLowerCase()) ||
          (styleNameStr && rStyleName === styleNameStr.toLowerCase())
        );
      })
      .map((r) => ({
        styleId: r.style_id ? String(r.style_id) : null,
        styleCode: String(r.style_code || ''),
        styleName: String(r.style_name || ''),
        partName: String(r.part_name || ''),
        size: String(r.garment_size || ''),
        planQty: Math.max(0, Math.round(Number(r.plan_qty || 0))),
        actualQty: Math.max(0, Math.round(Number(r.actual_qty || 0))),
      }));

    const updatesMap = new Map<string, number>();
    for (const u of input.sizeUpdates || []) {
      const sKey = String(u.size || '').trim().toUpperCase();
      if (!sKey) continue;
      updatesMap.set(sKey, Math.max(0, Math.round(Number(u.manualDoneQty || 0))));
    }

    const rawSizes = Array.isArray(styleRow.size_breakdown)
      ? (styleRow.size_breakdown as Array<Record<string, unknown>>)
      : [];
    const rawParts = Array.isArray(styleRow.parts)
      ? (styleRow.parts as Array<Record<string, unknown>>)
      : [];

    if (rawSizes.length === 0) {
      return {
        success: false,
        error: 'This style has no registered sizes yet. Please add sizes in Style CRUD first.',
      };
    }

    const baseSizeMetrics = computeStyleProductionMetrics(
      {
        id: styleId,
        code: styleCodeStr,
        name: styleNameStr,
        qty: Math.max(0, Math.round(Number(styleRow.order_qty || 0))),
        sizeBreakdown: rawSizes.map((sz) => ({
          size: String(sz.size || '').trim(),
          qty: Math.max(0, Math.round(Number(sz.qty || 0))),
        })),
        parts: rawParts.map((p) => ({
          name: String(p.name || '').trim(),
          qty: Math.max(0, Math.round(Number(p.qty || 0))),
        })),
      },
      matchingPlans
    );

    const systemDoneBySize = new Map<string, number>();
    for (const sm of baseSizeMetrics.sizeMetrics) {
      systemDoneBySize.set(sm.size.trim().toUpperCase(), sm.systemDoneQty);
    }
    const totalSystemDone = baseSizeMetrics.systemDoneQty;

    const auditChanges: Array<{
      size: string;
      orderQty: number;
      systemDone: number;
      prevManualDone: number;
      newManualDone: number;
      newTotalSizeDone: number;
    }> = [];

    const nextSizeBreakdown: StyleSizeItem[] = rawSizes
      .map((sz) => {
        const sizeLabel = String(sz.size || '').trim();
        const sizeQty = Math.max(0, Math.round(Number(sz.qty || 0)));
        const sKey = sizeLabel.toUpperCase();
        const prevManual = Math.max(
          0,
          Math.round(Number(sz.manualDoneQty ?? sz.manual_done_qty ?? 0))
        );
        const sysDone = systemDoneBySize.get(sKey) || 0;
        const maxManualAllowed = Math.max(0, sizeQty - sysDone);
        const requestedManual = updatesMap.has(sKey) ? updatesMap.get(sKey)! : prevManual;
        const nextManual = Math.max(0, Math.min(maxManualAllowed, requestedManual));

        if (prevManual !== nextManual) {
          auditChanges.push({
            size: sizeLabel,
            orderQty: sizeQty,
            systemDone: sysDone,
            prevManualDone: prevManual,
            newManualDone: nextManual,
            newTotalSizeDone: sysDone + nextManual,
          });
        }

        return {
          size: sizeLabel,
          qty: sizeQty,
          ...(nextManual > 0 ? { manualDoneQty: nextManual } : {}),
        };
      })
      .filter((sz) => sz.size && sz.qty > 0);

    const totalManualDone = nextSizeBreakdown.reduce(
      (sum, sz) => sum + Math.max(0, Number(sz.manualDoneQty || 0)),
      0
    );
    const totalDone = totalSystemDone + totalManualDone;
    const orderQty = Math.max(0, Math.round(Number(styleRow.order_qty || 0)));
    const nowIso = new Date().toISOString();

    let nextIsCompleted = styleRow.is_completed === true;
    let nextCompletedAt: string | null = styleRow.completed_at
      ? String(styleRow.completed_at)
      : null;

    if (orderQty > 0 && totalDone >= orderQty) {
      nextIsCompleted = true;
      nextCompletedAt = nextCompletedAt || nowIso;
    } else if (orderQty > 0 && totalDone < orderQty && nextIsCompleted) {
      nextIsCompleted = false;
      nextCompletedAt = null;
    }

    const { data: updatedRow, error: updateErr } = await supabaseAdmin
      .from('styles')
      .update({
        size_breakdown: nextSizeBreakdown,
        is_completed: nextIsCompleted,
        completed_at: nextCompletedAt,
        updated_at: nowIso,
      })
      .eq('id', styleId)
      .select('*')
      .single();

    if (updateErr || !updatedRow) {
      throw new Error(
        updateErr ? formatSupabaseError(updateErr) : 'Failed to update style size done quantities.'
      );
    }

    await recordAuditLog({
      actor: {
        userId: session.userId,
        email: session.email,
        name: session.userLabel || session.email || 'Super Admin',
        role: session.role,
      },
      module: 'PRODUCTION',
      action: 'ADMIN_SIZE_DONE_QTY_UPDATE',
      summary: `Updated per-size unrecorded Done Qty for style ${styleCodeStr || styleNameStr} (Total Done: ${totalDone}/${orderQty} Pcs)`,
      metadata: {
        styleId,
        styleCode: styleCodeStr,
        styleName: styleNameStr,
        orderQty,
        totalSystemDone,
        totalManualDone,
        totalDone,
        note: (input.note || '').trim(),
        changes: auditChanges,
      },
    });

    revalidatePath('/');
    return { success: true, style: mapStyle(updatedRow) };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to update per-size Done Quantities',
    };
  }
}

export async function deleteStyleAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabaseAdmin.from('styles').delete().eq('id', id);
    if (error) throw new Error(formatSupabaseError(error));
    revalidatePath('/');
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to delete style',
    };
  }
}

export async function saveProductionBlockAction(
  payload: {
    machineId?: string | null;
    machineName: string;
    styleId?: string | null;
    styleCode: string;
    styleName: string;
    partName?: string;
    clientName: string;
    date: string;
    shift: string;
    size: string;
    startHour: number;
    spanHours: number;
    planQty: number;
    actualQty: number;
    operatorName: string;
    helperName: string;
  },
  id?: string
): Promise<{ success: boolean; block?: ProductionBlockEntity; error?: string }> {
  try {
    const startHour = Math.round(Number(payload.startHour));
    const spanHours = Math.round(Number(payload.spanHours));
    const planQty = Math.round(Number(payload.planQty));
    const actualQty = Math.round(Number(payload.actualQty));

    if (!payload.machineName) {
      return { success: false, error: 'Please select a Machine.' };
    }
    if (!payload.styleName) {
      return { success: false, error: 'Please select a Style.' };
    }
    const opTrim = (payload.operatorName || '').trim();
    const helpTrim = (payload.helperName || '').trim() || 'None';

    if (!opTrim || opTrim.toLowerCase() === 'unassigned') {
      return {
        success: false,
        error: `Please assign a valid Operator to ${payload.machineName} before scheduling production.`,
      };
    }
    if (helpTrim !== 'None' && opTrim.toLowerCase() === helpTrim.toLowerCase()) {
      return {
        success: false,
        error: 'Operator and Helper on the same machine cannot be the same employee.',
      };
    }

    const { data: otherMachines } = await supabaseAdmin
      .from('machines')
      .select('id, machine_name, operator_name, helper_name')
      .eq('is_active', true);

    for (const om of otherMachines || []) {
      const isSameMac =
        (payload.machineId && String(om.id) === payload.machineId) ||
        String(om.machine_name || '').toLowerCase() === payload.machineName.trim().toLowerCase();
      if (isSameMac) continue;

      const omOp = String(om.operator_name || '').trim();
      const omHelp = String(om.helper_name || '').trim();

      if (
        omOp.toLowerCase() === opTrim.toLowerCase() ||
        (omHelp && omHelp !== 'None' && omHelp.toLowerCase() === opTrim.toLowerCase())
      ) {
        return {
          success: false,
          error: `${opTrim} danatamath ${String(om.machine_name)} ekata assign karala thiyenne! Machine operatorsla duplicate wenna ba.`,
        };
      }
      if (
        helpTrim !== 'None' &&
        (omOp.toLowerCase() === helpTrim.toLowerCase() ||
          (omHelp && omHelp !== 'None' && omHelp.toLowerCase() === helpTrim.toLowerCase()))
      ) {
        return {
          success: false,
          error: `${helpTrim} danatamath ${String(om.machine_name)} ekata assign karala thiyenne! Machine crew duplicate wenna ba.`,
        };
      }
    }
    if (startHour < 1 || startHour > 11 || spanHours < 1 || startHour + spanHours - 1 > 11) {
      return { success: false, error: 'Invalid shift time slot selection (must fit within H1–H11).' };
    }
    if (planQty < 1 || planQty > 500000) {
      return { success: false, error: 'Plan Qty must be between 1 and 500,000.' };
    }
    if (actualQty < 0 || actualQty > 500000) {
      return { success: false, error: 'Actual Qty must be between 0 and 500,000.' };
    }

    const todayColombo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Colombo',
    }).format(new Date());

    const isCreatingPastDatePlan = !id && payload.date < todayColombo;
    let adminSession: Awaited<ReturnType<typeof checkErpSessionAction>> | null = null;
    if (isCreatingPastDatePlan) {
      adminSession = await checkErpSessionAction();
      if (!adminSession.authenticated || adminSession.role !== 'SUPER_ADMIN') {
        return {
          success: false,
          error: 'Only Super Admin can add new production plans for past dates.',
        };
      }
    }

    if (payload.date >= todayColombo && actualQty > 0) {
      return {
        success: false,
        error: `Actual Done Qty cannot be filled until the scheduled day (${payload.date}) ends. Please fill Actual Qty on the next day.`,
      };
    }

    const rowData = {
      machine_id: payload.machineId || null,
      machine_name: payload.machineName,
      style_id: payload.styleId || null,
      style_code: payload.styleCode,
      style_name: payload.styleName,
      part_name: payload.partName || '',
      client_name: payload.clientName,
      assignment_date: payload.date,
      shift: payload.shift || 'day',
      garment_size: payload.size || 'L',
      start_hour: startHour,
      span_hours: spanHours,
      plan_qty: planQty,
      actual_qty: actualQty,
      operator_name: payload.operatorName,
      helper_name: payload.helperName || 'None',
      updated_at: new Date().toISOString(),
    };

    // Also update the machine's current operator & helper in machines table if machineId is present
    if (payload.machineId) {
      await supabaseAdmin
        .from('machines')
        .update({
          operator_name: payload.operatorName,
          helper_name: payload.helperName || 'None',
          updated_at: new Date().toISOString(),
        })
        .eq('id', payload.machineId);
    }

    let savedRow: Record<string, unknown>;
    if (id) {
      const { data, error } = await supabaseAdmin
        .from('production_assignments')
        .update(rowData)
        .eq('id', id)
        .select()
        .single();
      if (error) throw new Error(formatSupabaseError(error));
      savedRow = data;
    } else {
      const { data, error } = await supabaseAdmin
        .from('production_assignments')
        .insert([rowData])
        .select()
        .single();
      if (error) throw new Error(formatSupabaseError(error));
      savedRow = data;
    }

    if (isCreatingPastDatePlan && adminSession?.authenticated) {
      await recordAuditLog({
        actor: {
          userId: adminSession.userId,
          email: adminSession.email,
          name: adminSession.userLabel || adminSession.email || 'Super Admin',
          role: adminSession.role,
        },
        module: 'PRODUCTION',
        action: 'ADMIN_PAST_DATE_PLAN_CREATE',
        summary: `Added backdated production plan for ${payload.styleCode || payload.styleName} on ${payload.date} (${payload.machineName}, Plan: ${planQty}, Actual: ${actualQty})`,
        metadata: {
          date: payload.date,
          shift: payload.shift,
          machineName: payload.machineName,
          styleId: payload.styleId || null,
          styleCode: payload.styleCode,
          styleName: payload.styleName,
          partName: payload.partName || '',
          size: payload.size,
          planQty,
          actualQty,
        },
      });
    }

    if (payload.styleId) {
      const [{ data: styleRow }, { data: stylePlans }] = await Promise.all([
        supabaseAdmin
          .from('styles')
          .select('id, style_code, style_name, order_qty, size_breakdown, parts, is_completed, completed_at')
          .eq('id', payload.styleId)
          .maybeSingle(),
        supabaseAdmin
          .from('production_assignments')
          .select('style_id, style_code, style_name, part_name, garment_size, plan_qty, actual_qty')
          .eq('style_id', payload.styleId),
      ]);

      if (styleRow) {
        const rawSizes = Array.isArray(styleRow.size_breakdown)
          ? (styleRow.size_breakdown as Array<Record<string, unknown>>)
          : [];
        const rawParts = Array.isArray(styleRow.parts)
          ? (styleRow.parts as Array<Record<string, unknown>>)
          : [];
        const orderQty = Math.max(1, Number(styleRow.order_qty || 1));

        const computed = computeStyleProductionMetrics(
          {
            id: String(styleRow.id),
            code: String(styleRow.style_code || ''),
            name: String(styleRow.style_name || ''),
            qty: orderQty,
            sizeBreakdown: rawSizes.map((sz) => ({
              size: String(sz.size || '').trim(),
              qty: Math.max(0, Math.round(Number(sz.qty || 0))),
              manualDoneQty: Math.max(0, Math.round(Number(sz.manualDoneQty ?? sz.manual_done_qty ?? 0))),
            })),
            parts: rawParts.map((p) => ({
              name: String(p.name || '').trim(),
              qty: Math.max(0, Math.round(Number(p.qty || 0))),
            })),
          },
          ((stylePlans || []) as Array<Record<string, unknown>>).map((r) => ({
            styleId: r.style_id ? String(r.style_id) : null,
            styleCode: String(r.style_code || ''),
            styleName: String(r.style_name || ''),
            partName: String(r.part_name || ''),
            size: String(r.garment_size || ''),
            planQty: Math.max(0, Math.round(Number(r.plan_qty || 0))),
            actualQty: Math.max(0, Math.round(Number(r.actual_qty || 0))),
          }))
        );

        if (computed.doneQty >= orderQty && !styleRow.is_completed) {
          const nowIso = new Date().toISOString();
          await supabaseAdmin
            .from('styles')
            .update({
              is_completed: true,
              completed_at: styleRow.completed_at || nowIso,
              updated_at: nowIso,
            })
            .eq('id', payload.styleId);
        }
      }
    }

    revalidatePath('/');
    return { success: true, block: mapPlan(savedRow) };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to save production plan block',
    };
  }
}

export async function deleteProductionBlockAction(
  id: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabaseAdmin.from('production_assignments').delete().eq('id', id);
    if (error) throw new Error(formatSupabaseError(error));
    revalidatePath('/');
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to delete production plan block',
    };
  }
}
