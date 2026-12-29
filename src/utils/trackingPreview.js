const PREFIX_LABELS = {
  CD: 'Carta Documento',
  MD: 'Carta Documento / Mandamiento',
  TC: 'Telegrama Colacionado',
  TN: 'Telegrama Nacional',
  HC: 'Carta Certificada / Express',
  HE: 'Envío Expreso Nacional',
  XU: 'Paquete / Encomienda Nacional',
  CP: 'Encomienda Postal (CP)',
  RD: 'Carta Certificada (RD)',
  RR: 'Carta Certificada / Registrada (RR)',
  SR: 'Envío Registrado (SR)',
  SD: 'Servicio Documental (SD)',
  CL: 'Encomienda Clásica (CL)',
};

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
    const piece = PREFIX_LABELS[prefix] || `Pieza Nacional (${prefix})`;
    return {
      valid: true,
      normalizedCode,
      typeLabel: `${piece} · Nacional (AR)`,
      circuits: ['ondnc', 'ondnp', 'ondi'],
    };
  }

  const nationalInferred = cleaned.match(/^([A-Z]{2})(\d{5,9})$/);
  if (nationalInferred) {
    const [, prefix, digits] = nationalInferred;
    const normalizedCode = `${prefix}${digits.padStart(9, '0')}AR`;
    const piece = PREFIX_LABELS[prefix] || `Pieza Nacional (${prefix})`;
    return {
      valid: true,
      normalizedCode,
      typeLabel: `${piece} · AR inferido`,
      circuits: ['ondnc', 'ondnp', 'ondi'],
    };
  }

  const intl = cleaned.match(/^([A-Z]{2})(\d{9})([A-Z]{2})$/);
  if (intl && intl[3] !== 'AR') {
    const [, prefix, , country] = intl;
    const piece = PREFIX_LABELS[prefix] || `Internacional (${prefix})`;
    return {
      valid: true,
      normalizedCode: cleaned,
      typeLabel: `${piece} · Entrante (${country})`,
      circuits: ['oidn'],
    };
  }

  if (/^[A-Z0-9]{12,25}$/.test(cleaned)) {
    return {
      valid: true,
      normalizedCode: cleaned,
      typeLabel: 'Paq.Ar / E-commerce / Mercado Libre',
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
