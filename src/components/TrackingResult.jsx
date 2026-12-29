import { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  PackageSearch,
  MapPin,
  Clock,
  Layers,
  Tag,
  AlertTriangle,
  Loader2,
  MessageCircle,
  Info,
} from 'lucide-react';
import { PROGRESS_STEPS, translateTrackingStatus } from '../utils/statusTranslator';
import { classifyTrackingPiece } from '../utils/prefixMap';

const TONE_STYLES = {
  emerald: {
    badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    stepActive: 'border-emerald-400 bg-emerald-400 text-zinc-950',
    stepDone: 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300',
    lineDone: 'bg-emerald-500/60',
    card: 'border-emerald-500/25 bg-emerald-500/5 text-emerald-100',
    icon: 'text-emerald-400',
  },
  amber: {
    badge: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
    stepActive: 'border-amber-400 bg-amber-400 text-zinc-950',
    stepDone: 'border-amber-400/60 bg-amber-400/20 text-amber-300',
    lineDone: 'bg-amber-400/60',
    card: 'border-amber-500/25 bg-amber-500/5 text-amber-100',
    icon: 'text-amber-400',
  },
  sky: {
    badge: 'border-sky-400/40 bg-sky-400/10 text-sky-300',
    stepActive: 'border-sky-400 bg-sky-400 text-zinc-950',
    stepDone: 'border-sky-400/60 bg-sky-400/20 text-sky-300',
    lineDone: 'bg-sky-400/60',
    card: 'border-sky-500/25 bg-sky-500/5 text-sky-100',
    icon: 'text-sky-400',
  },
  rose: {
    badge: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
    stepActive: 'border-rose-400 bg-rose-500 text-zinc-950',
    stepDone: 'border-rose-500/60 bg-rose-500/20 text-rose-300',
    lineDone: 'bg-rose-500/60',
    card: 'border-rose-500/30 bg-rose-500/10 text-rose-100',
    icon: 'text-rose-400',
  },
  neutral: {
    badge: 'border-zinc-700 bg-zinc-800/80 text-zinc-200',
    stepActive: 'border-amber-400 bg-amber-400 text-zinc-950',
    stepDone: 'border-zinc-600 bg-zinc-800 text-zinc-200',
    lineDone: 'bg-zinc-600',
    card: 'border-zinc-800 bg-zinc-950 text-zinc-200',
    icon: 'text-zinc-400',
  },
};

export function buildWhatsAppShareUrl(data, summary, origin) {
  const code = data?.normalizedCode || data?.rawCode || '';
  const latest = Array.isArray(data?.movements) && data.movements.length > 0 ? data.movements[0] : null;
  const pieceDiffers =
    data?.associatedPiece && data.associatedPiece.replace(/-/g, '') !== code;

  const lines = [
    `\u{1F4E6} *Seguimiento de env\u00edo*: ${code}`,
    pieceDiffers ? `\u{1F516} Pieza asociada: ${data.associatedPiece}` : null,
    `\u{1F69A} *Estado*: ${summary.shortLabel}${latest?.historia ? ` - ${latest.historia}` : ''}`,
    latest?.planta || latest?.fecha
      ? `\u{1F4CD} ${[latest?.planta, latest?.fecha].filter(Boolean).join(' · ')}`
      : null,
    `\u2139\uFE0F ${summary.plainExplanation}`,
    `\u{1F517} Ver seguimiento actualizado: ${origin}/?code=${encodeURIComponent(code)}`,
  ].filter(Boolean);

  const mensaje = lines.join('\n');
  return `https://api.whatsapp.com/send?text=${encodeURIComponent(mensaje)}`;
}

export function isInternationalShipment(data) {
  const code = String(data?.normalizedCode || '').trim().toUpperCase();
  if (!code) return false;
  if (data?.category === 'internacional') return true;
  if (/^SP\d{9}[A-Z]{2}$/.test(code)) return true;
  const s10 = code.match(/^([A-Z]{2})\d{9}([A-Z]{2})$/);
  return Boolean(s10 && s10[2] !== 'AR');
}

export function build17TrackUrl(code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return null;
  return `https://t.17track.net/es#nums=${encodeURIComponent(normalized)}`;
}

