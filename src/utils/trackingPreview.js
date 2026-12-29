import {
  ECOMMERCE_LABEL,
  getInternationalPieceType,
  getNationalPieceType,
} from './prefixMap';

export function previewTrackingCode(rawInput) {
  const cleaned = (rawInput || '').replace(/[\s-]+/g, '').toUpperCase();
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
