import { useEffect, useState } from 'react';
import { History, Trash2, X } from 'lucide-react';

export default function RecentHistory({ items, onSelect, onClear }) {
  const [confirmState, setConfirmState] = useState('idle'); // idle | countdown | ready
  const [secondsLeft, setSecondsLeft] = useState(3);

  useEffect(() => {
    if (confirmState !== 'countdown') return;
    if (secondsLeft <= 0) {
      setConfirmState('ready');
      return;
    }
    const timer = setTimeout(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [confirmState, secondsLeft]);

  if (!items || items.length === 0) return null;

  const startClearFlow = () => {
    setSecondsLeft(3);
    setConfirmState('countdown');
  };

  const cancelClearFlow = () => {
    setConfirmState('idle');
    setSecondsLeft(3);
  };

  const confirmClear = () => {
    onClear();
    setConfirmState('idle');
    setSecondsLeft(3);
  };

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          <History className="h-3.5 w-3.5 text-cyan-400" />
          <span>Historial reciente ({items.length})</span>
        </div>

        <div className="flex items-center gap-2">
          {confirmState === 'idle' && (
            <button
              type="button"
              onClick={startClearFlow}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpiar</span>
            </button>
          )}

          {confirmState === 'countdown' && (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300">
                Confirmar borrado en {secondsLeft}s...
              </span>
              <button
                type="button"
                onClick={cancelClearFlow}
                className="rounded-md border border-zinc-800 bg-zinc-950 p-1 text-zinc-400 hover:text-zinc-200"
                title="Cancelar"
                aria-label="Cancelar limpieza"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {confirmState === 'ready' && (
            <>
              <button
                type="button"
                onClick={confirmClear}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Confirmar borrado</span>
              </button>
              <button
                type="button"
                onClick={cancelClearFlow}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200"
              >
                Cancelar
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {items.map((entry) => (
          <button
            key={entry.code}
            type="button"
            onClick={() => onSelect(entry.code)}
            className="group inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-left shadow-none transition-colors hover:border-cyan-500/50 hover:bg-zinc-900"
          >
            <span className="font-mono text-xs font-medium text-zinc-200 group-hover:text-cyan-300">
              {entry.code}
            </span>
            {entry.status && (
              <span
                className="max-w-[150px] truncate text-[11px] text-white/85 sm:max-w-[240px]"
                title={entry.status}
              >
                · {entry.status}
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}
