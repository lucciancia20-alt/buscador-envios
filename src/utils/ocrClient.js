import { extractTrackingCode } from './trackingPreview';

const DEFAULT_MAX_DIMENSION = 1280;

export async function compressImageFileToJpegBase64(file, maxDimension = DEFAULT_MAX_DIMENSION) {
  let source = null;
  let srcW = 0;
  let srcH = 0;
  let cleanup = () => {};

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      source = bitmap;
      srcW = bitmap.width;
      srcH = bitmap.height;
      cleanup = () => {
        try {
          bitmap.close?.();
        } catch {
          // noop
        }
      };
    } catch {
      source = null;
    }
  }

  if (!source) {
    const objectUrl = URL.createObjectURL(file);
    cleanup = () => URL.revokeObjectURL(objectUrl);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo cargar la imagen seleccionada.'));
      el.src = objectUrl;
    });
    source = img;
    srcW = img.naturalWidth || img.width;
    srcH = img.naturalHeight || img.height;
  }

  try {
    if (!srcW || !srcH) {
      throw new Error('Imagen sin dimensiones válidas.');
    }

    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo procesar la imagen en el navegador.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(source, 0, 0, outW, outH);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return dataUrl.split(',')[1] || '';
  } finally {
    cleanup();
  }
}

export async function recognizeTrackingCodeFromBase64(imageBase64, fallbackMessage) {
  if (!imageBase64) {
    return { ok: false, error: 'No se pudo preparar la imagen. Intentá con otra foto.' };
  }

  const response = await fetch('/api/ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64,
      mimeType: 'image/jpeg',
    }),
  });

  const data = await response.json();

  if (data?.ok && data?.code) {
    const normalizedCode = extractTrackingCode(data.code);
    if (normalizedCode) {
      return { ok: true, code: normalizedCode };
    }
    return { ok: false, error: fallbackMessage };
  }

  return { ok: false, error: data?.error || fallbackMessage };
}
