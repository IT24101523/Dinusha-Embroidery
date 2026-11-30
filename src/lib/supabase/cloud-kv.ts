import { supabaseAdmin } from './admin';

const CLOUD_LEDGER_BUCKET = 'dinusha-erp-ledgers';
let bucketVerified = false;

async function ensureCloudBucket(): Promise<boolean> {
  if (bucketVerified) return true;
  try {
    const { data: buckets, error: listErr } = await supabaseAdmin.storage.listBuckets();
    if (listErr) return false;
    const exists = (buckets || []).some((b) => b.name === CLOUD_LEDGER_BUCKET);
    if (!exists) {
      const { error: createErr } = await supabaseAdmin.storage.createBucket(CLOUD_LEDGER_BUCKET, {
        public: false,
      });
      if (createErr && !String(createErr.message || '').toLowerCase().includes('already exists')) {
        return false;
      }
    }
    bucketVerified = true;
    return true;
  } catch {
    return false;
  }
}

export async function readCloudLedger<T>(
  key: string,
  fallback: T
): Promise<{ cloudReady: boolean; data: T }> {
  const ready = await ensureCloudBucket();
  if (!ready) return { cloudReady: false, data: fallback };

  try {
    const { data, error } = await supabaseAdmin.storage
      .from(CLOUD_LEDGER_BUCKET)
      .download(`ledgers/${key}.json`);

    if (error || !data) {
      const msg = String(error?.message || '').toLowerCase();
      if (
        msg.includes('not found') ||
        msg.includes('object not found') ||
        (error as { statusCode?: string | number } | null)?.statusCode === '404' ||
        (error as { status?: number } | null)?.status === 400
      ) {
        return { cloudReady: true, data: fallback };
      }
      return { cloudReady: true, data: fallback };
    }

    const text = await data.text();
    if (!text.trim()) return { cloudReady: true, data: fallback };
    return { cloudReady: true, data: JSON.parse(text) as T };
  } catch {
    return { cloudReady: false, data: fallback };
  }
}

export async function writeCloudLedger<T>(key: string, value: T): Promise<boolean> {
  const ready = await ensureCloudBucket();
  if (!ready) return false;

  try {
    const payload = Buffer.from(JSON.stringify(value), 'utf-8');
    const { error } = await supabaseAdmin.storage
      .from(CLOUD_LEDGER_BUCKET)
      .upload(`ledgers/${key}.json`, payload, {
        upsert: true,
        contentType: 'application/json',
        cacheControl: '0',
      });
    return !error;
  } catch {
    return false;
  }
}
