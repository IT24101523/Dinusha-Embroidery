'use server';

import { checkErpSessionAction } from '@/actions/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readCloudLedger, writeCloudLedger } from '@/lib/supabase/cloud-kv';

const INVENTORY_CLOUD_KEY = 'normal_inventory_v1';
const NEEDLE_CLOUD_KEY = 'needle_control_v1';

export interface CloudInventoryPayload {
  items: unknown[];
  logs: unknown[];
}

export interface CloudNeedlePayload {
  types: unknown[];
  logs: unknown[];
  clnDocs: unknown[];
  adjustments: unknown[];
  serialCounters?: Record<string, number>;
}

type AnyRec = Record<string, unknown>;

export async function fetchInventoryCloudAction(): Promise<{
  success: boolean;
  cloudReady: boolean;
  data?: CloudInventoryPayload;
}> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false, cloudReady: false };

  const [itemsRes, logsRes] = await Promise.all([
    supabaseAdmin.from('normal_inventory_items').select('*').order('id', { ascending: true }),
    supabaseAdmin.from('normal_inventory_logs').select('*').order('id', { ascending: false }),
  ]);

  if (!itemsRes.error && !logsRes.error) {
    const items = (itemsRes.data || []).map((r: AnyRec) => ({
      id: Number(r.id),
      category: String(r.category || ''),
      itemName: String(r.item_name || ''),
      codeOrColor: String(r.code_or_color || ''),
      specOrSize: String(r.spec_or_size || ''),
      unit: String(r.unit || 'Rolls'),
      stock: Number(r.stock) || 0,
      lowStockThreshold: Number(r.low_stock_threshold) || 5,
    }));

    const logs = (logsRes.data || []).map((r: AnyRec) => ({
      id: Number(r.id),
      date: String(r.log_date || ''),
      time: String(r.log_time || ''),
      itemId: Number(r.item_id),
      category: String(r.category || ''),
      itemName: String(r.item_name || ''),
      codeOrColor: String(r.code_or_color || ''),
      specOrSize: String(r.spec_or_size || ''),
      unit: String(r.unit || 'Rolls'),
      movementType: String(r.movement_type || 'ISSUED'),
      qty: Number(r.qty) || 0,
      balanceAfter: Number(r.balance_after) || 0,
      epfOrPerson: String(r.epf_or_person || ''),
      machineOrSection: String(r.machine_or_section || ''),
      styleNo: String(r.style_no || ''),
      remarks: String(r.remarks || ''),
    }));

    if (items.length > 0 || logs.length > 0) {
      return { success: true, cloudReady: true, data: { items, logs } };
    }

    // If tables exist but are empty, check Storage ledger once so zero existing data is missed
    const fallback = await readCloudLedger<CloudInventoryPayload>(INVENTORY_CLOUD_KEY, {
      items: [],
      logs: [],
    });
    return { success: true, cloudReady: true, data: fallback.data };
  }

  const res = await readCloudLedger<CloudInventoryPayload>(INVENTORY_CLOUD_KEY, {
    items: [],
    logs: [],
  });
  return {
    success: true,
    cloudReady: res.cloudReady,
    data: res.data,
  };
}

