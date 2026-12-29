import { useCallback, useEffect, useRef, useState } from 'react';
import { Package, QrCode } from 'lucide-react';
import SearchBar from './components/SearchBar';
import TrackingResult from './components/TrackingResult';
import RecentHistory from './components/RecentHistory';
import QrModal from './components/QrModal';
import BarcodeScannerModal from './components/BarcodeScannerModal';

const HISTORY_KEY = 'buscador_correo_history_v1';
const MAX_HISTORY = 8;

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function updateUrlCodeParam(code) {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (code) {
      url.searchParams.set('code', code);
    } else {
      url.searchParams.delete('code');
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // noop
  }
}

export default function App() {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState(loadHistory);
  const [selectTrigger, setSelectTrigger] = useState(0);
  const [qrOpen, setQrOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const retryTimerRef = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
      // Ignora cuotas de storage
    }
  }, [history]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  const saveToHistory = useCallback((code, statusLabel) => {
    if (!code) return;
    setHistory((prev) => {
      const filtered = prev.filter((item) => item.code !== code);
      return [{ code, status: statusLabel || null, ts: Date.now() }, ...filtered].slice(
        0,
        MAX_HISTORY
      );
    });
  }, []);

  const handleSearch = useCallback(
    async (rawCode, { fresh = false, isRetry = false } = {}) => {
      const target = (rawCode || '').trim();
      if (!target) return;

      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      setLoading(true);
      setRetrying(false);

      try {
        const url = `/api/tracking/${encodeURIComponent(target)}${fresh ? '?refresh=1' : ''}`;
        const res = await fetch(url);
        const data = await res.json();
        setResult(data);

        const status = data.status || data.code;

        if (data.ok && data.normalizedCode) {
          updateUrlCodeParam(data.normalizedCode);
        }

        // Reintento automático 1 vez a los 3 segundos si 17TRACK está sincronizando
        if (status === 'PENDING_SYNC' && !isRetry) {
          setRetrying(true);
          retryTimerRef.current = setTimeout(() => {
            handleSearch(target, { fresh: true, isRetry: true });
          }, 3000);
          return;
        }

        if (data.normalizedCode) {
          saveToHistory(
            data.normalizedCode,
            data.ok
              ? data.currentStatus
              : status === 'FALLBACK_ROUTER' || status === 'CAPTCHA_REQUIRED'
                ? 'Formulario oficial'
                : 'Sin datos'
          );
        }
      } catch {
        setResult({
          ok: false,
          status: 'NETWORK_ERROR',
          code: 'NETWORK_ERROR',
          rawCode: target,
          message:
            'No se pudo conectar con el servicio de seguimiento. Intentá nuevamente en unos segundos.',
          officialUrl: 'https://www.correoargentino.com.ar/seguimiento-de-envios',
        });
      } finally {
        setLoading(false);
        setSelectTrigger((n) => n + 1);
      }
    },
    [saveToHistory]
  );

  // Lectura automática de ?code=... al cargar la página
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const initialCode = params.get('code')?.trim();
    if (initialCode) {
      setQuery(initialCode);
      handleSearch(initialCode);
    }
  }, [handleSearch]);

  const handleQueryChange = (nextValue) => {
    setQuery(nextValue);
    if (!nextValue.trim()) {
      updateUrlCodeParam(null);
    }
  };

  const handleClearInput = () => {
    updateUrlCodeParam(null);
  };

  const handleSelectHistory = (code) => {
    setQuery(code);
    handleSearch(code);
  };

  const handleClearHistory = () => {
    setHistory([]);
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch {
      // noop
    }
  };

  const handleBarcodeDetected = useCallback(
    (code) => {
      setQuery(code);
      handleSearch(code);
    },
    [handleSearch]
  );

  const handleCloseQr = useCallback(() => {
    setQrOpen(false);
  }, []);

  const handleCloseScanner = useCallback(() => {
    setScannerOpen(false);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6 sm:py-14">
        {/* Header minimalista + botón QR */}
        <header className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/40 bg-zinc-900 px-3 py-1 text-xs font-medium text-cyan-400">
              <Package className="h-3.5 w-3.5" />
              <span>Detección automática de envíos</span>
            </div>

            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 shadow-none transition-colors hover:border-cyan-400/60 hover:text-cyan-300"
              title="Generar código QR para clientes"
            >
              <QrCode className="h-3.5 w-3.5 text-cyan-400" />
              <span>QR</span>
            </button>
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-zinc-100 sm:text-3xl">
            Buscador Unificado de Envíos
          </h1>
          <div className="space-y-0.5 text-sm leading-relaxed text-zinc-400 text-balance sm:text-base">
            <p>
              Pegá o escaneá cualquier código nacional, internacional, Paq.Ar,{' '}
              <span className="whitespace-nowrap">E&#8209;commerce</span> o Mercado Libre.
            </p>
            <p>Normaliza el formato y consulta los circuitos automáticamente.</p>
          </div>
        </header>

        {/* Buscador protagonista */}
        <SearchBar
          value={query}
          onChange={handleQueryChange}
          onSearch={(code) => handleSearch(code)}
          onClearInput={handleClearInput}
          onOpenScanner={() => setScannerOpen(true)}
          loading={loading}
          selectTrigger={selectTrigger}
        />

        {/* Resultado */}
        <TrackingResult
          data={result}
          loading={loading}
          retrying={retrying}
          onRefresh={(code) => handleSearch(code, { fresh: true })}
        />

        {/* Historial reciente */}
        <RecentHistory
          items={history}
          onSelect={handleSelectHistory}
          onClear={handleClearHistory}
        />
      </main>

      <footer className="border-t border-zinc-900 py-5">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 text-xs text-zinc-500 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Buscador Unificado de Envíos</span>
            <a
              href="https://lc-studio-portfolio.pages.dev/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-400 transition-colors hover:text-cyan-400"
            >
              Desarrollado por LC Studio ↗
            </a>
          </div>
          <p className="text-[11px] text-zinc-600">
            Herramienta independiente de consulta rápida. Los datos oficiales de seguimiento pertenecen a Correo Argentino.
          </p>
        </div>
      </footer>

      <QrModal open={qrOpen} onClose={handleCloseQr} />
      <BarcodeScannerModal
        open={scannerOpen}
        onClose={handleCloseScanner}
        onDetected={handleBarcodeDetected}
      />
    </div>
  );
}
