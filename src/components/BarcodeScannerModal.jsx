import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, X, AlertCircle, Loader2, ScanText, ImageUp } from 'lucide-react';
import { extractTrackingCode } from '../utils/trackingPreview';

const SCANNER_ELEMENT_ID = 'barcode-camera-reader';
const MAX_CAPTURE_WIDTH = 900;
const MAX_UPLOAD_DIMENSION = 1280;

async function compressImageFileToJpegBase64(file) {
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

    const scale = Math.min(1, MAX_UPLOAD_DIMENSION / Math.max(srcW, srcH));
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

export default function BarcodeScannerModal({ open, onClose, onDetected }) {
  const [status, setStatus] = useState('starting'); // starting | ready | error
  const [errorMessage, setErrorMessage] = useState('');
  const [ocrMode, setOcrMode] = useState(null); // null | 'camera' | 'gallery'
  const [ocrFeedback, setOcrFeedback] = useState('');
  const scannerRef = useRef(null);
  const handledRef = useRef(false);
  const fileInputRef = useRef(null);
  const pickingFileRef = useRef(false);
  const ocrLoading = ocrMode !== null;

  const releaseVideoTracks = useCallback(() => {
    const container = document.getElementById(SCANNER_ELEMENT_ID);
    const videos = container ? container.querySelectorAll('video') : [];
    videos.forEach((video) => {
      try {
        const stream = video.srcObject;
        if (stream && typeof stream.getTracks === 'function') {
          stream.getTracks().forEach((track) => {
            try {
              track.stop();
            } catch {
              // noop
            }
          });
        }
        video.srcObject = null;
      } catch {
        // noop
      }
    });
  }, []);

  const stopInstanceSafely = useCallback(
    async (instance) => {
      if (instance && scannerRef.current === instance) {
        scannerRef.current = null;
      }
      if (instance) {
        try {
          if (instance.isScanning) {
            await instance.stop();
          }
        } catch {
          // Ignora errores al detener si ya estaba detenido
        }
        try {
          instance.clear();
        } catch {
          // Ignora errores de limpieza DOM
        }
      }
      releaseVideoTracks();
    },
    [releaseVideoTracks]
  );

  const stopScannerSafely = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    await stopInstanceSafely(instance);
  }, [stopInstanceSafely]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let localInstance = null;
    handledRef.current = false;
    pickingFileRef.current = false;
    setStatus('starting');
    setErrorMessage('');
    setOcrMode(null);
    setOcrFeedback('');

    const startCamera = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setStatus('error');
          setErrorMessage(
            'Tu navegador o dispositivo no permite acceder a la cámara (en celular se requiere HTTPS).'
          );
        }
        return;
      }

      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (cancelled) return;

        const formatsToSupport = [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.QR_CODE,
        ];

        const html5QrCode = new Html5Qrcode(SCANNER_ELEMENT_ID, {
          formatsToSupport,
          verbose: false,
        });
        localInstance = html5QrCode;
        scannerRef.current = html5QrCode;

        await html5QrCode.start(
          { facingMode: 'environment' },
          {
            fps: 12,
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const width = Math.min(Math.floor(viewfinderWidth * 0.86), 340);
              const height = Math.min(Math.floor(viewfinderHeight * 0.42), 140);
              return { width: Math.max(width, 180), height: Math.max(height, 90) };
            },
            aspectRatio: 1.333,
          },
          async (decodedText) => {
            if (handledRef.current || cancelled) return;
            const extracted = extractTrackingCode(decodedText || '');
            if (!extracted) return;

            handledRef.current = true;
            await stopInstanceSafely(html5QrCode);
            onDetected(extracted);
            onClose();
          },
          () => {
            // Frame sin código detectado: ignorar silenciosamente
          }
        );

        if (!cancelled) {
          setStatus('ready');
        } else {
          await stopInstanceSafely(html5QrCode);
        }
      } catch (err) {
        if (cancelled) {
          await stopInstanceSafely(localInstance);
          return;
        }
        const rawMsg = String(err?.name || err?.message || err || '').toLowerCase();

        if (rawMsg.includes('notallowed') || rawMsg.includes('permission')) {
          setErrorMessage(
            'Permiso de cámara denegado. Habilitá el acceso a la cámara en tu navegador para escanear la etiqueta.'
          );
        } else if (
          rawMsg.includes('notfound') ||
          rawMsg.includes('no camera') ||
          rawMsg.includes('overconstrained')
        ) {
          setErrorMessage('No se detectó una cámara disponible en este dispositivo.');
        } else if (rawMsg.includes('notreadable')) {
          setErrorMessage(
            'La cámara está siendo usada por otra aplicación. Cerrala e intentá de nuevo.'
          );
        } else {
          setErrorMessage(
            'No se pudo iniciar la cámara. Verificá los permisos o ingresá el código manualmente.'
          );
        }
        setStatus('error');
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };

    const handlePageHidden = () => {
      if (document.visibilityState === 'hidden') {
        if (pickingFileRef.current) return;
        cancelled = true;
        stopInstanceSafely(localInstance || scannerRef.current);
        onClose();
      }
    };

    const handleWindowFocus = () => {
      if (pickingFileRef.current) {
        setTimeout(() => {
          pickingFileRef.current = false;
        }, 400);
      }
    };

    const handlePageHide = () => {
      if (pickingFileRef.current) return;
      cancelled = true;
      stopInstanceSafely(localInstance || scannerRef.current);
      onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handlePageHidden);
    window.addEventListener('pagehide', handlePageHide);

    startCamera();

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handlePageHidden);
      window.removeEventListener('pagehide', handlePageHide);
      stopInstanceSafely(localInstance || scannerRef.current);
    };
  }, [open, onClose, onDetected, stopInstanceSafely]);

  const submitOcrImage = async (imageBase64, fallbackMessage) => {
    if (!imageBase64) {
      setOcrFeedback('No se pudo preparar la imagen. Intentá con otra foto.');
      return;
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
      if (handledRef.current) return;
      const normalizedCode = extractTrackingCode(data.code);
      if (!normalizedCode) {
        setOcrFeedback(fallbackMessage);
        return;
      }
      handledRef.current = true;
      await stopScannerSafely();
      onDetected(normalizedCode);
      onClose();
      return;
    }

    setOcrFeedback(data?.error || fallbackMessage);
  };

  const handleReadTextOcr = async () => {
    if (ocrLoading || status !== 'ready') return;

    const container = document.getElementById(SCANNER_ELEMENT_ID);
    const video = container?.querySelector('video');

    if (!video || !video.videoWidth || !video.videoHeight) {
      setOcrFeedback('La cámara todavía no está lista. Esperá un instante e intentá de nuevo.');
      return;
    }

    setOcrMode('camera');
    setOcrFeedback('');

    try {
      // Recorte preciso a la región central correspondiente al recuadro blanco guía + 10% de margen
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const videoRect = video.getBoundingClientRect();

      let cropW;
      let cropH;

      if (videoRect.width > 0 && videoRect.height > 0) {
        const boxCssW = Math.max(Math.min(Math.floor(videoRect.width * 0.86), 340), 180);
        const boxCssH = Math.max(Math.min(Math.floor(videoRect.height * 0.42), 140), 90);
        const marginFactor = 1.1; // ~10% margen de seguridad
        const ratioW = Math.min(1, (boxCssW * marginFactor) / videoRect.width);
        const ratioH = Math.min(1, (boxCssH * marginFactor) / videoRect.height);
        cropW = Math.round(vw * ratioW);
        cropH = Math.round(vh * ratioH);
      } else {
        cropW = Math.round(vw * 0.85);
        cropH = Math.round(vh * 0.46);
      }

      const cropX = Math.max(0, Math.round((vw - cropW) / 2));
      const cropY = Math.max(0, Math.round((vh - cropH) / 2));

      const scale = Math.min(1, MAX_CAPTURE_WIDTH / cropW);
      const outW = Math.max(1, Math.round(cropW * scale));
      const outH = Math.max(1, Math.round(cropH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const imageBase64 = dataUrl.split(',')[1] || '';

      await submitOcrImage(
        imageBase64,
        'No se pudo leer ningún código claro. Acercá un poco más la cámara e intentá de nuevo.'
      );
    } catch {
      setOcrFeedback('Error de conexión al leer la imagen. Intentá nuevamente.');
    } finally {
      setOcrMode(null);
    }
  };

  const handleOpenGalleryPicker = () => {
    if (ocrLoading) return;
    pickingFileRef.current = true;
    fileInputRef.current?.click();
  };

  const handleGalleryFileChange = async (e) => {
    const input = e.target;
    const file = input.files?.[0];
    pickingFileRef.current = false;

    if (!file) return;

    if (file.type && !file.type.startsWith('image/')) {
      setOcrFeedback('Seleccioná un archivo de imagen válido (JPG, PNG o WebP).');
      input.value = '';
      return;
    }

    setOcrMode('gallery');
    setOcrFeedback('');

    try {
      const imageBase64 = await compressImageFileToJpegBase64(file);
      await submitOcrImage(
        imageBase64,
        'No se detectó un código de seguimiento válido en esa foto. Probá con otra imagen más nítida.'
      );
    } catch {
      setOcrFeedback('No se pudo procesar la foto seleccionada. Intentá con otra imagen.');
    } finally {
      input.value = '';
      setOcrMode(null);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="scanner-modal-title"
    >
      <div
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-amber-400" />
            <h2 id="scanner-modal-title" className="text-base font-semibold text-zinc-100">
              Escanear etiqueta postal
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Cerrar escáner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 text-xs text-zinc-400">
          Apuntá al código de barras/QR, o encuadrá un código escrito y tocá &apos;Leer texto&apos;.
        </p>

        {/* Contenedor del visor */}
        <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
          <div id={SCANNER_ELEMENT_ID} className="min-h-[260px] w-full" />

          {status === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/90 text-xs text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              <span>Iniciando cámara...</span>
            </div>
          )}

          {status === 'ready' && (
            <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
              <span className="rounded-full border border-zinc-700/80 bg-zinc-950/80 px-3 py-1 text-[11px] text-zinc-300">
                Encuadrá el código dentro del recuadro
              </span>
            </div>
          )}

          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-zinc-950 p-6 text-center">
              <AlertCircle className="h-8 w-8 text-amber-400" />
              <p className="text-sm text-zinc-300">{errorMessage}</p>
            </div>
          )}
        </div>

        {ocrFeedback && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <p>{ocrFeedback}</p>
          </div>
        )}

        <div className="mt-4 flex flex-col gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleGalleryFileChange}
            className="hidden"
            aria-label="Subir foto de galería"
          />

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={handleReadTextOcr}
              disabled={status !== 'ready' || ocrLoading}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {ocrMode === 'camera' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Leyendo código...</span>
                </>
              ) : (
                <>
                  <ScanText className="h-4 w-4" />
                  <span>Leer texto / escrito a mano</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleOpenGalleryPicker}
              disabled={ocrLoading}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-sm font-medium text-zinc-100 transition-colors hover:border-amber-400/50 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {ocrMode === 'gallery' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                  <span>Procesando foto...</span>
                </>
              ) : (
                <>
                  <ImageUp className="h-4 w-4 text-amber-400" />
                  <span>Subir foto de galería</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-4 py-2 text-xs font-medium text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
