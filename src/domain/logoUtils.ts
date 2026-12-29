const ALLOWED_LOGO_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB raw upload cap
const MAX_OUTPUT_WIDTH = 420;
const MAX_OUTPUT_HEIGHT = 180;

export function computeLogoDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth = MAX_OUTPUT_WIDTH,
  maxHeight = MAX_OUTPUT_HEIGHT,
): { width: number; height: number } {
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: maxWidth, height: maxHeight };
  }
  const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

export function validateLogoFile(file: Pick<File, 'type' | 'size'>): string | null {
  if (!ALLOWED_LOGO_TYPES.has(file.type)) {
    return 'Please upload a PNG, JPG, WebP, or GIF image file.';
  }
  if (file.size > MAX_INPUT_BYTES) {
    return 'Logo image must be smaller than 5 MB.';
  }
  return null;
}

/**
 * Resizes and compresses an uploaded shop logo into a lightweight PNG data URL
 * so it stays fast offline inside IndexedDB and prints crisply on thermal paper.
 */
export async function processLogoFileToDataUrl(file: File): Promise<string> {
  const validationError = validateLogoFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode image file.'));
    el.src = rawDataUrl;
  });

  const { width, height } = computeLogoDimensions(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas unavailable for logo resizing.');
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/png');
}

export function resolveReceiptLogoUrl(
  settingsLogo?: string,
  branchLogo?: string,
  showLogoOnReceipt = true,
): string | undefined {
  if (!showLogoOnReceipt) return undefined;
  const chosen = branchLogo?.trim() || settingsLogo?.trim();
  return chosen ? chosen : undefined;
}
