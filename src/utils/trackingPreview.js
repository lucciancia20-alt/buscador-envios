import {
  ECOMMERCE_LABEL,
  getInternationalPieceType,
  getNationalPieceType,
} from './prefixMap.js';

const JUNK_LABELED_REGEX =
  /\b(?:F\.?\s*PAGADO|VENDEDOR|CLIENTE|SUC(?:URSAL)?)\b\s*[:#-]?\s*[A-Z0-9-]{2,20}/gi;
const JUNK_CP_REGEX = /\bCP\b\s*[:#-]?\s*(?:[A-Z]\d{4}[A-Z]{3}|\d{4})(?![A-Z0-9])/gi;
const JUNK_BRANCH_REGEX = /\b(?:PBA-[A-Z0-9]{2,8}|T\s*&\s*T\s+CP(?:\s+SUC(?:\s+BGS)?)?)\b/gi;

export function normalizeTrackingInput(rawInput) {
  if (typeof rawInput !== 'string') return '';

  let text = rawInput.trim().toUpperCase();
  if (!text) return '';

  // Quitar rótulo impreso "T&T" / "T&T:" al inicio
  text = text.replace(/^T\s*&\s*T[\s:.-]*/i, '');

  // Compactar espacios, guiones, puntos y dos puntos antes de evaluar prefijo TN
  let cleaned = text.replace(/[\s:.-]+/g, '');
  if (!cleaned) return '';

  // Quitar rótulo impreso "TN" cuando precede a un código Paq.Ar / E-commerce (12..25 alfanuméricos)
  // Sin afectar códigos S10 que empiezan con TN (ej. TN123456789AR o TN45678)
  const tnLabeled = cleaned.match(/^TN([A-Z0-9]{12,25})$/);
  if (tnLabeled && /\d{4,}/.test(tnLabeled[1]) && !/^\d{1,9}AR$/.test(tnLabeled[1])) {
    cleaned = tnLabeled[1];
  }

  // Si un OCR o escáner perdió el "&" de "T&T" dejando "TT" pegado a un S10 completo
  const ttS10 = cleaned.match(/^TT([A-Z]{2}\d{5,9}(?:[A-Z]{2})?)$/);
  if (ttS10) {
    cleaned = ttS10[1];
  }

  return cleaned;
}

export function extractTrackingCode(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1) Si viene una URL (ej. desde un QR), inspeccionar primero sus parámetros
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      for (const key of ['code', 'tracking', 'id', 'pieza', 'tn', 'envio']) {
        const paramVal = url.searchParams.get(key);
        if (paramVal) {
          const fromParam = extractTrackingCode(paramVal);
          if (fromParam) return fromParam;
        }
      }
    } catch {
      // Continúa con extracción sobre el texto completo
    }
  }

  // 2) Intento directo solo si es una sola línea sin rótulos basura (ej. código limpio o "TN ..." / "T&T ...")
  const isSingleLine = !/[\r\n]/.test(trimmed);
  const hasJunkFields =
    JUNK_LABELED_REGEX.test(trimmed) ||
    JUNK_CP_REGEX.test(trimmed) ||
    JUNK_BRANCH_REGEX.test(trimmed);
  JUNK_LABELED_REGEX.lastIndex = 0;
  JUNK_CP_REGEX.lastIndex = 0;
  JUNK_BRANCH_REGEX.lastIndex = 0;

  if (isSingleLine && !hasJunkFields) {
    const direct = normalizeTrackingInput(trimmed);
    if (direct === 'TEST123456789AR') return direct;
    if (/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(direct)) return direct;
    if (/^[A-Z]{2}\d{1,9}AR$/.test(direct)) {
      const [, prefix, digits] = direct.match(/^([A-Z]{2})(\d{1,9})AR$/);
      return `${prefix}${digits.padStart(9, '0')}AR`;
    }
    if (/^[A-Z]{2}\d{5,9}$/.test(direct)) {
      const [, prefix, digits] = direct.match(/^([A-Z]{2})(\d{5,9})$/);
      return `${prefix}${digits.padStart(9, '0')}AR`;
    }
    if (/^[A-Z0-9]{12,25}$/.test(direct) && /\d{4,}/.test(direct)) {
      return direct;
    }
  }

  // 3) Extracción en texto multilínea / QR / etiqueta completa (descartando basura)
  const sanitized = trimmed
    .toUpperCase()
    .replace(JUNK_LABELED_REGEX, ' ')
    .replace(JUNK_CP_REGEX, ' ')
    .replace(JUNK_BRANCH_REGEX, ' ');

  // Prioridad 1: S10 completo (ej. T&T HC606372094AR -> HC606372094AR)
  const s10Full = sanitized.match(/(?:T\s*&\s*T[\s:.-]*)?\b([A-Z]{2}[\s-]?\d{9}[\s-]?[A-Z]{2})\b/);
  if (s10Full) {
    return s10Full[1].replace(/[\s-]+/g, '');
  }

  // Prioridad 2: Rótulo TN + código Paq.Ar / E-commerce (con o sin guiones internos, 12..25 chars con ≥4 dígitos)
  const tnPaqar = sanitized.match(/\bTN[\s:.-]*([A-Z0-9][A-Z0-9-]{11,32})\b/);
  if (tnPaqar) {
    const compact = tnPaqar[1].replace(/-/g, '');
    if (/^[A-Z0-9]{12,25}$/.test(compact) && /\d{4,}/.test(compact) && !/^\d{1,9}AR$/.test(compact)) {
      return compact;
    }
  }

  // Prioridad 3: Paq.Ar / E-commerce suelto (12..25 alfanuméricos con ≥4 dígitos)
  const paqarMatches = sanitized.matchAll(/\b([A-Z0-9]{12,25})\b/g);
  for (const m of paqarMatches) {
    const candidate = normalizeTrackingInput(m[1]);
    if (/^[A-Z0-9]{12,25}$/.test(candidate) && /\d{4,}/.test(candidate)) {
      return candidate;
    }
  }

  // Prioridad 4: S10 nacional corto o sin AR
  const s10Short = sanitized.match(/\b([A-Z]{2}[\s-]?\d{5,9}(?:[\s-]?AR)?)\b/);
  if (s10Short) {
    const normalized = normalizeTrackingInput(s10Short[1]);
    const match = normalized.match(/^([A-Z]{2})(\d{5,9})(AR)?$/);
    if (match) {
      return `${match[1]}${match[2].padStart(9, '0')}AR`;
    }
  }

  return null;
}

