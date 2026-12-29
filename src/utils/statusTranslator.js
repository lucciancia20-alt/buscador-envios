export const PROGRESS_STEPS = [
  { step: 1, label: 'Ingresado' },
  { step: 2, label: 'En viaje' },
  { step: 3, label: 'En reparto / Sucursal' },
  { step: 4, label: 'Entregado' },
];

function normalizeText(value = '') {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function includesAny(text, keywords) {
  return keywords.some((kw) => text.includes(kw));
}

export function translateTrackingStatus(data) {
  const latest = Array.isArray(data?.movements) && data.movements.length > 0 ? data.movements[0] : null;
  const historyRaw = latest?.historia ?? latest?.history ?? '';
  const statusRaw = latest?.estado ?? latest?.status ?? data?.currentStatus ?? '';
  const plantRaw = latest?.planta ?? latest?.plant ?? '';

  const eventText = normalizeText(`${historyRaw} ${statusRaw}`);
  const fullText = normalizeText(`${historyRaw} ${statusRaw} ${plantRaw}`);

  // 1) Devolución / Retorno / Plazo vencido (alerta máxima)
  if (
    includesAny(eventText, [
      'DEVUELTO',
      'DEVOLUCION',
      'PLAZO VENCIDO',
      'RETORNO',
      'DEVUELTA',
    ])
  ) {
    return {
      step: 3,
      tone: 'rose',
      isAlert: true,
      shortLabel: 'En devolución',
      plainExplanation:
        'El envío figura en devolución al remitente. Consultá en sucursal o con quien realizó el envío.',
    };
  }

  // 2) Intento de entrega / Aviso / Ausente / Domicilio cerrado
  if (
    includesAny(eventText, [
      'INTENTO DE ENTREGA',
      'CON AVISO',
      'DOMICILIO CERRADO',
      'AUSENTE',
      'VISITA',
      'NO ENTREGADO',
    ])
  ) {
    return {
      step: 3,
      tone: 'amber',
      isAlert: true,
      shortLabel: 'Intento de entrega',
      plainExplanation:
        'Hubo un intento de entrega sin poder concretarlo. Revisá el último movimiento para ver si pasa nuevamente o si queda disponible en sucursal.',
    };
  }

  // 3) Entregado
  if (includesAny(eventText, ['ENTREGADO', 'ENTREGADA'])) {
    return {
      step: 4,
      tone: 'emerald',
      isAlert: false,
      shortLabel: 'Entregado',
      plainExplanation: '¡Listo! El envío ya figura como entregado.',
    };
  }

  // 4) Disponible en sucursal para retiro
  if (
    includesAny(eventText, [
      'EN ESPERA EN SUCURSAL',
      'LLEGADA A LA SUCURSAL',
      'DISPONIBLE PARA RETIRO',
      'GUARDADO EN SUCURSAL',
      'A RETIRAR',
    ])
  ) {
    return {
      step: 3,
      tone: 'emerald',
      isAlert: false,
      shortLabel: 'Listo en sucursal',
      plainExplanation:
        '¡Ya llegó a la sucursal! Podés pasar a retirarlo llevando tu DNI y este número de envío.',
    };
  }

  // 5) En reparto / En poder del distribuidor
  if (
    includesAny(eventText, [
      'EN PODER DEL DISTRIBUIDOR',
      'EN DISTRIBUCION',
      'SALIDA A DISTRIBUCION',
    ])
  ) {
    return {
      step: 3,
      tone: 'sky',
      isAlert: false,
      shortLabel: 'En reparto',
      plainExplanation:
        'El cartero salió a entregarlo. Estate atento en el domicilio indicado.',
    };
  }

  // 6) Preimposición
  if (includesAny(eventText, ['PREIMPOSICION', 'PRE-IMPOSICION'])) {
    return {
      step: 1,
      tone: 'neutral',
      isAlert: false,
      shortLabel: 'Etiqueta generada',
      plainExplanation:
        'El remitente generó la etiqueta, pero el paquete todavía no ingresó físicamente al correo.',
    };
  }

  // 7) Ingreso al correo / Admisión / Repesaje
  if (
    includesAny(eventText, [
      'INGRESO AL CORREO',
      'ADMISION',
      'ADMITIDO',
      'REPESAJE',
    ])
  ) {
    return {
      step: 1,
      tone: 'amber',
      isAlert: false,
      shortLabel: 'Ingresado al correo',
      plainExplanation:
        'Tu envío ya ingresó al correo y pronto comienza su recorrido.',
    };
  }

  // 8) En viaje / Clasificación / Centros de procesamiento
  if (
    includesAny(eventText, [
      'CLASIFICACION',
      'LLEGADA AL CENTRO',
      'SALIDA DEL CENTRO',
      'DESPACHO',
      'DESPACHADO',
      'EN TRANSITO',
      'EN PLANTA',
      'CTP',
      'CLOG',
    ]) ||
    includesAny(fullText, ['CTP', 'CLOG'])
  ) {
    return {
      step: 2,
      tone: 'sky',
      isAlert: false,
      shortLabel: 'En viaje',
      plainExplanation:
        'Tu envío está en viaje entre centros de distribución. Todavía no llegó a la sucursal de destino.',
    };
  }

  // Fallback seguro sin inventar información
  return {
    step: 2,
    tone: 'neutral',
    isAlert: false,
    shortLabel: data?.currentStatus || 'En seguimiento',
    plainExplanation:
      'Tu envío registra actividad en el correo. Revisá el último movimiento en el historial para ver el detalle actualizado.',
  };
}
