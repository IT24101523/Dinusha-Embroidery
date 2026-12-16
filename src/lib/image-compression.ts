const MAX_RECEIPT_INPUT_BYTES = 15 * 1024 * 1024;
const TARGET_RECEIPT_DATA_URL_CHARS = 220_000; // ~165 KB decoded

function renderResizedJpeg(
  img: HTMLImageElement,
  maxSide: number,
  quality: number
): string {
  const longestSide = Math.max(img.width, img.height, 1);
  const scale = longestSide > maxSide ? maxSide / longestSide : 1;
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image compression canvas.');
  }

  // Paint white background first so transparent PNG receipts do not turn black in JPEG.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Compresses an uploaded bill or receipt image client-side before storing it
 * in Postgres/Supabase, keeping text legible while cutting size ~20-30x.
 */
export function compressBillReceiptImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Only image files (JPG, PNG, WebP) are supported for receipts.'));
      return;
    }
    if (file.size > MAX_RECEIPT_INPUT_BYTES) {
      reject(new Error('Receipt image must be 15 MB or smaller before compression.'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const attempts: Array<[number, number]> = [
          [1400, 0.76],
          [1400, 0.62],
          [1400, 0.48],
          [1050, 0.5],
          [1050, 0.38],
        ];

        let result = '';
        for (const [maxSide, quality] of attempts) {
          result = renderResizedJpeg(img, maxSide, quality);
          if (result.length <= TARGET_RECEIPT_DATA_URL_CHARS) {
            break;
          }
        }
        resolve(result);
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Failed to compress receipt image.'));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Invalid or corrupted receipt image file.'));
    };

    img.src = objectUrl;
  });
}

/**
 * Estimates the stored byte size (in KB) of a base64 data URL.
 */
export function estimateDataUrlKb(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const base64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  return Math.max(1, Math.round((base64Len * 0.75) / 1024));
}
