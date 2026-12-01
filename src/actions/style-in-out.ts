'use server';

import crypto from 'node:crypto';
import { supabaseAdmin, formatSupabaseError } from '@/lib/supabase/admin';
import { readCloudLedger, writeCloudLedger } from '@/lib/supabase/cloud-kv';
import { revalidatePath } from 'next/cache';

const STYLE_IN_OUT_CLOUD_KEY = 'style_in_out_v1';

interface CloudStyleInOutLedger {
  batches: StyleInBatchEntity[];
  bundles: StyleBundleEntity[];
  despatches: StyleDespatchEntity[];
}

const EMPTY_STYLE_IN_OUT_LEDGER: CloudStyleInOutLedger = {
  batches: [],
  bundles: [],
  despatches: [],
};

export type BundleMdStatus = 'PENDING' | 'PASS' | 'FAIL';
export type BundleWorkflowStatus = 'IN_HOUSE' | 'READY_FOR_OUT' | 'DISPATCHED';

export interface StyleInBatchEntity {
  id: string;
  batchNo: string;
  receivedDate: string;
  styleId: string | null;
  styleCode: string;
  styleName: string;
  companyName: string;
  cutNo: string;
  color: string;
  partsNote: string;
  clientRefNo: string;
  receivedBy: string;
  checkedBy: string;
  remarks: string;
  createdAt: string;
}

export interface StyleBundleEntity {
  id: string;
  batchId: string | null;
  styleId: string | null;
  styleCode: string;
  styleName: string;
  companyName: string;
  receivedDate: string;
  cutNo: string;
  jobNo: string;
  bundleNo: string;
  ratio: string;
  noRange: string;
  size: string;
  partName: string;
  tagQty: number;
  goodQty: number;
  mdQty: number;
  edQty: number;
  fabDamageQty: number;
  printDamageQty: number;
  mdStatus: BundleMdStatus;
  status: BundleWorkflowStatus;
  checkedBy: string;
  checkedDate: string | null;
  despatchId: string | null;
  remarks: string;
  createdAt: string;
}

export interface StyleDespatchEntity {
  id: string;
  despatchNo: string;
  gatepassNo: string;
  checklistNo: string;
  despatchDate: string;
  companyName: string;
  toPerson: string;
  vehicleNo: string;
  driverName: string;
  mdStatus: 'PASS' | 'FAIL';
  checkedBy: string;
  despatchedBy: string;
  authorizedBy: string;
  receivedBy: string;
  remarks: string;
  totalBundles: number;
  totalQty: number;
  totalEd: number;
  totalMd: number;
  createdAt: string;
}

export interface StyleInOutBundle {
  cloudReady: boolean;
  batches: StyleInBatchEntity[];
  bundles: StyleBundleEntity[];
  despatches: StyleDespatchEntity[];
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const msg = String((err as { message?: string }).message || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('Could not find the table') ||
    msg.includes('does not exist')
  );
}

