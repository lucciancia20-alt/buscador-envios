export const NATIONAL_PREFIX_MAP = {
  HC: 'Paquete Certificado (Paq.Ar / Mercado Libre)',
  HE: 'Paquete Expreso (Paq.Ar)',
  SD: 'Paquete Certificado',
  CP: 'Encomienda Clásica',
  EP: 'Encomienda Prioritaria',
  PC: 'Encomienda Nacional',
  CM: 'Encomienda Nacional',
  CU: 'Carta Certificada',
  CC: 'Carta Certificada',
  EC: 'Carta Expreso',
  EU: 'Carta Expreso',
  EE: 'Carta Expreso / EMS',
  CD: 'Carta Documento',
  HD: 'Carta Documento',
  TC: 'Tarjeta de Crédito / DNI',
  SP: 'Envío Simple Internacional',
};

export const NATIONAL_FALLBACK_LABEL = 'Envío Nacional Registrado';

export const INTERNATIONAL_UPU_FIRST_LETTER_MAP = {
  C: 'Encomienda Internacional',
  E: 'EMS / Expreso Internacional',
  H: 'Paquetería E-commerce Internacional',
  L: 'Pequeño Paquete Internacional (con seguimiento)',
  R: 'Certificado Internacional',
  U: 'Envío Ordinario Internacional (sin seguimiento en destino)',
  S: 'Envío Postal Internacional',
  P: 'Envío Postal Internacional',
};

export const ECOMMERCE_LABEL = 'Paq.Ar / E-commerce / Mercado Libre';

export function getNationalPieceType(prefix) {
  const key = String(prefix || '').toUpperCase();
  return NATIONAL_PREFIX_MAP[key] || NATIONAL_FALLBACK_LABEL;
}

export function getInternationalPieceType(prefix, country) {
  const firstLetter = String(prefix || '').toUpperCase().charAt(0);
  const baseLabel =
    INTERNATIONAL_UPU_FIRST_LETTER_MAP[firstLetter] || 'Envío Postal Internacional';
  const origin = String(country || '').toUpperCase();
  return origin ? `${baseLabel} (Origen: ${origin})` : baseLabel;
}

export function classifyTrackingPiece(normalizedCode) {
  const code = String(normalizedCode || '').replace(/[\s-]+/g, '').toUpperCase();
  if (!code) return null;

  if (code === 'TEST123456789AR') {
    return 'Envío de prueba (Simulación)';
  }

  const s10Ar = code.match(/^([A-Z]{2})\d{9}AR$/);
  if (s10Ar) {
    return getNationalPieceType(s10Ar[1]);
  }

  const s10Intl = code.match(/^([A-Z]{2})\d{9}([A-Z]{2})$/);
  if (s10Intl && s10Intl[2] !== 'AR') {
    return getInternationalPieceType(s10Intl[1], s10Intl[2]);
  }

  if (/^[A-Z0-9]{12,25}$/.test(code)) {
    return ECOMMERCE_LABEL;
  }

  return null;
}
