import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, X, AlertCircle, Loader2, ScanText, Search } from 'lucide-react';
import { extractTrackingCode } from '../utils/trackingPreview';
import { recognizeTrackingCodeFromBase64 } from '../utils/ocrClient';

const SCANNER_ELEMENT_ID = 'barcode-camera-reader';
const MAX_CAPTURE_WIDTH = 900;
const QRBOX_WIDTH_RATIO = 0.92;
const QRBOX_HEIGHT_RATIO = 0.38;
const QRBOX_MAX_WIDTH = 420;
const QRBOX_MAX_HEIGHT = 140;
const QRBOX_MIN_WIDTH = 180;
const QRBOX_MIN_HEIGHT = 90;

export default function BarcodeScannerModal({ open, onClose, onDetected }) {
  const [status, setStatus] = useState('starting'); // starting | ready | error
  const [errorMessage, setErrorMessage] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrFeedback, setOcrFeedback] = useState('');
  const [detectedCode, setDetectedCode] = useState(null); // { code: string, type: 'QR' | 'Código de barras' } | null
  const [invalidNotice, setInvalidNotice] = useState('');
  const scannerRef = useRef(null);
  const handledRef = useRef(false);
  const lastDetectedRef = useRef('');
  const invalidTimerRef = useRef(null);
  const audioCtxRef = useRef(null);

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

  const clearInvalidTimer = useCallback(() => {
    if (invalidTimerRef.current) {
      clearTimeout(invalidTimerRef.current);
      invalidTimerRef.current = null;
    }
  }, []);

  const ensureAudioContext = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const playDetectionBeep = useCallback(async () => {
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1200, now);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.085);
    } catch {
      // Ignora restricciones de autoplay o falta de soporte Web Audio
    }
  }, [ensureAudioContext]);

  const closeAudioContext = useCallback(() => {
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let localInstance = null;
    handledRef.current = false;
    lastDetectedRef.current = '';
    clearInvalidTimer();
    ensureAudioContext();
    setStatus('starting');
    setErrorMessage('');
    setOcrLoading(false);
    setOcrFeedback('');
    setDetectedCode(null);
    setInvalidNotice('');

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
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          verbose: false,
        });
        localInstance = html5QrCode;
        scannerRef.current = html5QrCode;

        await html5QrCode.start(
          { facingMode: 'environment' },
          {
            fps: 12,
            videoConstraints: {
              facingMode: 'environment',
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const width = Math.min(Math.floor(viewfinderWidth * QRBOX_WIDTH_RATIO), QRBOX_MAX_WIDTH);
              const height = Math.min(
                Math.floor(viewfinderHeight * QRBOX_HEIGHT_RATIO),
                QRBOX_MAX_HEIGHT
              );
              return {
                width: Math.max(width, QRBOX_MIN_WIDTH),
                height: Math.max(height, QRBOX_MIN_HEIGHT),
              };
            },
            aspectRatio: 1.333,
          },
          (decodedText, decodedResult) => {
            if (handledRef.current || cancelled) return;
            const extracted = extractTrackingCode(decodedText || '');
            if (!extracted) {
              setInvalidNotice('Código leído no es un envío válido');
              clearInvalidTimer();
              invalidTimerRef.current = setTimeout(() => {
                setInvalidNotice('');
                invalidTimerRef.current = null;
              }, 2000);
              return;
            }

            clearInvalidTimer();
            setInvalidNotice('');

            if (lastDetectedRef.current === extracted) return;
            lastDetectedRef.current = extracted;

            const formatName = String(decodedResult?.result?.format?.formatName || '').toUpperCase();
            const formatId = decodedResult?.result?.format?.format;
            const isQr =
              formatName.includes('QR') || formatId === Html5QrcodeSupportedFormats.QR_CODE;

            try {
              navigator.vibrate?.(120);
            } catch {
              // noop
            }
            playDetectionBeep();

            setDetectedCode({
              code: extracted,
              type: isQr ? 'QR' : 'Código de barras',
            });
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
        cancelled = true;
        stopInstanceSafely(localInstance || scannerRef.current);
        onClose();
      }
    };

    const handlePageHide = () => {
      cancelled = true;
      stopInstanceSafely(localInstance || scannerRef.current);
      onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', handlePageHidden);
    window.addEventListener('pagehide', handlePageHide);

    startCamera();

    return () => {
      cancelled = true;
      clearInvalidTimer();
      closeAudioContext();
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('visibilitychange', handlePageHidden);
      window.removeEventListener('pagehide', handlePageHide);
      stopInstanceSafely(localInstance || scannerRef.current);
    };
  }, [open, onClose, stopInstanceSafely, clearInvalidTimer, ensureAudioContext, playDetectionBeep, closeAudioContext]);

  const handleConfirmDetected = async () => {
    if (!detectedCode?.code || handledRef.current) return;
    handledRef.current = true;
    clearInvalidTimer();
    const codeToSearch = detectedCode.code;
    await stopScannerSafely();
    onDetected(codeToSearch);
    onClose();
  };

  const handleReadTextOcr = async () => {
    if (ocrLoading || status !== 'ready') return;

    const container = document.getElementById(SCANNER_ELEMENT_ID);
    const video = container?.querySelector('video');

    if (!video || !video.videoWidth || !video.videoHeight) {
      setOcrFeedback('La cámara todavía no está lista. Esperá un instante e intentá de nuevo.');
      return;
    }

    setOcrLoading(true);
    setOcrFeedback('');

    try {
      // Recorte preciso a la región central correspondiente al recuadro blanco guía + 10% de margen
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const videoRect = video.getBoundingClientRect();

      let cropW;
      let cropH;

      if (videoRect.width > 0 && videoRect.height > 0) {
        const boxCssW = Math.max(
          Math.min(Math.floor(videoRect.width * QRBOX_WIDTH_RATIO), QRBOX_MAX_WIDTH),
          QRBOX_MIN_WIDTH
        );
        const boxCssH = Math.max(
          Math.min(Math.floor(videoRect.height * QRBOX_HEIGHT_RATIO), QRBOX_MAX_HEIGHT),
          QRBOX_MIN_HEIGHT
        );
        const marginFactor = 1.1; // ~10% margen de seguridad
        const ratioW = Math.min(1, (boxCssW * marginFactor) / videoRect.width);
        const ratioH = Math.min(1, (boxCssH * marginFactor) / videoRect.height);
        cropW = Math.round(vw * ratioW);
        cropH = Math.round(vh * ratioH);
      } else {
        cropW = Math.round(vw * 0.85);
        cropH = Math.round(vh * 0.42);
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

      const result = await recognizeTrackingCodeFromBase64(
        imageBase64,
        'No se pudo leer ningún código claro. Acercá un poco más la cámara e intentá de nuevo.'
      );

      if (result.ok && result.code) {
        if (handledRef.current) return;
        handledRef.current = true;
        await stopScannerSafely();
        onDetected(result.code);
        onClose();
        return;
      }

      setOcrFeedback(result.error);
    } catch {
      setOcrFeedback('Error de conexión al leer la imagen. Intentá nuevamente.');
    } finally {
      setOcrLoading(false);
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
        onPointerDown={ensureAudioContext}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-cyan-400" />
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
        <div className="relative h-[42dvh] min-h-[240px] max-h-[340px] overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
          <div
            id={SCANNER_ELEMENT_ID}
            className="h-full w-full [&_video]:h-full [&_video]:w-full [&_video]:object-cover"
          />

          {status === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/90 text-xs text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin text-cyan-400" />
              <span>Iniciando cámara...</span>
            </div>
          )}

          {status === 'ready' && detectedCode && (
            <div className="absolute inset-x-3 bottom-3 z-20 flex justify-center">
              <button
                type="button"
                onClick={handleConfirmDetected}
                className="flex w-full items-center justify-between gap-2.5 rounded-xl bg-cyan-500 px-3.5 py-2.5 text-left text-zinc-950 shadow-none transition-colors hover:bg-cyan-400 active:bg-cyan-600"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Search className="h-4 w-4 shrink-0" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-xs font-bold">
                      {detectedCode.type}: {detectedCode.code}
                    </div>
                    <div className="text-[11px] font-medium text-zinc-900">
                      Tocar para buscar
                    </div>
                  </div>
                </div>
              </button>
            </div>
          )}

          {status === 'ready' && !detectedCode && invalidNotice && (
            <div className="pointer-events-none absolute inset-x-3 bottom-2 z-10 flex justify-center">
              <span className="rounded-full border border-amber-400/50 bg-zinc-950/90 px-3 py-1 text-[11px] font-medium text-amber-200">
                {invalidNotice}
              </span>
            </div>
          )}

          {status === 'ready' && !detectedCode && !invalidNotice && (
            <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
              <span className="rounded-full border border-zinc-700/80 bg-zinc-950/80 px-3 py-1 text-[11px] text-zinc-300">
                Encuadrá el código dentro del recuadro
              </span>
            </div>
          )}

          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-zinc-950 p-6 text-center">
              <AlertCircle className="h-8 w-8 text-cyan-400" />
              <p className="text-sm text-zinc-300">{errorMessage}</p>
            </div>
          )}
        </div>

        {ocrFeedback && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
            <p>{ocrFeedback}</p>
          </div>
        )}

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={handleReadTextOcr}
            disabled={status !== 'ready' || ocrLoading}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-none transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {ocrLoading ? (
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
            onClick={onClose}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