export default function TrackingResult({ data, onRefresh, loading, retrying }) {
  const [copiedKey, setCopiedKey] = useState(null);

  if (!data) return null;

  const codeToCopy = data.normalizedCode || data.rawCode || '';
  const status = data.status || data.code;
  const isInternational = isInternationalShipment(data);
  const track17Url = isInternational ? build17TrackUrl(data.normalizedCode) : null;

  const handleCopy = async (text, key = 'main') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback silencioso
    }
  };

  // Sincronización en curso (17TRACK recién registrado)
  if (status === 'PENDING_SYNC') {
    return (
      <section className="rounded-xl border border-amber-500/30 bg-zinc-900 p-6">
        <div className="flex items-start gap-4">
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
          <div className="flex-1 space-y-2">
            <h2 className="text-base font-semibold text-zinc-100">
              Sincronizando historial del envío...
            </h2>
            <p className="text-sm text-zinc-400">
              {retrying
                ? 'Reintentando automáticamente en unos segundos...'
                : data.message || 'El proveedor está obteniendo los últimos movimientos.'}
            </p>
            {codeToCopy && (
              <code className="inline-block rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-xs text-amber-300">
                {codeToCopy}
              </code>
            )}
          </div>
        </div>
      </section>
    );
  }

  // Capa 3: FALLBACK_ROUTER o CAPTCHA_REQUIRED
  if (status === 'FALLBACK_ROUTER' || status === 'CAPTCHA_REQUIRED') {
    const showS10Parts = Boolean(data.isS10 && data.prefix && data.digits);

    return (
      <section className="rounded-xl border border-amber-500/40 bg-zinc-900 p-6">
        <div className="flex items-start gap-4">
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="flex-1 space-y-3.5">
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                Consulta directa en el formulario oficial
              </h2>
              <p className="mt-1 text-sm text-zinc-400">
                {data.message ||
                  'El servidor oficial solicitó verificación de seguridad. Te dejamos los datos ya normalizados para consultar en un clic.'}
              </p>
            </div>

            {codeToCopy && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs">
                  <span className="text-zinc-500">Código:</span>
                  <code className="font-mono text-sm text-amber-300">{codeToCopy}</code>
                </div>

                {showS10Parts && (
                  <>
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs">
                      <span className="text-zinc-500">Prefijo:</span>
                      <code className="font-mono text-zinc-200">{data.prefix}</code>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(data.digits, 'digits')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:border-zinc-700"
                      title="Copiar solo los 9 dígitos"
                    >
                      <span className="text-zinc-500">Dígitos:</span>
                      <code className="font-mono text-zinc-200">{data.digits}</code>
                      {copiedKey === 'digits' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-zinc-500" />
                      )}
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <a
                href={data.officialUrl || 'https://www.correoargentino.com.ar/seguimiento-de-envios'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
              >
                <span>Abrir formulario oficial</span>
                <ExternalLink className="h-4 w-4" />
              </a>

              <button
                type="button"
                onClick={() => handleCopy(codeToCopy, 'main')}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-700"
              >
                {copiedKey === 'main' ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-400" />
                    <span>Código copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    <span>Copiar código normalizado</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Caso sin resultados o error controlado
  if (!data.ok) {
    const isInvalid = status === 'INVALID_CODE';
    return (
      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-6">
        <div className="flex items-start gap-4">
          <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-zinc-400">
            {isInvalid ? (
              <AlertTriangle className="h-5 w-5 text-amber-400" />
            ) : (
              <PackageSearch className="h-5 w-5 text-zinc-400" />
            )}
          </div>
          <div className="flex-1 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-zinc-100">
                {isInvalid ? 'Código no válido' : 'Sin movimientos encontrados'}
              </h2>
              {codeToCopy && (
                <code className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-xs text-amber-300">
                  {codeToCopy}
                </code>
              )}
            </div>
            <p className="text-sm text-zinc-400">{data.message}</p>

            {Array.isArray(data.attemptedCircuits) && data.attemptedCircuits.length > 0 && (
              <p className="text-xs text-zinc-500">
                Circuitos consultados:{' '}
                <span className="font-mono text-zinc-400">
                  {data.attemptedCircuits.join(' → ')}
                </span>
              </p>
            )}

            {!isInvalid && track17Url && (
              <p className="text-xs text-zinc-400">
                Si todavía está en viaje desde el exterior, podés seguirlo en 17TRACK.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!isInvalid && track17Url && (
                <a
                  href={track17Url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:border-sky-400/50 hover:bg-sky-500/15 hover:text-sky-100"
                >
                  <span>Ver seguimiento internacional en 17TRACK</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              {data.officialUrl && (
                <a
                  href={data.officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
                >
                  <span>Verificar en Correo Argentino</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              {codeToCopy && (
                <button
                  type="button"
                  onClick={() => handleCopy(codeToCopy, 'main')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
                >
                  {copiedKey === 'main' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedKey === 'main' ? 'Copiado' : 'Copiar código'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Resultado exitoso con movimientos
  const summary = translateTrackingStatus(data);
  const resolvedPieceType = classifyTrackingPiece(data.normalizedCode) || data.pieceType;
  const toneStyle = TONE_STYLES[summary.tone] || TONE_STYLES.neutral;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const whatsappUrl = buildWhatsAppShareUrl(data, summary, origin);

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-all font-mono text-xl font-bold tracking-wider text-zinc-100 sm:text-2xl">
                {data.normalizedCode}
              </h2>

              <button
                type="button"
                onClick={() => handleCopy(codeToCopy, 'main')}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
                title="Copiar código normalizado"
              >
                {copiedKey === 'main' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedKey === 'main' ? 'Copiado' : 'Copiar'}</span>
              </button>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-300 transition-colors hover:border-emerald-400/50 hover:bg-emerald-500/15"
                title="Compartir seguimiento por WhatsApp"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>WhatsApp</span>
              </a>

              {track17Url && (
                <a
                  href={track17Url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
                  title="Ver tramo de origen en 17TRACK"
                >
                  <span>17TRACK</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}

              {data.associatedPiece &&
                data.associatedPiece.replace(/-/g, '') !== data.normalizedCode && (
                  <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                    Pieza: {data.associatedPiece}
                  </span>
                )}

              {data.cached && (
                <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400">
                  Caché (5 min)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-amber-400" />
                <span>{resolvedPieceType}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 text-zinc-500" />
                <span>{data.circuitLabel || data.circuit}</span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${toneStyle.badge}`}
            >
              {summary.isAlert ? (
                <AlertTriangle className="h-3.5 w-3.5" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>{summary.shortLabel}</span>
            </span>

            <button
              type="button"
              onClick={() => onRefresh(data.normalizedCode)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200 disabled:opacity-40"
              title="Actualizar consultando sin caché"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
          </div>
        </div>

        {/* Barra de progreso visual (4 etapas) */}
        <div className="mt-6 border-t border-zinc-800/80 pt-5">
          <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
            {PROGRESS_STEPS.map((item, idx) => {
              const isCurrent = item.step === summary.step;
              const isDone = item.step < summary.step;

              return (
                <div key={item.step} className="relative flex flex-col items-center text-center">
                  {/* Línea conectora derecha */}
                  {idx < PROGRESS_STEPS.length - 1 && (
                    <div
                      className={`absolute left-1/2 top-3.5 h-[2px] w-full ${
                        isDone ? toneStyle.lineDone : 'bg-zinc-800'
                      }`}
                      aria-hidden="true"
                    />
                  )}

                  <div
                    className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full border text-xs font-bold transition-colors ${
                      isCurrent
                        ? toneStyle.stepActive
                        : isDone
                          ? toneStyle.stepDone
                          : 'border-zinc-800 bg-zinc-950 text-zinc-600'
                    }`}
                  >
                    {isDone ? <Check className="h-3.5 w-3.5" /> : item.step}
                  </div>

                  <span
                    className={`mt-2 text-[11px] leading-tight sm:text-xs ${
                      isCurrent
                        ? 'font-semibold text-zinc-100'
                        : isDone
                          ? 'text-zinc-300'
                          : 'text-zinc-500'
                    }`}
                  >
                    {item.label}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Explicación en lenguaje simple */}
          <div
            className={`mt-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs leading-relaxed sm:text-sm ${toneStyle.card}`}
          >
            {summary.isAlert ? (
              <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${toneStyle.icon}`} />
            ) : (
              <Info className={`mt-0.5 h-4 w-4 shrink-0 ${toneStyle.icon}`} />
            )}
            <p>{summary.plainExplanation}</p>
          </div>
        </div>
      </div>

      {/* Línea de tiempo vertical */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Historial de movimientos ({data.movements.length})
          </h3>
          <span className="text-[11px] text-zinc-500">Más reciente primero</span>
        </div>

        <ol className="relative space-y-6 border-l border-zinc-800 pl-6">
          {data.movements.map((mov, idx) => {
            const isFirst = idx === 0;
            return (
              <li key={`${mov.fecha}-${idx}`} className="relative">
                <span
                  className={`absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full border ${
                    isFirst
                      ? 'border-amber-300 bg-amber-400 ring-4 ring-amber-400/15'
                      : 'border-zinc-700 bg-zinc-900'
                  }`}
                />

                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <p
                      className={`text-sm font-medium ${
                        isFirst ? 'text-zinc-100' : 'text-zinc-300'
                      }`}
                    >
                      {mov.historia || mov.estado}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                      {mov.planta && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-zinc-500" />
                          <span>{mov.planta}</span>
                        </span>
                      )}
                      {mov.estado && mov.estado !== mov.historia && (
                        <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-300">
                          {mov.estado}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs text-zinc-500">
                    <Clock className="h-3.5 w-3.5" />
                    <span>{mov.fecha || 'Sin fecha'}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