export async function saveInventoryCloudAction(payload: CloudInventoryPayload): Promise<{
  success: boolean;
}> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false };

  // Keep Storage JSON mirror as backup
  const mirrorOk = await writeCloudLedger(INVENTORY_CLOUD_KEY, payload);

  const items = Array.isArray(payload.items) ? (payload.items as AnyRec[]) : [];
  const logs = Array.isArray(payload.logs) ? (payload.logs as AnyRec[]) : [];

  const itemRows = items
    .filter((it) => Number.isFinite(Number(it.id)))
    .map((it) => ({
      id: Number(it.id),
      category: String(it.category || ''),
      item_name: String(it.itemName || ''),
      code_or_color: String(it.codeOrColor || ''),
      spec_or_size: String(it.specOrSize || ''),
      unit: String(it.unit || 'Rolls'),
      stock: Number(it.stock) || 0,
      low_stock_threshold: Number(it.lowStockThreshold) || 5,
      updated_at: new Date().toISOString(),
    }));

  if (itemRows.length > 0) {
    const { error: upErr } = await supabaseAdmin
      .from('normal_inventory_items')
      .upsert(itemRows, { onConflict: 'id' });
    if (upErr) return { success: mirrorOk };
  }

  // Delete removed items not referenced by logs
  const currentItemIds = new Set(itemRows.map((r) => r.id));
  const { data: existingItems } = await supabaseAdmin.from('normal_inventory_items').select('id');
  if (existingItems) {
    const toRemove = existingItems
      .map((r: AnyRec) => Number(r.id))
      .filter((id) => !currentItemIds.has(id));
    if (toRemove.length > 0) {
      await supabaseAdmin.from('normal_inventory_logs').delete().in('item_id', toRemove);
      await supabaseAdmin.from('normal_inventory_items').delete().in('id', toRemove);
    }
  }

  const validLogRows = logs
    .filter((lg) => Number.isFinite(Number(lg.id)) && currentItemIds.has(Number(lg.itemId)))
    .map((lg) => ({
      id: Number(lg.id),
      item_id: Number(lg.itemId),
      log_date: String(lg.date || ''),
      log_time: String(lg.time || ''),
      category: String(lg.category || ''),
      item_name: String(lg.itemName || ''),
      code_or_color: String(lg.codeOrColor || ''),
      spec_or_size: String(lg.specOrSize || ''),
      unit: String(lg.unit || 'Rolls'),
      movement_type: String(lg.movementType || 'ISSUED'),
      qty: Number(lg.qty) || 0,
      balance_after: Number(lg.balanceAfter) || 0,
      epf_or_person: String(lg.epfOrPerson || ''),
      machine_or_section: String(lg.machineOrSection || ''),
      style_no: String(lg.styleNo || ''),
      remarks: String(lg.remarks || ''),
    }));

  if (validLogRows.length > 0) {
    await supabaseAdmin.from('normal_inventory_logs').upsert(validLogRows, { onConflict: 'id' });
  }

  return { success: true };
}