function mapBatch(row: Record<string, unknown>): StyleInBatchEntity {
  return {
    id: String(row.id),
    batchNo: String(row.batch_no || ''),
    receivedDate: String(row.received_date || new Date().toISOString().split('T')[0]),
    styleId: row.style_id ? String(row.style_id) : null,
    styleCode: String(row.style_code || ''),
    styleName: String(row.style_name || ''),
    companyName: String(row.company_name || ''),
    cutNo: String(row.cut_no || ''),
    color: String(row.color || ''),
    partsNote: String(row.parts_note || ''),
    clientRefNo: String(row.client_ref_no || ''),
    receivedBy: String(row.received_by || ''),
    checkedBy: String(row.checked_by || ''),
    remarks: String(row.remarks || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapBundle(row: Record<string, unknown>): StyleBundleEntity {
  const rawMd = String(row.md_status || 'PENDING').toUpperCase();
  const mdStatus: BundleMdStatus =
    rawMd === 'PASS' ? 'PASS' : rawMd === 'FAIL' ? 'FAIL' : 'PENDING';
  const rawStatus = String(row.status || 'IN_HOUSE').toUpperCase();
  const status: BundleWorkflowStatus =
    rawStatus === 'DISPATCHED'
      ? 'DISPATCHED'
      : rawStatus === 'READY_FOR_OUT'
      ? 'READY_FOR_OUT'
      : 'IN_HOUSE';

  return {
    id: String(row.id),
    batchId: row.batch_id ? String(row.batch_id) : null,
    styleId: row.style_id ? String(row.style_id) : null,
    styleCode: String(row.style_code || ''),
    styleName: String(row.style_name || ''),
    companyName: String(row.company_name || ''),
    receivedDate: String(row.received_date || new Date().toISOString().split('T')[0]),
    cutNo: String(row.cut_no || ''),
    jobNo: String(row.job_no || ''),
    bundleNo: String(row.bundle_no || ''),
    ratio: String(row.ratio || ''),
    noRange: String(row.no_range || ''),
    size: String(row.size || ''),
    partName: String(row.part_name || ''),
    tagQty: Math.max(0, Number(row.tag_qty || 0)),
    goodQty: Math.max(0, Number(row.good_qty || 0)),
    mdQty: Math.max(0, Number(row.md_qty || 0)),
    edQty: Math.max(0, Number(row.ed_qty || 0)),
    fabDamageQty: Math.max(0, Number(row.fab_damage_qty || 0)),
    printDamageQty: Math.max(0, Number(row.print_damage_qty || 0)),
    mdStatus,
    status,
    checkedBy: String(row.checked_by || ''),
    checkedDate: row.checked_date ? String(row.checked_date) : null,
    despatchId: row.despatch_id ? String(row.despatch_id) : null,
    remarks: String(row.remarks || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapDespatch(row: Record<string, unknown>): StyleDespatchEntity {
  const rawMd = String(row.md_status || 'PASS').toUpperCase();
  return {
    id: String(row.id),
    despatchNo: String(row.despatch_no || ''),
    gatepassNo: String(row.gatepass_no || ''),
    checklistNo: String(row.checklist_no || ''),
    despatchDate: String(row.despatch_date || new Date().toISOString().split('T')[0]),
    companyName: String(row.company_name || ''),
    toPerson: String(row.to_person || ''),
    vehicleNo: String(row.vehicle_no || ''),
    driverName: String(row.driver_name || ''),
    mdStatus: rawMd === 'FAIL' ? 'FAIL' : 'PASS',
    checkedBy: String(row.checked_by || ''),
    despatchedBy: String(row.despatched_by || ''),
    authorizedBy: String(row.authorized_by || ''),
    receivedBy: String(row.received_by || ''),
    remarks: String(row.remarks || ''),
    totalBundles: Math.max(0, Number(row.total_bundles || 0)),
    totalQty: Math.max(0, Number(row.total_qty || 0)),
    totalEd: Math.max(0, Number(row.total_ed || 0)),
    totalMd: Math.max(0, Number(row.total_md || 0)),
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

export async function fetchStyleInOutBundleAction(): Promise<{
  success: boolean;
  data?: StyleInOutBundle;
  error?: string;
}> {
  try {
    const [batchesRes, bundlesRes, despatchesRes] = await Promise.all([
      supabaseAdmin
        .from('style_in_batches')
        .select('*')
        .order('received_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('style_bundles')
        .select('*')
        .order('received_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('style_despatches')
        .select('*')
        .order('despatch_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (
      isMissingTableError(batchesRes.error) ||
      isMissingTableError(bundlesRes.error) ||
      isMissingTableError(despatchesRes.error)
    ) {
      const ledger = await readCloudLedger<CloudStyleInOutLedger>(
        STYLE_IN_OUT_CLOUD_KEY,
        EMPTY_STYLE_IN_OUT_LEDGER
      );
      return {
        success: true,
        data: {
          cloudReady: ledger.cloudReady,
          batches: Array.isArray(ledger.data.batches) ? ledger.data.batches : [],
          bundles: Array.isArray(ledger.data.bundles) ? ledger.data.bundles : [],
          despatches: Array.isArray(ledger.data.despatches) ? ledger.data.despatches : [],
        },
      };
    }

    if (batchesRes.error) throw new Error(formatSupabaseError(batchesRes.error));
    if (bundlesRes.error) throw new Error(formatSupabaseError(bundlesRes.error));
    if (despatchesRes.error) throw new Error(formatSupabaseError(despatchesRes.error));

    const dbBatches = (batchesRes.data || []).map(mapBatch);
    const dbBundles = (bundlesRes.data || []).map(mapBundle);
    const dbDespatches = (despatchesRes.data || []).map(mapDespatch);

    if (dbBatches.length === 0 && dbBundles.length === 0 && dbDespatches.length === 0) {
      const ledger = await readCloudLedger<CloudStyleInOutLedger>(
        STYLE_IN_OUT_CLOUD_KEY,
        EMPTY_STYLE_IN_OUT_LEDGER
      );
      if (
        (ledger.data.batches && ledger.data.batches.length > 0) ||
        (ledger.data.bundles && ledger.data.bundles.length > 0) ||
        (ledger.data.despatches && ledger.data.despatches.length > 0)
      ) {
        return {
          success: true,
          data: {
            cloudReady: true,
            batches: ledger.data.batches || [],
            bundles: ledger.data.bundles || [],
            despatches: ledger.data.despatches || [],
          },
        };
      }
    }

    return {
      success: true,
      data: {
        cloudReady: true,
        batches: dbBatches,
        bundles: dbBundles,
        despatches: dbDespatches,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to fetch Style In & Out records',
    };
  }
}

export interface CreateStyleInBatchPayload {
  batchNo: string;
  receivedDate: string;
  styleId: string | null;
  styleCode: string;
  styleName: string;
  companyName: string;
  cutNo: string;
  color: string;
  partsNote: string;
  clientRefNo: string;
  receivedBy: string;
  checkedBy: string;
  remarks: string;
  bundles: Array<{
    cutNo: string;
    jobNo?: string;
    bundleNo: string;
    ratio?: string;
    noRange?: string;
    size: string;
    partName?: string;
    tagQty: number;
    fabDamageQty?: number;
    printDamageQty?: number;
    remarks?: string;
  }>;
}

export async function createStyleInBatchAction(
  payload: CreateStyleInBatchPayload
): Promise<{
  success: boolean;
  cloudReady?: boolean;
  batch?: StyleInBatchEntity;
  bundles?: StyleBundleEntity[];
  error?: string;
}> {
  try {
    const { data: batchRow, error: batchErr } = await supabaseAdmin
      .from('style_in_batches')
      .insert({
        batch_no: payload.batchNo.trim(),
        received_date: payload.receivedDate,
        style_id: payload.styleId || null,
        style_code: payload.styleCode.trim(),
        style_name: payload.styleName.trim(),
        company_name: payload.companyName.trim(),
        cut_no: payload.cutNo.trim(),
        color: payload.color.trim(),
        parts_note: payload.partsNote.trim(),
        client_ref_no: payload.clientRefNo.trim(),
        received_by: payload.receivedBy.trim(),
        checked_by: payload.checkedBy.trim(),
        remarks: payload.remarks.trim(),
      })
      .select('*')
      .single();

    if (batchErr) {
      if (isMissingTableError(batchErr)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        const nowIso = new Date().toISOString();
        const newBatch: StyleInBatchEntity = {
          id: crypto.randomUUID(),
          batchNo: payload.batchNo.trim(),
          receivedDate: payload.receivedDate,
          styleId: payload.styleId || null,
          styleCode: payload.styleCode.trim(),
          styleName: payload.styleName.trim(),
          companyName: payload.companyName.trim(),
          cutNo: payload.cutNo.trim(),
          color: payload.color.trim(),
          partsNote: payload.partsNote.trim(),
          clientRefNo: payload.clientRefNo.trim(),
          receivedBy: payload.receivedBy.trim(),
          checkedBy: payload.checkedBy.trim(),
          remarks: payload.remarks.trim(),
          createdAt: nowIso,
        };
        const newBundles: StyleBundleEntity[] = payload.bundles.map((b) => {
          const tagQty = Math.max(0, Math.round(Number(b.tagQty) || 0));
          const fabDmg = Math.max(0, Math.round(Number(b.fabDamageQty) || 0));
          const printDmg = Math.max(0, Math.round(Number(b.printDamageQty) || 0));
          return {
            id: crypto.randomUUID(),
            batchId: newBatch.id,
            styleId: payload.styleId || null,
            styleCode: payload.styleCode.trim(),
            styleName: payload.styleName.trim(),
            companyName: payload.companyName.trim(),
            receivedDate: payload.receivedDate,
            cutNo: (b.cutNo || payload.cutNo || '').trim(),
            jobNo: (b.jobNo || b.cutNo || payload.cutNo || '').trim(),
            bundleNo: b.bundleNo.trim(),
            ratio: (b.ratio || '').trim(),
            noRange: (b.noRange || '').trim(),
            size: b.size.trim(),
            partName: (b.partName || payload.partsNote || '').trim(),
            tagQty,
            goodQty: Math.max(0, tagQty - fabDmg - printDmg),
            mdQty: 0,
            edQty: 0,
            fabDamageQty: fabDmg,
            printDamageQty: printDmg,
            mdStatus: 'PENDING',
            status: 'IN_HOUSE',
            checkedBy: payload.checkedBy.trim(),
            checkedDate: null,
            despatchId: null,
            remarks: (b.remarks || '').trim(),
            createdAt: nowIso,
          };
        });
        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: [newBatch, ...(ledger.data.batches || [])],
          bundles: [...newBundles, ...(ledger.data.bundles || [])],
          despatches: ledger.data.despatches || [],
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return {
          success: true,
          cloudReady: true,
          batch: newBatch,
          bundles: newBundles,
        };
      }
      throw new Error(formatSupabaseError(batchErr));
    }

    const mappedBatch = mapBatch(batchRow as Record<string, unknown>);

    const bundleInserts = payload.bundles.map((b) => {
      const tagQty = Math.max(0, Math.round(Number(b.tagQty) || 0));
      const fabDmg = Math.max(0, Math.round(Number(b.fabDamageQty) || 0));
      const printDmg = Math.max(0, Math.round(Number(b.printDamageQty) || 0));
      return {
        batch_id: mappedBatch.id,
        style_id: payload.styleId || null,
        style_code: payload.styleCode.trim(),
        style_name: payload.styleName.trim(),
        company_name: payload.companyName.trim(),
        received_date: payload.receivedDate,
        cut_no: (b.cutNo || payload.cutNo || '').trim(),
        job_no: (b.jobNo || b.cutNo || payload.cutNo || '').trim(),
        bundle_no: b.bundleNo.trim(),
        ratio: (b.ratio || '').trim(),
        no_range: (b.noRange || '').trim(),
        size: b.size.trim(),
        part_name: (b.partName || payload.partsNote || '').trim(),
        tag_qty: tagQty,
        good_qty: Math.max(0, tagQty - fabDmg - printDmg),
        md_qty: 0,
        ed_qty: 0,
        fab_damage_qty: fabDmg,
        print_damage_qty: printDmg,
        md_status: 'PENDING',
        status: 'IN_HOUSE',
        checked_by: payload.checkedBy.trim(),
        remarks: (b.remarks || '').trim(),
      };
    });

    const { data: bundleRows, error: bundleErr } = await supabaseAdmin
      .from('style_bundles')
      .insert(bundleInserts)
      .select('*');

    if (bundleErr) {
      throw new Error(formatSupabaseError(bundleErr));
    }

    revalidatePath('/erp');
    return {
      success: true,
      cloudReady: true,
      batch: mappedBatch,
      bundles: (bundleRows || []).map((r) => mapBundle(r as Record<string, unknown>)),
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to save Cut-In batch',
    };
  }
}

export interface UpdateStyleInBatchPayload extends Omit<CreateStyleInBatchPayload, 'bundles'> {
  id: string;
  bundles: Array<{
    id?: string;
    cutNo: string;
    jobNo?: string;
    bundleNo: string;
    ratio?: string;
    noRange?: string;
    size: string;
    partName?: string;
    tagQty: number;
    fabDamageQty?: number;
    printDamageQty?: number;
    remarks?: string;
  }>;
}

export async function updateStyleInBatchAction(
  payload: UpdateStyleInBatchPayload
): Promise<{
  success: boolean;
  cloudReady?: boolean;
  batch?: StyleInBatchEntity;
  bundles?: StyleBundleEntity[];
  error?: string;
}> {
  try {
    const { data: batchRow, error: batchErr } = await supabaseAdmin
      .from('style_in_batches')
      .update({
        batch_no: payload.batchNo.trim(),
        received_date: payload.receivedDate,
        style_id: payload.styleId || null,
        style_code: payload.styleCode.trim(),
        style_name: payload.styleName.trim(),
        company_name: payload.companyName.trim(),
        cut_no: payload.cutNo.trim(),
        color: payload.color.trim(),
        parts_note: payload.partsNote.trim(),
        client_ref_no: payload.clientRefNo.trim(),
        received_by: payload.receivedBy.trim(),
        checked_by: payload.checkedBy.trim(),
        remarks: payload.remarks.trim(),
      })
      .eq('id', payload.id)
      .select('*')
      .single();

    if (batchErr) {
      if (isMissingTableError(batchErr)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        const nowIso = new Date().toISOString();
        const prevBatch = (ledger.data.batches || []).find((b) => b.id === payload.id);
        const updatedBatch: StyleInBatchEntity = {
          id: payload.id,
          batchNo: payload.batchNo.trim(),
          receivedDate: payload.receivedDate,
          styleId: payload.styleId || null,
          styleCode: payload.styleCode.trim(),
          styleName: payload.styleName.trim(),
          companyName: payload.companyName.trim(),
          cutNo: payload.cutNo.trim(),
          color: payload.color.trim(),
          partsNote: payload.partsNote.trim(),
          clientRefNo: payload.clientRefNo.trim(),
          receivedBy: payload.receivedBy.trim(),
          checkedBy: payload.checkedBy.trim(),
          remarks: payload.remarks.trim(),
          createdAt: prevBatch?.createdAt || nowIso,
        };

        const existingBatchBundles = (ledger.data.bundles || []).filter(
          (b) => b.batchId === payload.id
        );
        const existingById = new Map(existingBatchBundles.map((b) => [b.id, b]));
        const otherBundles = (ledger.data.bundles || []).filter((b) => b.batchId !== payload.id);

        const keptIds = new Set<string>();
        const nextBatchBundles: StyleBundleEntity[] = payload.bundles.map((b) => {
          const tagQty = Math.max(0, Math.round(Number(b.tagQty) || 0));
          const fabDmg = Math.max(0, Math.round(Number(b.fabDamageQty) || 0));
          const printDmg = Math.max(0, Math.round(Number(b.printDamageQty) || 0));
          const existing = b.id ? existingById.get(b.id) : undefined;

          if (existing) {
            keptIds.add(existing.id);
            const nextGood = Math.max(
              0,
              tagQty - existing.edQty - existing.mdQty - fabDmg - printDmg
            );
            return {
              ...existing,
              styleId: payload.styleId || null,
              styleCode: payload.styleCode.trim(),
              styleName: payload.styleName.trim(),
              companyName: payload.companyName.trim(),
              receivedDate: payload.receivedDate,
              cutNo: (b.cutNo || payload.cutNo || '').trim(),
              jobNo: (b.jobNo || b.cutNo || payload.cutNo || existing.jobNo || '').trim(),
              bundleNo: b.bundleNo.trim(),
              ratio: (b.ratio || '').trim(),
              noRange: (b.noRange || '').trim(),
              size: b.size.trim(),
              partName: (b.partName || payload.partsNote || '').trim(),
              tagQty,
              goodQty: nextGood,
              fabDamageQty: fabDmg || existing.fabDamageQty,
              printDamageQty: printDmg || existing.printDamageQty,
              checkedBy: payload.checkedBy.trim() || existing.checkedBy,
            };
          }

          return {
            id: crypto.randomUUID(),
            batchId: payload.id,
            styleId: payload.styleId || null,
            styleCode: payload.styleCode.trim(),
            styleName: payload.styleName.trim(),
            companyName: payload.companyName.trim(),
            receivedDate: payload.receivedDate,
            cutNo: (b.cutNo || payload.cutNo || '').trim(),
            jobNo: (b.jobNo || b.cutNo || payload.cutNo || '').trim(),
            bundleNo: b.bundleNo.trim(),
            ratio: (b.ratio || '').trim(),
            noRange: (b.noRange || '').trim(),
            size: b.size.trim(),
            partName: (b.partName || payload.partsNote || '').trim(),
            tagQty,
            goodQty: Math.max(0, tagQty - fabDmg - printDmg),
            mdQty: 0,
            edQty: 0,
            fabDamageQty: fabDmg,
            printDamageQty: printDmg,
            mdStatus: 'PENDING',
            status: 'IN_HOUSE',
            checkedBy: payload.checkedBy.trim(),
            checkedDate: null,
            despatchId: null,
            remarks: (b.remarks || '').trim(),
            createdAt: nowIso,
          };
        });

        // Never drop already-dispatched bundles even if accidentally omitted
        const preservedDispatched = existingBatchBundles.filter(
          (b) => b.status === 'DISPATCHED' && !keptIds.has(b.id)
        );
        const finalBatchBundles = [...nextBatchBundles, ...preservedDispatched];

        const prevBatches = ledger.data.batches || [];
        const hasBatch = prevBatches.some((b) => b.id === payload.id);
        const nextBatches = hasBatch
          ? prevBatches.map((b) => (b.id === payload.id ? updatedBatch : b))
          : [updatedBatch, ...prevBatches];

        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: nextBatches,
          bundles: [...finalBatchBundles, ...otherBundles],
          despatches: ledger.data.despatches || [],
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return {
          success: true,
          cloudReady: true,
          batch: updatedBatch,
          bundles: finalBatchBundles,
        };
      }
      throw new Error(formatSupabaseError(batchErr));
    }

    const mappedBatch = mapBatch(batchRow as Record<string, unknown>);

    const { data: existingRows, error: exErr } = await supabaseAdmin
      .from('style_bundles')
      .select('*')
      .eq('batch_id', payload.id);
    if (exErr) throw new Error(formatSupabaseError(exErr));

    const existingMapped = (existingRows || []).map((r) => mapBundle(r as Record<string, unknown>));
    const existingById = new Map(existingMapped.map((b) => [b.id, b]));
    const incomingIds = new Set(
      payload.bundles.map((b) => b.id).filter((id): id is string => Boolean(id))
    );

    const idsToDelete = existingMapped
      .filter((b) => !incomingIds.has(b.id) && b.status !== 'DISPATCHED')
      .map((b) => b.id);

    if (idsToDelete.length > 0) {
      const { error: delErr } = await supabaseAdmin
        .from('style_bundles')
        .delete()
        .in('id', idsToDelete);
      if (delErr) throw new Error(formatSupabaseError(delErr));
    }

    const finalBundles: StyleBundleEntity[] = [];

    for (const b of payload.bundles) {
      const tagQty = Math.max(0, Math.round(Number(b.tagQty) || 0));
      const fabDmg = Math.max(0, Math.round(Number(b.fabDamageQty) || 0));
      const printDmg = Math.max(0, Math.round(Number(b.printDamageQty) || 0));
      const existing = b.id ? existingById.get(b.id) : undefined;

      if (existing) {
        const nextGood = Math.max(0, tagQty - existing.edQty - existing.mdQty - fabDmg - printDmg);
        const { data: updRow, error: updErr } = await supabaseAdmin
          .from('style_bundles')
          .update({
            style_id: payload.styleId || null,
            style_code: payload.styleCode.trim(),
            style_name: payload.styleName.trim(),
            company_name: payload.companyName.trim(),
            received_date: payload.receivedDate,
            cut_no: (b.cutNo || payload.cutNo || '').trim(),
            job_no: (b.jobNo || b.cutNo || payload.cutNo || existing.jobNo || '').trim(),
            bundle_no: b.bundleNo.trim(),
            ratio: (b.ratio || '').trim(),
            no_range: (b.noRange || '').trim(),
            size: b.size.trim(),
            part_name: (b.partName || payload.partsNote || '').trim(),
            tag_qty: tagQty,
            good_qty: nextGood,
            checked_by: payload.checkedBy.trim() || existing.checkedBy,
          })
          .eq('id', existing.id)
          .select('*')
          .single();
        if (updErr) throw new Error(formatSupabaseError(updErr));
        if (updRow) finalBundles.push(mapBundle(updRow as Record<string, unknown>));
      } else {
        const { data: insRow, error: insErr } = await supabaseAdmin
          .from('style_bundles')
          .insert({
            batch_id: mappedBatch.id,
            style_id: payload.styleId || null,
            style_code: payload.styleCode.trim(),
            style_name: payload.styleName.trim(),
            company_name: payload.companyName.trim(),
            received_date: payload.receivedDate,
            cut_no: (b.cutNo || payload.cutNo || '').trim(),
            job_no: (b.jobNo || b.cutNo || payload.cutNo || '').trim(),
            bundle_no: b.bundleNo.trim(),
            ratio: (b.ratio || '').trim(),
            no_range: (b.noRange || '').trim(),
            size: b.size.trim(),
            part_name: (b.partName || payload.partsNote || '').trim(),
            tag_qty: tagQty,
            good_qty: Math.max(0, tagQty - fabDmg - printDmg),
            md_qty: 0,
            ed_qty: 0,
            fab_damage_qty: fabDmg,
            print_damage_qty: printDmg,
            md_status: 'PENDING',
            status: 'IN_HOUSE',
            checked_by: payload.checkedBy.trim(),
            remarks: (b.remarks || '').trim(),
          })
          .select('*')
          .single();
        if (insErr) throw new Error(formatSupabaseError(insErr));
        if (insRow) finalBundles.push(mapBundle(insRow as Record<string, unknown>));
      }
    }

    const preservedDispatched = existingMapped.filter(
      (b) => b.status === 'DISPATCHED' && !incomingIds.has(b.id)
    );
    finalBundles.push(...preservedDispatched);

    revalidatePath('/erp');
    return {
      success: true,
      cloudReady: true,
      batch: mappedBatch,
      bundles: finalBundles,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to update Cut-In batch',
    };
  }
}

export async function deleteStyleInBatchAction(batchId: string): Promise<{
  success: boolean;
  cloudReady?: boolean;
  error?: string;
}> {
  try {
    const { error } = await supabaseAdmin.from('style_in_batches').delete().eq('id', batchId);
    if (error) {
      if (isMissingTableError(error)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: (ledger.data.batches || []).filter((b) => b.id !== batchId),
          bundles: (ledger.data.bundles || []).filter((b) => b.batchId !== batchId),
          despatches: ledger.data.despatches || [],
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return { success: true, cloudReady: true };
      }
      throw new Error(formatSupabaseError(error));
    }
    revalidatePath('/erp');
    return { success: true, cloudReady: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to delete batch',
    };
  }
}

export interface UpdateStyleBundlePayload {
  id: string;
  jobNo?: string;
  goodQty?: number;
  mdQty?: number;
  edQty?: number;
  mdStatus?: BundleMdStatus;
  status?: BundleWorkflowStatus;
  checkedBy?: string;
  checkedDate?: string | null;
  remarks?: string;
}

export async function updateStyleBundleCheckAction(
  payload: UpdateStyleBundlePayload
): Promise<{
  success: boolean;
  cloudReady?: boolean;
  bundle?: StyleBundleEntity;
  error?: string;
}> {
  try {
    const updateObj: Record<string, unknown> = {};
    if (payload.jobNo !== undefined) updateObj.job_no = payload.jobNo.trim();
    if (payload.goodQty !== undefined)
      updateObj.good_qty = Math.max(0, Math.round(Number(payload.goodQty) || 0));
    if (payload.mdQty !== undefined)
      updateObj.md_qty = Math.max(0, Math.round(Number(payload.mdQty) || 0));
    if (payload.edQty !== undefined)
      updateObj.ed_qty = Math.max(0, Math.round(Number(payload.edQty) || 0));
    if (payload.mdStatus !== undefined) updateObj.md_status = payload.mdStatus;
    if (payload.status !== undefined) updateObj.status = payload.status;
    if (payload.checkedBy !== undefined) updateObj.checked_by = payload.checkedBy.trim();
    if (payload.checkedDate !== undefined) updateObj.checked_date = payload.checkedDate;
    if (payload.remarks !== undefined) updateObj.remarks = payload.remarks.trim();

    const { data, error } = await supabaseAdmin
      .from('style_bundles')
      .update(updateObj)
      .eq('id', payload.id)
      .select('*')
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        let updatedItem: StyleBundleEntity | undefined;
        const nextBundles = (ledger.data.bundles || []).map((b) => {
          if (b.id !== payload.id) return b;
          updatedItem = {
            ...b,
            ...(payload.jobNo !== undefined ? { jobNo: payload.jobNo.trim() } : {}),
            ...(payload.goodQty !== undefined
              ? { goodQty: Math.max(0, Math.round(Number(payload.goodQty) || 0)) }
              : {}),
            ...(payload.mdQty !== undefined
              ? { mdQty: Math.max(0, Math.round(Number(payload.mdQty) || 0)) }
              : {}),
            ...(payload.edQty !== undefined
              ? { edQty: Math.max(0, Math.round(Number(payload.edQty) || 0)) }
              : {}),
            ...(payload.mdStatus !== undefined ? { mdStatus: payload.mdStatus } : {}),
            ...(payload.status !== undefined ? { status: payload.status } : {}),
            ...(payload.checkedBy !== undefined ? { checkedBy: payload.checkedBy.trim() } : {}),
            ...(payload.checkedDate !== undefined ? { checkedDate: payload.checkedDate } : {}),
            ...(payload.remarks !== undefined ? { remarks: payload.remarks.trim() } : {}),
          };
          return updatedItem;
        });
        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: ledger.data.batches || [],
          bundles: nextBundles,
          despatches: ledger.data.despatches || [],
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return { success: true, cloudReady: true, bundle: updatedItem };
      }
      throw new Error(formatSupabaseError(error));
    }

    revalidatePath('/erp');
    return {
      success: true,
      cloudReady: true,
      bundle: mapBundle(data as Record<string, unknown>),
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to update bundle',
    };
  }
}

export async function bulkUpdateStyleBundlesStatusAction(
  bundleIds: string[],
  updates: {
    status?: BundleWorkflowStatus;
    mdStatus?: BundleMdStatus;
    checkedBy?: string;
    checkedDate?: string;
  }
): Promise<{
  success: boolean;
  cloudReady?: boolean;
  bundles?: StyleBundleEntity[];
  error?: string;
}> {
  try {
    if (bundleIds.length === 0) return { success: true, cloudReady: true, bundles: [] };
    const updateObj: Record<string, unknown> = {};
    if (updates.status) updateObj.status = updates.status;
    if (updates.mdStatus) updateObj.md_status = updates.mdStatus;
    if (updates.checkedBy !== undefined) updateObj.checked_by = updates.checkedBy.trim();
    if (updates.checkedDate !== undefined) updateObj.checked_date = updates.checkedDate;

    const { data, error } = await supabaseAdmin
      .from('style_bundles')
      .update(updateObj)
      .in('id', bundleIds)
      .select('*');

    if (error) {
      if (isMissingTableError(error)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        const targetSet = new Set(bundleIds);
        const updatedList: StyleBundleEntity[] = [];
        const nextBundles = (ledger.data.bundles || []).map((b) => {
          if (!targetSet.has(b.id)) return b;
          const nextItem: StyleBundleEntity = {
            ...b,
            ...(updates.status ? { status: updates.status } : {}),
            ...(updates.mdStatus ? { mdStatus: updates.mdStatus } : {}),
            ...(updates.checkedBy !== undefined ? { checkedBy: updates.checkedBy.trim() } : {}),
            ...(updates.checkedDate !== undefined ? { checkedDate: updates.checkedDate } : {}),
          };
          updatedList.push(nextItem);
          return nextItem;
        });
        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: ledger.data.batches || [],
          bundles: nextBundles,
          despatches: ledger.data.despatches || [],
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return { success: true, cloudReady: true, bundles: updatedList };
      }
      throw new Error(formatSupabaseError(error));
    }

    revalidatePath('/erp');
    return {
      success: true,
      cloudReady: true,
      bundles: (data || []).map((r) => mapBundle(r as Record<string, unknown>)),
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to update bundles',
    };
  }
}

export async function deleteStyleBundleAction(bundleId: string): Promise<{
  success: boolean;
  cloudReady?: boolean;
  error?: string;
}> {
  try {
    const { error } = await supabaseAdmin.from('style_bundles').delete().eq('id', bundleId);
    if (error) {
      if (isMissingTableError(error)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: ledger.data.batches || [],
          bundles: (ledger.data.bundles || []).filter((b) => b.id !== bundleId),
          despatches: ledger.data.despatches || [],
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return { success: true, cloudReady: true };
      }
      throw new Error(formatSupabaseError(error));
    }
    revalidatePath('/erp');
    return { success: true, cloudReady: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to delete bundle',
    };
  }
}

export interface CreateStyleDespatchPayload {
  despatchNo: string;
  gatepassNo: string;
  checklistNo: string;
  despatchDate: string;
  companyName: string;
  toPerson: string;
  vehicleNo: string;
  driverName: string;
  mdStatus: 'PASS' | 'FAIL';
  checkedBy: string;
  despatchedBy: string;
  authorizedBy: string;
  receivedBy: string;
  remarks: string;
  bundleItems: Array<{
    bundleId: string;
    jobNo: string;
    goodQty: number;
    edQty: number;
    mdQty: number;
    remarks: string;
  }>;
}

export async function createStyleDespatchAction(
  payload: CreateStyleDespatchPayload
): Promise<{
  success: boolean;
  cloudReady?: boolean;
  despatch?: StyleDespatchEntity;
  updatedBundles?: StyleBundleEntity[];
  error?: string;
}> {
  try {
    const totalBundles = payload.bundleItems.length;
    const totalQty = payload.bundleItems.reduce((s, i) => s + Math.max(0, i.goodQty), 0);
    const totalEd = payload.bundleItems.reduce((s, i) => s + Math.max(0, i.edQty), 0);
    const totalMd = payload.bundleItems.reduce((s, i) => s + Math.max(0, i.mdQty), 0);

    const { data: despatchRow, error: despatchErr } = await supabaseAdmin
      .from('style_despatches')
      .insert({
        despatch_no: payload.despatchNo.trim(),
        gatepass_no: payload.gatepassNo.trim(),
        checklist_no: payload.checklistNo.trim(),
        despatch_date: payload.despatchDate,
        company_name: payload.companyName.trim(),
        to_person: payload.toPerson.trim(),
        vehicle_no: payload.vehicleNo.trim(),
        driver_name: payload.driverName.trim(),
        md_status: payload.mdStatus,
        checked_by: payload.checkedBy.trim(),
        despatched_by: payload.despatchedBy.trim(),
        authorized_by: payload.authorizedBy.trim(),
        received_by: payload.receivedBy.trim(),
        remarks: payload.remarks.trim(),
        total_bundles: totalBundles,
        total_qty: totalQty,
        total_ed: totalEd,
        total_md: totalMd,
      })
      .select('*')
      .single();

    if (despatchErr) {
      if (isMissingTableError(despatchErr)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        const nowIso = new Date().toISOString();
        const newDespatch: StyleDespatchEntity = {
          id: crypto.randomUUID(),
          despatchNo: payload.despatchNo.trim(),
          gatepassNo: payload.gatepassNo.trim(),
          checklistNo: payload.checklistNo.trim(),
          despatchDate: payload.despatchDate,
          companyName: payload.companyName.trim(),
          toPerson: payload.toPerson.trim(),
          vehicleNo: payload.vehicleNo.trim(),
          driverName: payload.driverName.trim(),
          mdStatus: payload.mdStatus,
          checkedBy: payload.checkedBy.trim(),
          despatchedBy: payload.despatchedBy.trim(),
          authorizedBy: payload.authorizedBy.trim(),
          receivedBy: payload.receivedBy.trim(),
          remarks: payload.remarks.trim(),
          totalBundles,
          totalQty,
          totalEd,
          totalMd,
          createdAt: nowIso,
        };
        const itemMap = new Map(payload.bundleItems.map((i) => [i.bundleId, i]));
        const updatedList: StyleBundleEntity[] = [];
        const nextBundles = (ledger.data.bundles || []).map((b) => {
          const item = itemMap.get(b.id);
          if (!item) return b;
          const nextItem: StyleBundleEntity = {
            ...b,
            jobNo: item.jobNo.trim(),
            goodQty: Math.max(0, Math.round(Number(item.goodQty) || 0)),
            edQty: Math.max(0, Math.round(Number(item.edQty) || 0)),
            mdQty: Math.max(0, Math.round(Number(item.mdQty) || 0)),
            mdStatus: payload.mdStatus,
            status: 'DISPATCHED',
            despatchId: newDespatch.id,
            checkedBy: payload.checkedBy.trim() || b.checkedBy,
            checkedDate: payload.despatchDate,
            remarks: item.remarks.trim(),
          };
          updatedList.push(nextItem);
          return nextItem;
        });
        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: ledger.data.batches || [],
          bundles: nextBundles,
          despatches: [newDespatch, ...(ledger.data.despatches || [])],
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return {
          success: true,
          cloudReady: true,
          despatch: newDespatch,
          updatedBundles: updatedList,
        };
      }
      throw new Error(formatSupabaseError(despatchErr));
    }

    const mappedDespatch = mapDespatch(despatchRow as Record<string, unknown>);
    const updatedBundles: StyleBundleEntity[] = [];

    for (const item of payload.bundleItems) {
      const { data: bRow, error: bErr } = await supabaseAdmin
        .from('style_bundles')
        .update({
          job_no: item.jobNo.trim(),
          good_qty: Math.max(0, Math.round(Number(item.goodQty) || 0)),
          ed_qty: Math.max(0, Math.round(Number(item.edQty) || 0)),
          md_qty: Math.max(0, Math.round(Number(item.mdQty) || 0)),
          md_status: payload.mdStatus,
          status: 'DISPATCHED',
          despatch_id: mappedDespatch.id,
          checked_by: payload.checkedBy.trim(),
          checked_date: payload.despatchDate,
          remarks: item.remarks.trim(),
        })
        .eq('id', item.bundleId)
        .select('*')
        .single();

      if (bErr) throw new Error(formatSupabaseError(bErr));
      if (bRow) updatedBundles.push(mapBundle(bRow as Record<string, unknown>));
    }

    revalidatePath('/erp');
    return {
      success: true,
      cloudReady: true,
      despatch: mappedDespatch,
      updatedBundles,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to create Despatch Note & Gate Pass',
    };
  }
}

export async function deleteStyleDespatchAction(despatchId: string): Promise<{
  success: boolean;
  cloudReady?: boolean;
  error?: string;
}> {
  try {
    // Revert bundles back to READY_FOR_OUT before deleting despatch
    const { error: revertErr } = await supabaseAdmin
      .from('style_bundles')
      .update({
        status: 'READY_FOR_OUT',
        despatch_id: null,
      })
      .eq('despatch_id', despatchId);

    if (revertErr) {
      if (isMissingTableError(revertErr)) {
        const ledger = await readCloudLedger<CloudStyleInOutLedger>(
          STYLE_IN_OUT_CLOUD_KEY,
          EMPTY_STYLE_IN_OUT_LEDGER
        );
        const nextBundles: StyleBundleEntity[] = (ledger.data.bundles || []).map((b) =>
          b.despatchId === despatchId ? { ...b, status: 'READY_FOR_OUT', despatchId: null } : b
        );
        const nextDespatches = (ledger.data.despatches || []).filter((d) => d.id !== despatchId);
        const ok = await writeCloudLedger<CloudStyleInOutLedger>(STYLE_IN_OUT_CLOUD_KEY, {
          batches: ledger.data.batches || [],
          bundles: nextBundles,
          despatches: nextDespatches,
        });
        if (!ok) {
          return { success: false, cloudReady: false, error: 'CLOUD_TABLE_MISSING' };
        }
        revalidatePath('/erp');
        return { success: true, cloudReady: true };
      }
      throw new Error(formatSupabaseError(revertErr));
    }

    const { error: delErr } = await supabaseAdmin
      .from('style_despatches')
      .delete()
      .eq('id', despatchId);

    if (delErr) throw new Error(formatSupabaseError(delErr));

    revalidatePath('/erp');
    return { success: true, cloudReady: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to cancel despatch',
    };
  }
}
