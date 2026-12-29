import { useEffect, useRef, useState } from 'react';
import { Search, ScanBarcode, Camera, Loader2, X, Sparkles, AlertCircle } from 'lucide-react';
import { previewTrackingCode } from '../utils/trackingPreview';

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
    if (!trimmed || loading) return;
    onSearch(trimmed);
  };

  return (
    <div className="w-full">
      <form onSubmit={handleSubmit} className="relative">
        <div className="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 p-2 transition-colors focus-within:border-amber-400/70 sm:gap-2">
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
            onChange={(e) => onChange(e.target.value)}
            placeholder={isDesktop ? DESKTOP_PLACEHOLDER : MOBILE_PLACEHOLDER}
            className="w-full min-w-0 bg-transparent px-1.5 py-2.5 font-mono text-sm tracking-wide text-zinc-100 placeholder:font-sans placeholder:tracking-normal placeholder:text-white/35 focus:outline-none sm:px-0 sm:text-lg"
            aria-label="Código de seguimiento de envío"
          />

          {value && !loading && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                onClearInput?.();
                inputRef.current?.focus();
              }}
              className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
              title="Limpiar campo"
              aria-label="Limpiar campo"
            >
              <X className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenScanner}
            disabled={loading}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-zinc-300 transition-colors hover:border-amber-400/50 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
            title="Escanear código de barras con la cámara"
            aria-label="Escanear código de barras con la cámara"
          >
            <Camera className="h-4 w-4" />
          </button>

          <button
            type="submit"
            disabled={loading || !value.trim()}
            className={`inline-flex shrink-0 items-center gap-2 rounded-lg bg-amber-400 px-3.5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:cursor-not-allowed sm:px-4 ${
              loading ? 'disabled:opacity-75' : 'disabled:opacity-95'
            }`}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span className="hidden sm:inline">Buscando</span>
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                <span>Buscar</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Detección en vivo */}
      <div className="mt-3 min-h-[28px]">
        {preview ? (
          <div
            className={`inline-flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
              preview.valid
                ? 'border-zinc-800 bg-zinc-900/90 text-zinc-300'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-400'
            }`}
          >
            {preview.valid ? (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            )}
            <span className="font-medium text-zinc-200">{preview.typeLabel}</span>
            {preview.valid && (
              <>
                <span className="text-zinc-600">·</span>
                <span className="text-zinc-400">Normalizado:</span>
                <code className="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-amber-300">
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
              className="font-mono text-amber-400/90 underline decoration-amber-400/40 underline-offset-2 hover:text-amber-300"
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