export async function fetchNeedleCloudAction(): Promise<{
  success: boolean;
  cloudReady: boolean;
  data?: CloudNeedlePayload;
}> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false, cloudReady: false };

  const [typesRes, logsRes, clnRes, adjRes, serialRes] = await Promise.all([
    supabaseAdmin.from('needle_types').select('*').order('id', { ascending: true }),
    supabaseAdmin.from('needle_logs').select('*').order('id', { ascending: false }),
    supabaseAdmin.from('needle_cln_docs').select('*').order('id', { ascending: false }),
    supabaseAdmin.from('needle_stock_adjustments').select('*').order('id', { ascending: false }),
    supabaseAdmin.from('needle_serial_counters').select('*'),
  ]);

  const hasUnifiedSchema =
    !typesRes.error &&
    !logsRes.error &&
    (typesRes.data?.length === 0 || 'needle_system' in (typesRes.data?.[0] || {}));

  if (hasUnifiedSchema) {
    const types = (typesRes.data || [])
      .filter((r: AnyRec) => Number.isFinite(Number(r.id)) && 'needle_system' in r)
      .map((r: AnyRec) => ({
        id: Number(r.id),
        system: String(r.needle_system || ''),
        size: String(r.needle_size || ''),
        ref: String(r.needle_ref || '-'),
        point: String(r.needle_point || '-'),
        stock: Number(r.stock) || 0,
        lowStockQty: Number(r.low_stock_qty) || 50,
      }));

    const logs = (logsRes.data || [])
      .filter(
        (r: AnyRec) =>
          Number.isFinite(Number(r.id)) &&
          Number(r.id) !== 1794690547255 &&
          Number(r.id) !== 1794690519583
      )
      .map((r: AnyRec) => ({
        id: Number(r.id),
        serialNo:
          r.serial_no !== null && r.serial_no !== undefined && Number(r.serial_no) > 0
            ? Number(r.serial_no)
            : undefined,
        date: String(r.log_date || ''),
        styleNo: String(r.style_no || ''),
        epfNo: String(r.epf_no || ''),
        seamLocation: String(r.seam_location || ''),
        size: String(r.needle_size || r.size || ''),
        type: String(r.needle_type || ''),
        time: String(r.log_time || ''),
        traced: (['Y', 'N', '-'].includes(String(r.traced)) ? String(r.traced) : '-') as
          | 'Y'
          | 'N'
          | '-',
        mcNumber: String(r.mc_number || ''),
        sign: String(r.sign_by || r.sign || ''),
        actionType: String(r.action_type || 'BROKEN'),
      }));

    const clnDocs = !clnRes.error
      ? (clnRes.data || []).map((r: AnyRec) =>
          r.payload && typeof r.payload === 'object' ? r.payload : r
        )
      : [];

    const adjustments = !adjRes.error
      ? (adjRes.data || []).map((r: AnyRec) => ({
          id: Number(r.id),
          adjustedAt: String(r.adjusted_at || ''),
          needleId: Number(r.needle_type_id || 0),
          needleLabel: String(r.needle_label || ''),
          previousQty: Number(r.previous_qty) || 0,
          newQty: Number(r.new_qty) || 0,
          diff: Number(r.diff) || 0,
          reason: String(r.reason || ''),
          adjustedBy: String(r.adjusted_by || ''),
        }))
      : [];

    const serialCounters: Record<string, number> = {};
    if (!serialRes.error && Array.isArray(serialRes.data)) {
      for (const s of serialRes.data as AnyRec[]) {
        if (s.series_key) {
          serialCounters[String(s.series_key)] = Number(s.current_no) || 1;
        }
      }
    }

    if (types.length > 0 || logs.length > 0) {
      return {
        success: true,
        cloudReady: true,
        data: { types, logs, clnDocs, adjustments, serialCounters },
      };
    }
  }

  const res = await readCloudLedger<CloudNeedlePayload>(NEEDLE_CLOUD_KEY, {
    types: [],
    logs: [],
    clnDocs: [],
    adjustments: [],
  });
  return {
    success: true,
    cloudReady: res.cloudReady,
    data: res.data,
  };
}

