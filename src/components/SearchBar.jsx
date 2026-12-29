import { useEffect, useRef, useState } from 'react';
import {
  Search,
  ScanBarcode,
  Camera,
  ImagePlus,
  Loader2,
  X,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import { previewTrackingCode } from '../utils/trackingPreview';
import {
  compressImageFileToJpegBase64,
  recognizeTrackingCodeFromBase64,
} from '../utils/ocrClient';

const DESKTOP_PLACEHOLDER = 'Pegá o escaneá tu código (ej. HC606372094AR)';
const MOBILE_PLACEHOLDER = 'Pegá o escaneá tu código';

export default function SearchBar({
  value,
  onChange,
  onSearch,
  onClearInput,
  onOpenScanner,
  loading,
  selectTrigger,
}) {
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryError, setGalleryError] = useState('');
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 640px)').matches : true
  );
  const preview = previewTrackingCode(value);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 640px)');
    const handleChange = (e) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    const isCoarsePointer =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    if (selectTrigger > 0 && inputRef.current && !isCoarsePointer) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [selectTrigger]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || loading || galleryLoading) return;
    setGalleryError('');
    onSearch(trimmed);
  };

  const handleGalleryFileChange = async (e) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    if (file.type && !file.type.startsWith('image/')) {
      setGalleryError('Seleccioná un archivo de imagen válido (JPG, PNG o WebP).');
      input.value = '';
      return;
    }

    setGalleryLoading(true);
    setGalleryError('');

    try {
      const imageBase64 = await compressImageFileToJpegBase64(file);
      const res = await recognizeTrackingCodeFromBase64(
        imageBase64,
        'No se detectó un código de seguimiento válido en esa foto. Probá con otra imagen más nítida.'
      );

      if (res.ok && res.code) {
        onChange(res.code);
        onSearch(res.code);
      } else {
        setGalleryError(res.error);
      }
    } catch {
      setGalleryError('No se pudo procesar la foto seleccionada. Intentá con otra imagen.');
    } finally {
      input.value = '';
      setGalleryLoading(false);
    }
  };

  return (
    <div className="w-full">
      <form onSubmit={handleSubmit} className="relative">
        <div className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-2 transition-colors focus-within:border-cyan-500/60 sm:flex-row sm:items-center sm:gap-2">
          {/* Fila superior en mobile / lado izquierdo en desktop: Input + limpiar */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            <div className="hidden pl-2.5 text-zinc-500 sm:block">
              <ScanBarcode className="h-5 w-5" aria-hidden="true" />
            </div>

            <input
              ref={inputRef}
              type="text"
              autoFocus
              spellCheck={false}
              autoComplete="off"
              value={value}
              onChange={(e) => {
                if (galleryError) setGalleryError('');
                onChange(e.target.value);
              }}
              placeholder={isDesktop ? DESKTOP_PLACEHOLDER : MOBILE_PLACEHOLDER}
              className="w-full min-w-0 bg-transparent px-2 py-2.5 font-mono text-base tracking-wide text-zinc-100 placeholder:font-sans placeholder:tracking-normal placeholder:text-white/35 focus:outline-none sm:px-0 sm:text-lg"
              aria-label="Código de seguimiento de envío"
            />

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleGalleryFileChange}
              className="hidden"
              aria-label="Subir foto de galería"
            />

            {value && !loading && !galleryLoading && (
              <button
                type="button"
                onClick={() => {
                  setGalleryError('');
                  onChange('');
                  onClearInput?.();
                  inputRef.current?.focus();
                }}
                className="shrink-0 rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
                title="Limpiar campo"
                aria-label="Limpiar campo"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Fila inferior en mobile (Buscar + Cámara + Galería) / extremo derecho en desktop (Cámara + Galería + Buscar) */}
          <div className="flex items-center gap-2 sm:shrink-0">
            <button
              type="submit"
              disabled={loading || galleryLoading || !value.trim()}
              className={`order-1 inline-flex h-11 flex-1 shrink-0 items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-zinc-950 shadow-none transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed sm:order-3 sm:h-auto sm:flex-none sm:py-2.5 ${
                loading || galleryLoading ? 'disabled:opacity-75' : 'disabled:opacity-95'
              }`}
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Buscando</span>
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  <span>Buscar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenScanner}
              disabled={loading || galleryLoading}
              className="order-2 inline-flex h-11 w-12 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-300 shadow-none transition-colors hover:border-cyan-500/50 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-40 sm:order-1 sm:h-auto sm:w-auto sm:p-2.5"
              title="Escanear código de barras con la cámara"
              aria-label="Escanear código de barras con la cámara"
            >
              <Camera className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (!galleryLoading && !loading) {
                  setGalleryError('');
                  fileInputRef.current?.click();
                }
              }}
              disabled={loading || galleryLoading}
              className="order-3 inline-flex h-11 w-12 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-300 shadow-none transition-colors hover:border-cyan-500/50 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-40 sm:order-2 sm:h-auto sm:w-auto sm:p-2.5"
              title="Subir foto de galería"
              aria-label="Subir foto de galería"
            >
              {galleryLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
              ) : (
                <ImagePlus className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Detección en vivo / estado OCR de galería */}
      <div className="mt-3 min-h-[28px]">
        {galleryLoading ? (
          <div className="inline-flex items-center gap-2 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-200">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
            <span>Leyendo código de la foto...</span>
          </div>
        ) : galleryError ? (
          <div className="inline-flex items-start gap-2 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
            <span>{galleryError}</span>
          </div>
        ) : preview ? (
          <div
            className={`inline-flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
              preview.valid
                ? 'border-zinc-800 bg-zinc-900/90 text-zinc-300'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-400'
            }`}
          >
            {preview.valid ? (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            )}
            <span className="font-medium text-zinc-200">{preview.typeLabel}</span>
            {preview.valid && (
              <>
                <span className="text-zinc-600">·</span>
                <span className="text-zinc-400">Normalizado:</span>
                <code className="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-cyan-300">
                  {preview.normalizedCode}
                </code>
              </>
            )}
          </div>
        ) : (
          <p className="text-xs text-zinc-500">
            Compatible con cámara del celular y lector USB. Probá{' '}
            <button
              type="button"
              onClick={() => {
                onChange('TEST123456789AR');
                onSearch('TEST123456789AR');
              }}
              className="font-mono text-cyan-400/90 underline decoration-cyan-400/40 underline-offset-2 hover:text-cyan-300"
            >
              TEST123456789AR
            </button>{' '}
            para ver un ejemplo.
          </p>
        )}
      </div>
    </div>
  );
}