export function previewTrackingCode(rawInput) {
  const cleaned = normalizeTrackingInput(rawInput);
  if (!cleaned) return null;

  if (cleaned === 'TEST123456789AR') {
    return {
      valid: true,
      normalizedCode: 'TEST123456789AR',
      typeLabel: 'Modo de prueba · Simulación',
      circuits: ['demo'],
    };
  }

  const nationalWithAr = cleaned.match(/^([A-Z]{2})(\d{1,9})AR$/);
  if (nationalWithAr) {
    const [, prefix, digits] = nationalWithAr;
    const normalizedCode = `${prefix}${digits.padStart(9, '0')}AR`;
    return {
      valid: true,
      normalizedCode,
      typeLabel: getNationalPieceType(prefix),
      circuits: ['ondnc', 'ondnp', 'ondi'],
    };
  }

  const nationalInferred = cleaned.match(/^([A-Z]{2})(\d{5,9})$/);
  if (nationalInferred) {
    const [, prefix, digits] = nationalInferred;
    const normalizedCode = `${prefix}${digits.padStart(9, '0')}AR`;
    return {
      valid: true,
      normalizedCode,
      typeLabel: `${getNationalPieceType(prefix)} · AR inferido`,
      circuits: ['ondnc', 'ondnp', 'ondi'],
    };
  }

  const intl = cleaned.match(/^([A-Z]{2})(\d{9})([A-Z]{2})$/);
  if (intl && intl[3] !== 'AR') {
    const [, prefix, , country] = intl;
    return {
      valid: true,
      normalizedCode: cleaned,
      typeLabel: getInternationalPieceType(prefix, country),
      circuits: ['oidn'],
    };
  }

  if (/^[A-Z0-9]{12,25}$/.test(cleaned)) {
    return {
      valid: true,
      normalizedCode: cleaned,
      typeLabel: ECOMMERCE_LABEL,
      circuits: ['ecommerce', 'ml'],
    };
  }

  if (/^[A-Z0-9]{6,}$/.test(cleaned)) {
    return {
      valid: true,
      normalizedCode: cleaned,
      typeLabel: 'Búsqueda general · Cascada automática',
      circuits: ['ecommerce', 'ml', 'oidn', 'ondnc'],
    };
  }

  return {
    valid: false,
    normalizedCode: cleaned,
    typeLabel: 'Ingresá al menos 6 caracteres alfanuméricos',
    circuits: [],
  };
}