export async function saveNeedleCloudAction(payload: CloudNeedlePayload): Promise<{
  success: boolean;
}> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false };

  // Keep Storage JSON mirror as backup
  const mirrorOk = await writeCloudLedger(NEEDLE_CLOUD_KEY, payload);

  const types = Array.isArray(payload.types) ? (payload.types as AnyRec[]) : [];
  const logs = Array.isArray(payload.logs) ? (payload.logs as AnyRec[]) : [];
  const clnDocs = Array.isArray(payload.clnDocs) ? (payload.clnDocs as AnyRec[]) : [];
  const adjustments = Array.isArray(payload.adjustments) ? (payload.adjustments as AnyRec[]) : [];

  const typeRows = types
    .filter((t) => Number.isFinite(Number(t.id)))
    .map((t) => ({
      id: Number(t.id),
      needle_system: String(t.system || ''),
      needle_size: String(t.size || ''),
      needle_ref: String(t.ref || '-'),
      needle_point: String(t.point || '-'),
      stock: Number(t.stock) || 0,
      low_stock_qty: Number(t.lowStockQty) || 50,
      updated_at: new Date().toISOString(),
    }));

  if (typeRows.length > 0) {
    const { error: upErr } = await supabaseAdmin
      .from('needle_types')
      .upsert(typeRows, { onConflict: 'id' });
    if (upErr) return { success: mirrorOk };
  }

  const typeBySysAndSize = new Map<string, number>();
  for (const t of typeRows) {
    typeBySysAndSize.set(
      `${t.needle_system.trim().toLowerCase()}||${t.needle_size.trim().toLowerCase()}`,
      t.id
    );
  }
  const validTypeIds = new Set(typeRows.map((t) => t.id));

  const { data: existingTypes } = await supabaseAdmin.from('needle_types').select('id');
  if (existingTypes) {
    const toRemove = existingTypes
      .map((r: AnyRec) => Number(r.id))
      .filter((id) => Number.isFinite(id) && !validTypeIds.has(id));
    if (toRemove.length > 0) {
      await supabaseAdmin.from('needle_types').delete().in('id', toRemove);
    }
  }

  const logRows = logs
    .filter(
      (lg) =>
        Number.isFinite(Number(lg.id)) &&
        Number(lg.id) !== 1794690547255 &&
        Number(lg.id) !== 1794690519583
    )
    .map((lg) => {
      const sysKey = `${String(lg.type || '').trim().toLowerCase()}||${String(lg.size || '')
        .trim()
        .toLowerCase()}`;
      const rawSerial = Number(lg.serialNo);
      return {
        id: Number(lg.id),
        needle_type_id: typeBySysAndSize.get(sysKey) || null,
        serial_no: Number.isFinite(rawSerial) && rawSerial > 0 ? Math.floor(rawSerial) : null,
        log_date: String(lg.date || ''),
        log_time: String(lg.time || ''),
        style_no: String(lg.styleNo || ''),
        epf_no: String(lg.epfNo || ''),
        seam_location: String(lg.seamLocation || ''),
        needle_size: String(lg.size || ''),
        needle_type: String(lg.type || ''),
        traced: String(lg.traced || '-'),
        mc_number: String(lg.mcNumber || ''),
        sign_by: String(lg.sign || ''),
        action_type: String(lg.actionType || 'BROKEN'),
      };
    });

  if (logRows.length > 0) {
    await supabaseAdmin.from('needle_logs').upsert(logRows, { onConflict: 'id' });
  }

  const validLogIds = new Set(logRows.map((l) => l.id));
  const { data: existingLogs } = await supabaseAdmin.from('needle_logs').select('id');
  if (existingLogs) {
    const logsToRemove = existingLogs
      .map((r: AnyRec) => Number(r.id))
      .filter((id) => Number.isFinite(id) && !validLogIds.has(id));
    if (logsToRemove.length > 0) {
      await supabaseAdmin.from('needle_logs').delete().in('id', logsToRemove);
    }
  }

  if (payload.serialCounters && typeof payload.serialCounters === 'object') {
    const counterRows = Object.entries(payload.serialCounters)
      .filter(([k, v]) => Boolean(k) && Number.isFinite(Number(v)))
      .map(([series_key, v]) => ({
        series_key,
        current_no: Math.max(1, Math.floor(Number(v))),
        updated_at: new Date().toISOString(),
      }));
    if (counterRows.length > 0) {
      await supabaseAdmin
        .from('needle_serial_counters')
        .upsert(counterRows, { onConflict: 'series_key' });
    }
  }

  const clnRows = clnDocs
    .filter((d) => Number.isFinite(Number(d.id)))
    .map((d) => ({
      id: Number(d.id),
      doc_no: String(d.docNo || ''),
      doc_date: String(d.date || ''),
      payload: d,
    }));
  if (clnRows.length > 0) {
    await supabaseAdmin.from('needle_cln_docs').upsert(clnRows, { onConflict: 'id' });
  }

  const adjRows = adjustments
    .filter((a) => Number.isFinite(Number(a.id)))
    .map((a) => {
      const nId = Number(a.needleId);
      return {
        id: Number(a.id),
        needle_type_id: validTypeIds.has(nId) ? nId : null,
        needle_label: String(a.needleLabel || ''),
        previous_qty: Number(a.previousQty) || 0,
        new_qty: Number(a.newQty) || 0,
        diff: Number(a.diff) || 0,
        reason: String(a.reason || ''),
        adjusted_by: String(a.adjustedBy || ''),
        adjusted_at: String(a.adjustedAt || ''),
      };
    });
  if (adjRows.length > 0) {
    await supabaseAdmin.from('needle_stock_adjustments').upsert(adjRows, { onConflict: 'id' });
  }

  return { success: true };
}
