'use server';

import { checkErpSessionAction } from '@/actions/auth';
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
}

export async function fetchInventoryCloudAction(): Promise<{
  success: boolean;
  cloudReady: boolean;
  data?: CloudInventoryPayload;
}> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false, cloudReady: false };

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
  const ok = await writeCloudLedger(INVENTORY_CLOUD_KEY, payload);
  return { success: ok };
}

export async function fetchNeedleCloudAction(): Promise<{
  success: boolean;
  cloudReady: boolean;
  data?: CloudNeedlePayload;
}> {
  const session = await checkErpSessionAction();
  if (!session.authenticated) return { success: false, cloudReady: false };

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
  const ok = await writeCloudLedger(NEEDLE_CLOUD_KEY, payload);
  return { success: ok };
}
