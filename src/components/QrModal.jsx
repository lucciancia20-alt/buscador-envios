import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode, Download, Copy, Check, X, Info } from 'lucide-react';

export default function QrModal({ open, onClose }) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';

  useEffect(() => {
    if (!open || !origin) return;
    let active = true;

    QRCode.toDataURL(origin, {
      width: 640,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: {
        dark: '#09090b',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      active = false;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, origin, onClose]);

  if (!open) return null;

  const handleCopyLink = async () => {
    if (!origin) return;
    try {
      await navigator.clipboard.writeText(origin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // noop
    }
  };

  const handleDownloadPrintablePng = async () => {
    if (!origin) return;

    try {
      const qrHighRes = await QRCode.toDataURL(origin, {
        width: 900,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      });

      const img = new Image();
      img.onload = () => {
        const width = 1200;
        const height = 1480;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');

        // Fondo blanco limpio para impresión
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);

        // Marco sutil
        ctx.strokeStyle = '#e4e4e7';
        ctx.lineWidth = 6;
        ctx.strokeRect(36, 36, width - 72, height - 72);

        // Título superior
        ctx.fillStyle = '#09090b';
        ctx.font = '700 68px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Seguí tu envío', width / 2, 165);

        // Subtítulo discreto
        ctx.fillStyle = '#52525b';
        ctx.font = '400 30px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillText('Escaneá el código QR con la cámara de tu celular', width / 2, 225);

        // QR centrado en alta resolución
        const qrSize = 900;
        const qrX = (width - qrSize) / 2;
        const qrY = 275;
        ctx.drawImage(img, qrX, qrY, qrSize, qrSize);

        // URL debajo
        ctx.fillStyle = '#18181b';
        ctx.font = '600 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const displayUrl = origin.replace(/^https?:\/\//, '');
        ctx.fillText(displayUrl, width / 2, 1280);

        // Línea inferior sutil
        ctx.fillStyle = '#71717a';
        ctx.font = '400 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillText('Buscador Unificado de Envíos', width / 2, 1345);

        const link = document.createElement('a');
        link.download = 'qr-segui-tu-envio.png';
        link.href = canvas.toDataURL('image/png', 1.0);
        link.click();
      };
      img.src = qrHighRes;
    } catch {
      // noop
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
    >
      <div
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-cyan-400" />
            <h2 id="qr-modal-title" className="text-base font-semibold text-zinc-100">
              Código QR del buscador
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Cerrar modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 text-xs text-zinc-400">
          Compartí o imprimí este QR para que tus clientes consulten sus envíos directamente desde el celular.
        </p>

        {/* Tarjeta blanca de alto contraste para escaneo confiable */}
        <div className="flex flex-col items-center rounded-xl bg-white p-5 text-center">
          <span className="mb-2 text-sm font-bold tracking-tight text-zinc-950">
            Seguí tu envío
          </span>
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`Código QR para ${origin}`}
              className="h-52 w-52 object-contain"
            />
          ) : (
            <div className="flex h-52 w-52 items-center justify-center text-xs text-zinc-500">
              Generando QR...
            </div>
          )}
          <span className="mt-2 break-all font-mono text-[11px] font-medium text-zinc-700">
            {origin}
          </span>
        </div>

        {isLocal && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-cyan-500/35 bg-cyan-500/10 p-3 text-xs text-cyan-200">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
            <span>
              Estás en entorno local; descargá el QR definitivo una vez que abras el link público en Cloudflare.
            </span>
          </div>
        )}

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={handleDownloadPrintablePng}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-none transition-colors hover:bg-cyan-400"
          >
            <Download className="h-4 w-4" />
            <span>Descargar PNG</span>
          </button>

          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-700"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-400" />
                <span>Link copiado</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                <span>Copiar link</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
