import { useEffect, useRef, useState } from 'react';
import { Camera, X, AlertCircle, Loader2 } from 'lucide-react';

const SCANNER_ELEMENT_ID = 'barcode-camera-reader';

export default function BarcodeScannerModal({ open, onClose, onDetected }) {
  const [status, setStatus] = useState('starting'); // starting | ready | error
  const [errorMessage, setErrorMessage] = useState('');
  const scannerRef = useRef(null);
  const handledRef = useRef(false);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    handledRef.current = false;
    setStatus('starting');
    setErrorMessage('');

    const stopScannerSafely = async () => {
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (!instance) return;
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
    };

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
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.QR_CODE,
        ];

        const html5QrCode = new Html5Qrcode(SCANNER_ELEMENT_ID, {
          formatsToSupport,
          verbose: false,
        });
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
            const cleaned = (decodedText || '').trim();
            if (cleaned.length < 5) return;

            handledRef.current = true;
            await stopScannerSafely();
            onDetected(cleaned);
            onClose();
          },
          () => {
            // Frame sin código detectado: ignorar silenciosamente
          }
        );

        if (!cancelled) {
          setStatus('ready');
        } else {
          await stopScannerSafely();
        }
      } catch (err) {
        if (cancelled) return;
        const rawMsg = String(err?.name || err?.message || err || '').toLowerCase();

        if (rawMsg.includes('notallowed') || rawMsg.includes('permission')) {
          setErrorMessage(
            'Permiso de cámara denegado. Habilitá el acceso a la cámara en tu navegador para escanear la etiqueta.'
          );
        } else if (rawMsg.includes('notfound') || rawMsg.includes('no camera') || rawMsg.includes('overconstrained')) {
          setErrorMessage(
            'No se detectó una cámara disponible en este dispositivo.'
          );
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
    window.addEventListener('keydown', handleKeyDown);

    startCamera();

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
      stopScannerSafely();
    };
  }, [open, onClose, onDetected]);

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
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl"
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
          Apuntá la cámara trasera al código de barras o QR del comprobante de envío.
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
                Alineá el código de barras dentro del recuadro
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

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
