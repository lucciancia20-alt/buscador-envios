const BASE_URL = 'https://www.correoargentino.com.ar';
const WS_FACADE_URL = `${BASE_URL}/sites/all/modules/custom/ca_forms/api/wsFacade.php`;
const TRACK17_BASE = 'https://api.17track.net/track/v2.2';
const CORREO_ARGENTINO_CARRIER = 10031;
const REQUEST_TIMEOUT_MS = 9000;
const CACHE_TTL_SECONDS = 300; // 5 minutos para respuestas con movimientos
const NOT_FOUND_CACHE_TTL_SECONDS = 60; // 1 minuto para "sin movimientos"

const NATIONAL_PREFIX_MAP = {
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

const NATIONAL_FALLBACK_LABEL = 'Envío Nacional Registrado';

const INTERNATIONAL_UPU_FIRST_LETTER_MAP = {
  C: 'Encomienda Internacional',
  E: 'EMS / Expreso Internacional',
  H: 'Paquetería E-commerce Internacional',
  L: 'Pequeño Paquete Internacional (con seguimiento)',
  R: 'Certificado Internacional',
  U: 'Envío Ordinario Internacional (sin seguimiento en destino)',
  S: 'Envío Postal Internacional',
  P: 'Envío Postal Internacional',
};

function getNationalPieceType(prefix) {
  return NATIONAL_PREFIX_MAP[prefix] || NATIONAL_FALLBACK_LABEL;
}

function getInternationalPieceType(prefix, country) {
  const firstLetter = String(prefix || '').charAt(0);
  const baseLabel =
    INTERNATIONAL_UPU_FIRST_LETTER_MAP[firstLetter] || 'Envío Postal Internacional';
  return country ? `${baseLabel} (Origen: ${country})` : baseLabel;
}

const CIRCUIT_LABELS = {
  ondnc: 'Nacional — Correspondencia (ONDNC)',
  ondnp: 'Nacional — Paquetería / Plus (ONDNP)',
  ondi: 'Nacional a Internacional (ONDI)',
  oidn: 'Internacional Entrante (OIDN)',
  ecommerce: 'Paq.Ar / E-commerce',
  ml: 'Mercado Libre',
  mercadolibre: 'Mercado Libre',
  demo: 'Simulador local',
};

const OFFICIAL_FORM_URLS = {
  ondnc: `${BASE_URL}/formularios/ondnc`,
  ondnp: `${BASE_URL}/formularios/ondnp`,
  ondi: `${BASE_URL}/formularios/ondi`,
  oidn: `${BASE_URL}/formularios/oidn`,
  ecommerce: `${BASE_URL}/formularios/e-commerce`,
  ml: `${BASE_URL}/formularios/mercadolibre`,
  mercadolibre: `${BASE_URL}/formularios/mercadolibre`,
  default: `${BASE_URL}/seguimiento-de-envios`,
};

const CIRCUIT_TO_ACTION = {
  ondnc: 'ondnc',
  ondnp: 'ondnp',
  ondi: 'ondi',
  onid: 'ondi',
  oidn: 'oidn',
  ecommerce: 'ecommerce',
  ml: 'mercadolibre',
  mercadolibre: 'mercadolibre',
};

const CIRCUIT_TO_REFERER = {
  ondnc: `${BASE_URL}/formularios/ondnc`,
  ondnp: `${BASE_URL}/formularios/ondnp`,
  ondi: `${BASE_URL}/formularios/ondi`,
  onid: `${BASE_URL}/formularios/ondi`,
  oidn: `${BASE_URL}/formularios/oidn`,
  ecommerce: `${BASE_URL}/formularios/e-commerce`,
  ml: `${BASE_URL}/formularios/mercadolibre`,
  mercadolibre: `${BASE_URL}/formularios/mercadolibre`,
};

function stripPrintedLabelPrefixes(rawInput) {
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

  // Si un OCR perdió el "&" de "T&T" dejando "TT" pegado a un S10
  const ttS10 = cleaned.match(/^TT([A-Z]{2}\d{5,9}(?:[A-Z]{2})?)$/);
  if (ttS10) {
    cleaned = ttS10[1];
  }

  return cleaned;
}

export function parseTrackingCode(rawInput) {
  if (typeof rawInput !== 'string') {
    return { valid: false, error: 'Ingresá un código de seguimiento válido.' };
  }

  const cleaned = stripPrintedLabelPrefixes(rawInput);
  if (!cleaned) {
    return { valid: false, error: 'El código de seguimiento está vacío.' };
  }

  if (cleaned === 'TEST123456789AR') {
    return {
      valid: true,
      isTest: true,
      isS10: true,
      raw: rawInput,
      cleaned,
      normalizedCode: 'TEST123456789AR',
      category: 'demo',
      categoryLabel: 'Modo de prueba',
      prefix: 'TE',
      digits: '123456789',
      country: 'AR',
      pieceType: 'Envío de prueba (Simulación)',
      circuits: ['demo'],
      officialUrl: OFFICIAL_FORM_URLS.default,
    };
  }

  // 1) Nacional con AR: 2 letras + 1..9 dígitos + AR
  const nationalWithAr = cleaned.match(/^([A-Z]{2})(\d{1,9})AR$/);
  if (nationalWithAr) {
    const [, prefix, rawDigits] = nationalWithAr;
    const digits = rawDigits.padStart(9, '0');
    return {
      valid: true,
      isTest: false,
      isS10: true,
      raw: rawInput,
      cleaned,
      normalizedCode: `${prefix}${digits}AR`,
      category: 'nacional',
      categoryLabel: 'Envío Nacional (AR)',
      prefix,
      digits,
      country: 'AR',
      pieceType: getNationalPieceType(prefix),
      circuits: ['ondnc', 'ondnp', 'ondi'],
      officialUrl: OFFICIAL_FORM_URLS.ondnc,
    };
  }

  // 2) Nacional sin AR inferido: 2 letras + 5..9 dígitos
  const nationalInferred = cleaned.match(/^([A-Z]{2})(\d{5,9})$/);
  if (nationalInferred) {
    const [, prefix, rawDigits] = nationalInferred;
    const digits = rawDigits.padStart(9, '0');
    return {
      valid: true,
      isTest: false,
      isS10: true,
      raw: rawInput,
      cleaned,
      normalizedCode: `${prefix}${digits}AR`,
      category: 'nacional',
      categoryLabel: 'Envío Nacional (AR inferido)',
      prefix,
      digits,
      country: 'AR',
      pieceType: getNationalPieceType(prefix),
      circuits: ['ondnc', 'ondnp', 'ondi'],
      officialUrl: OFFICIAL_FORM_URLS.ondnc,
    };
  }

  // 3) Internacional entrante: 2 letras + 9 dígitos + país != AR
  const internationalIn = cleaned.match(/^([A-Z]{2})(\d{9})([A-Z]{2})$/);
  if (internationalIn && internationalIn[3] !== 'AR') {
    const [, prefix, digits, country] = internationalIn;
    return {
      valid: true,
      isTest: false,
      isS10: true,
      raw: rawInput,
      cleaned,
      normalizedCode: cleaned,
      category: 'internacional',
      categoryLabel: `Internacional Entrante (${country})`,
      prefix,
      digits,
      country,
      pieceType: getInternationalPieceType(prefix, country),
      circuits: ['oidn'],
      officialUrl: OFFICIAL_FORM_URLS.oidn,
    };
  }

  // 4) Paq.Ar / E-commerce / Mercado Libre: alfanumérico de 12 a 25 caracteres
  if (/^[A-Z0-9]{12,25}$/.test(cleaned)) {
    return {
      valid: true,
      isTest: false,
      isS10: false,
      raw: rawInput,
      cleaned,
      normalizedCode: cleaned,
      category: 'ecommerce',
      categoryLabel: 'Paq.Ar / E-commerce / Mercado Libre',
      prefix: null,
      digits: cleaned,
      country: 'AR',
      pieceType: 'Paq.Ar / E-commerce / Mercado Libre',
      circuits: ['ecommerce', 'ml'],
      officialUrl: OFFICIAL_FORM_URLS.ecommerce,
    };
  }

  // 5) Fallback genérico: al menos 6 caracteres alfanuméricos
  if (/^[A-Z0-9]{6,}$/.test(cleaned)) {
    return {
      valid: true,
      isTest: false,
      isS10: false,
      raw: rawInput,
      cleaned,
      normalizedCode: cleaned,
      category: 'generico',
      categoryLabel: 'Búsqueda general (cascada automática)',
      prefix: null,
      digits: cleaned,
      country: 'AR',
      pieceType: 'Envío (detección por cascada)',
      circuits: ['ecommerce', 'ml', 'oidn', 'ondnc'],
      officialUrl: OFFICIAL_FORM_URLS.default,
    };
  }

  return {
    valid: false,
    raw: rawInput,
    cleaned,
    error:
      'Ingresá al menos 6 caracteres alfanuméricos (ej. HC606372094AR, TN45678, RR123456789CN o 19781708E237CT0001).',
  };
}

function decodeHtmlEntities(str) {
  return (str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripTags(htmlFragment) {
  return decodeHtmlEntities((htmlFragment || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDateForSort(dateStr) {
  if (!dateStr) return 0;
  const m = dateStr.match(
    /(\d{2})[-/](\d{2})[-/](\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (m) {
    const [, dd, mm, yyyy, hh = '00', mi = '00', ss = '00'] = m;
    return Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}-03:00`) || 0;
  }
  const ts = Date.parse(dateStr);
  return Number.isNaN(ts) ? 0 : ts;
}

function parseHtmlMovements(html) {
  const source = html || '';

  // Extraer badge de pieza asociada del encabezado ("Resultados de la consulta para la pieza: <span class='badge'>...</span>")
  const pieceMatch = source.match(
    /pieza[^<]*<span[^>]*class=["'][^"']*badge[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );
  const associatedPiece = pieceMatch ? stripTags(pieceMatch[1]) || null : null;

  // Aislar tbody (o tabla completa como fallback)
  const tbodyMatch = source.match(/<tbody\b[^>]*>([\s\S]*?)(?:<\/tbody>|<\/table>|$)/i);
  const tableBlock = tbodyMatch
    ? tbodyMatch[1]
    : (source.match(/<table\b[^>]*>([\s\S]*?)<\/table>/i)?.[1] || '');

  if (!tableBlock) {
    return { associatedPiece, movements: [] };
  }

  // wsFacade.php suele omitir </tr>; dividir por apertura <tr...>
  const rowChunks = tableBlock.split(/<tr\b[^>]*>/i).slice(1);
  const events = [];

  rowChunks.forEach((chunk, index) => {
    const cells = [];
    const tdRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
    let m;
    while ((m = tdRegex.exec(chunk)) !== null) {
      cells.push(stripTags(m[1]));
    }

    if (cells.length >= 3 && cells.some((c) => c.length > 0)) {
      const fecha = cells[0] || '';
      const planta = cells[1] || '';
      const historia = cells[2] || '';
      const estado = cells[3] || historia || '';

      if (fecha.toLowerCase() === 'fecha' && planta.toLowerCase() === 'planta') {
        return;
      }

      events.push({
        fecha,
        planta,
        historia,
        estado,
        _ts: parseDateForSort(fecha),
        _idx: index,
      });
    }
  });

  // Ordenar del más reciente al más antiguo preservando el orden original en empates
  events.sort((a, b) => (b._ts - a._ts) || (a._idx - b._idx));

  return {
    associatedPiece,
    movements: events.map(({ _ts, _idx, ...rest }) => rest),
  };
}

function isCaptchaOrBlock(status, body) {
  if (status === 403 || status === 429) return true;
  const text = (body || '').toLowerCase();
  return (
    text.includes('captcha_error') ||
    text.includes('g-recaptcha') ||
    text.includes('recaptcha') ||
    text.includes('_incapsula_resource') ||
    text.includes('incapsula incident id') ||
    text.includes('request unsuccessful')
  );
}

function buildFormParams(parsed, circuit) {
  const action = CIRCUIT_TO_ACTION[circuit] || circuit;
  const params = new URLSearchParams();
  params.set('action', action);

  if (action === 'ondnc' || action === 'ondnp' || action === 'ondi') {
    if (!parsed.prefix || !/^\d{7,9}$/.test(parsed.digits || '')) {
      return null;
    }
    params.set('producto', parsed.prefix);
    params.set('id', parsed.digits);
    params.set('pais', parsed.country || 'AR');
  } else {
    params.set('id', parsed.normalizedCode);
  }

  return params;
}

async function queryCorreoCircuit(parsed, circuit) {
  const action = CIRCUIT_TO_ACTION[circuit] || circuit;
  const referer = CIRCUIT_TO_REFERER[circuit] || `${BASE_URL}/seguimiento-de-envios`;
  const body = buildFormParams(parsed, circuit);

  if (!body) {
    return { status: 'not_found', circuit, action };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(WS_FACADE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html, */*; q=0.01',
        'Accept-Language': 'es-AR,es;q=0.9',
        Origin: BASE_URL,
        Referer: referer,
      },
      body: body.toString(),
      signal: controller.signal,
    });

    const html = await response.text();

    if (isCaptchaOrBlock(response.status, html)) {
      return { status: 'captcha', circuit, action, httpStatus: response.status };
    }

    if (!response.ok) {
      return {
        status: 'error',
        circuit,
        action,
        httpStatus: response.status,
        message: `HTTP ${response.status} desde el servidor oficial`,
      };
    }

    const { movements, associatedPiece } = parseHtmlMovements(html);
    if (movements.length > 0) {
      return {
        status: 'found',
        circuit,
        action,
        movements,
        associatedPiece,
      };
    }

    return { status: 'not_found', circuit, action };
  } catch (err) {
    return {
      status: 'error',
      circuit,
      action,
      message: err.name === 'AbortError' ? 'Tiempo de espera agotado' : err.message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchFromCorreoWeb(parsed) {
  const attemptedCircuits = [];
  let captchaDetected = false;
  let lastError = null;

  for (const circuit of parsed.circuits) {
    attemptedCircuits.push(circuit);
    const result = await queryCorreoCircuit(parsed, circuit);

    if (result.status === 'found') {
      const latest = result.movements[0];
      return {
        ok: true,
        status: 'OK',
        code: 'OK',
        provider: 'direct',
        circuit: result.action,
        circuitLabel: CIRCUIT_LABELS[result.action] || result.action.toUpperCase(),
        attemptedCircuits,
        currentStatus: latest?.estado || latest?.historia || 'En seguimiento',
        associatedPiece: result.associatedPiece || null,
        movements: result.movements,
        officialUrl: OFFICIAL_FORM_URLS[result.action] || parsed.officialUrl,
      };
    }

    if (result.status === 'captcha') {
      captchaDetected = true;
      break;
    }

    if (result.status === 'error') {
      lastError = result.message;
    }
  }

  if (captchaDetected) {
    return {
      ok: false,
      status: 'CAPTCHA_REQUIRED',
      code: 'CAPTCHA_REQUIRED',
      provider: 'direct',
      attemptedCircuits,
      officialUrl: parsed.officialUrl,
    };
  }

  if (lastError) {
    return {
      ok: false,
      status: 'UPSTREAM_ERROR',
      code: 'UPSTREAM_ERROR',
      provider: 'direct',
      message: lastError,
      attemptedCircuits,
      officialUrl: parsed.officialUrl,
    };
  }

  return {
    ok: false,
    status: 'NOT_FOUND',
    code: 'NOT_FOUND',
    provider: 'direct',
    message: 'No se encontraron movimientos para este código en los circuitos consultados.',
    attemptedCircuits,
    officialUrl: parsed.officialUrl,
  };
}

async function call17Track(endpoint, apiKey, payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${TRACK17_BASE}/${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        '17token': apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ok: false, status: res.status, message: `17TRACK HTTP ${res.status}` };
    }

    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      message: err.name === 'AbortError' ? 'Timeout en 17TRACK' : err.message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function map17TrackEvents(trackInfo) {
  const providers = trackInfo?.tracking?.providers || [];
  const rawEvents = [];

  for (const p of providers) {
    for (const ev of p.events || []) {
      rawEvents.push({
        fecha: ev.time_iso || ev.time_utc || ev.time_raw?.date || '',
        planta: ev.location || p.provider?.name || 'Correo Argentino',
        historia: ev.description || '',
        estado: ev.stage || ev.sub_status || ev.description || '',
        _ts: Date.parse(ev.time_iso || ev.time_utc || '') || 0,
        _idx: rawEvents.length,
      });
    }
  }

  rawEvents.sort((a, b) => (b._ts - a._ts) || (a._idx - b._idx));
  return rawEvents.map(({ _ts, _idx, ...rest }) => rest);
}

async function fetchFrom17Track(parsed, apiKey) {
  if (!apiKey) {
    return { ok: false, status: 'NOT_CONFIGURED', code: 'NOT_CONFIGURED', provider: '17track' };
  }

  const queryPayload = [
    {
      number: parsed.normalizedCode,
      carrier: CORREO_ARGENTINO_CARRIER,
    },
  ];

  let justRegistered = false;
  let infoRes = await call17Track('gettrackinfo', apiKey, queryPayload);
  let accepted = infoRes.data?.data?.accepted || [];

  if (infoRes.ok && accepted.length === 0) {
    const regRes = await call17Track('register', apiKey, queryPayload);
    if (regRes.ok) {
      justRegistered = true;
      infoRes = await call17Track('gettrackinfo', apiKey, queryPayload);
      accepted = infoRes.data?.data?.accepted || [];
    }
  }

  if (!infoRes.ok) {
    return {
      ok: false,
      status: 'UPSTREAM_ERROR',
      code: 'UPSTREAM_ERROR',
      provider: '17track',
      message: infoRes.message,
    };
  }

  const item = accepted[0];
  const movements = map17TrackEvents(item?.track_info);

  if (movements.length === 0) {
    const latestStatus = item?.track_info?.latest_status?.status;
    if (justRegistered || latestStatus === 'NotFound') {
      return {
        ok: false,
        status: 'PENDING_SYNC',
        code: 'PENDING_SYNC',
        provider: '17track',
        message: 'Sincronizando el historial del envío. Reintentando automáticamente...',
        officialUrl: parsed.officialUrl,
      };
    }

    return {
      ok: false,
      status: 'NOT_FOUND',
      code: 'NOT_FOUND',
      provider: '17track',
      message: 'No se encontraron movimientos para este código.',
      officialUrl: parsed.officialUrl,
    };
  }

  return {
    ok: true,
    status: 'OK',
    code: 'OK',
    provider: '17track',
    circuit: '17track',
    circuitLabel: '17TRACK API (Carrier 10031)',
    attemptedCircuits: ['17track'],
    currentStatus: item?.track_info?.latest_status?.status || movements[0]?.estado || 'En seguimiento',
    associatedPiece: null,
    movements,
    officialUrl: parsed.officialUrl,
  };
}

function buildFallbackRouter(parsed, attemptedCircuits, reason) {
  return {
    ok: false,
    status: 'FALLBACK_ROUTER',
    code: 'FALLBACK_ROUTER',
    provider: 'fallback',
    normalizedCode: parsed.normalizedCode,
    rawCode: parsed.raw,
    isS10: parsed.isS10,
    prefix: parsed.prefix,
    digits: parsed.digits,
    country: parsed.country,
    category: parsed.category,
    categoryLabel: parsed.categoryLabel,
    pieceType: parsed.pieceType,
    circuit: null,
    circuitLabel: null,
    attemptedCircuits: attemptedCircuits || parsed.circuits,
    currentStatus: null,
    associatedPiece: null,
    movements: [],
    message:
      reason ||
      'No fue posible obtener los movimientos automáticamente (verificación de seguridad o indisponibilidad temporal). Podés consultar el envío directo en el formulario oficial con los datos ya normalizados.',
    officialUrl: parsed.officialUrl,
    fetchedAt: new Date().toISOString(),
  };
}

function buildTestTrackingResponse(parsed) {
  return {
    ok: true,
    status: 'OK',
    code: 'OK',
    cached: false,
    provider: 'demo',
    normalizedCode: parsed.normalizedCode,
    rawCode: parsed.raw,
    isS10: true,
    prefix: parsed.prefix,
    digits: parsed.digits,
    country: parsed.country,
    category: parsed.category,
    categoryLabel: parsed.categoryLabel,
    pieceType: parsed.pieceType,
    circuit: 'ondnc',
    circuitLabel: 'Simulador local (ONDNC)',
    attemptedCircuits: ['demo'],
    currentStatus: 'Entregado',
    associatedPiece: null,
    movements: [
      {
        fecha: '29-12-2026 11:42',
        planta: 'CDD BAHÍA BLANCA (8000)',
        historia: 'ENTREGADO AL DESTINATARIO',
        estado: 'Entregado',
      },
      {
        fecha: '29-12-2026 08:15',
        planta: 'CDD BAHÍA BLANCA (8000)',
        historia: 'EN PODER DEL DISTRIBUIDOR',
        estado: 'En distribución',
      },
      {
        fecha: '28-12-2026 19:30',
        planta: 'CTP BAHÍA BLANCA',
        historia: 'LLEGADA AL CENTRO DE PROCESAMIENTO',
        estado: 'En planta',
      },
      {
        fecha: '27-12-2026 22:05',
        planta: 'CTP BUENOS AIRES (MONTE GRANDE)',
        historia: 'DESPACHADO HACIA DESTINO',
        estado: 'En tránsito',
      },
      {
        fecha: '26-12-2026 15:18',
        planta: 'SUCURSAL MICROCENTRO (CABA)',
        historia: 'INGRESO AL CORREO',
        estado: 'Admitido',
      },
    ],
    officialUrl: parsed.officialUrl,
    fetchedAt: new Date().toISOString(),
  };
}

export async function onRequestGet(context) {
  let rawCode = '';
  try {
    rawCode = decodeURIComponent(context.params?.code || '');
  } catch {
    return Response.json(
      {
        ok: false,
        status: 'INVALID_CODE',
        code: 'INVALID_CODE',
        message: 'Código de seguimiento malformado.',
        officialUrl: OFFICIAL_FORM_URLS.default,
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const reqUrl = new URL(context.request.url);
  const bypassCache =
    reqUrl.searchParams.get('refresh') === '1' || reqUrl.searchParams.get('fresh') === '1';

  if (!rawCode || rawCode.length > 60) {
    return Response.json(
      {
        ok: false,
        status: 'INVALID_CODE',
        code: 'INVALID_CODE',
        message: 'Código de seguimiento inválido o demasiado largo.',
        officialUrl: OFFICIAL_FORM_URLS.default,
      },
      { status: 400 }
    );
  }

  const parsed = parseTrackingCode(rawCode);
  if (!parsed.valid) {
    return Response.json(
      {
        ok: false,
        status: 'INVALID_CODE',
        code: 'INVALID_CODE',
        rawCode,
        message: parsed.error,
        officialUrl: OFFICIAL_FORM_URLS.default,
      },
      { status: 400 }
    );
  }

  if (parsed.isTest) {
    return Response.json(buildTestTrackingResponse(parsed), {
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  // Caché nativa de Cloudflare Edge (TTL 5 min para resultados con movimientos, 1 min para NOT_FOUND)
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  let cacheKey = null;
  try {
    cacheKey = new Request(
      `${reqUrl.origin}/__cache/tracking/${encodeURIComponent(parsed.normalizedCode)}`,
      { method: 'GET' }
    );
  } catch {
    cacheKey = null;
  }

  if (!bypassCache && cache && cacheKey) {
    try {
      const cachedResp = await cache.match(cacheKey);
      if (cachedResp) {
        const cachedData = await cachedResp.json();
        const ttl =
          cachedData?.ok && Array.isArray(cachedData?.movements) && cachedData.movements.length > 0
            ? CACHE_TTL_SECONDS
            : NOT_FOUND_CACHE_TTL_SECONDS;
        return Response.json(
          { ...cachedData, cached: true },
          {
            headers: {
              'Cache-Control': `public, max-age=${ttl}`,
              'X-Cache': 'HIT',
            },
          }
        );
      }
    } catch {
      // Si la caché falla o está corrupta, continuar con la consulta en vivo
    }
  }

  const providerMode = (context.env?.TRACKING_PROVIDER || 'hybrid').toLowerCase();
  const apiKey17 = context.env?.TRACKING_17TRACK_KEY?.trim() || '';

  let finalPayload = null;

  if (providerMode === '17track') {
    const res17 = await fetchFrom17Track(parsed, apiKey17);
    if (res17.ok || res17.status === 'PENDING_SYNC' || res17.status === 'NOT_FOUND') {
      finalPayload = buildPayload(parsed, res17);
    } else {
      finalPayload = buildFallbackRouter(parsed, ['17track']);
    }
  } else if (providerMode === 'direct') {
    const resDirect = await fetchFromCorreoWeb(parsed);
    if (resDirect.ok || resDirect.status === 'NOT_FOUND') {
      finalPayload = buildPayload(parsed, resDirect);
    } else {
      finalPayload = buildFallbackRouter(parsed, resDirect.attemptedCircuits);
    }
  } else {
    // Modo hybrid (3 capas): 1) Directo -> 2) 17TRACK -> 3) FALLBACK_ROUTER
    const resDirect = await fetchFromCorreoWeb(parsed);

    if (resDirect.ok) {
      finalPayload = buildPayload(parsed, resDirect);
    } else if (resDirect.status === 'NOT_FOUND') {
      if (apiKey17) {
        const res17 = await fetchFrom17Track(parsed, apiKey17);
        finalPayload = res17.ok || res17.status === 'PENDING_SYNC'
          ? buildPayload(parsed, res17)
          : buildPayload(parsed, resDirect);
      } else {
        finalPayload = buildPayload(parsed, resDirect);
      }
    } else {
      // CAPTCHA_REQUIRED o UPSTREAM_ERROR en capa 1 -> capa 2 (17TRACK)
      if (apiKey17) {
        const res17 = await fetchFrom17Track(parsed, apiKey17);
        if (res17.ok || res17.status === 'PENDING_SYNC') {
          finalPayload = buildPayload(parsed, res17);
        } else {
          finalPayload = buildFallbackRouter(parsed, [...(resDirect.attemptedCircuits || []), '17track']);
        }
      } else {
        finalPayload = buildFallbackRouter(parsed, resDirect.attemptedCircuits);
      }
    }
  }

  const hasMovements =
    Boolean(finalPayload.ok) &&
    Array.isArray(finalPayload.movements) &&
    finalPayload.movements.length > 0;
  const isNotFound = finalPayload.status === 'NOT_FOUND';
  const cacheTtl = hasMovements
    ? CACHE_TTL_SECONDS
    : isNotFound
      ? NOT_FOUND_CACHE_TTL_SECONDS
      : 0;

  const response = Response.json(finalPayload, {
    status: 200,
    headers: {
      'Cache-Control': cacheTtl > 0 ? `public, max-age=${cacheTtl}` : 'no-store',
      'X-Cache': 'MISS',
    },
  });

  if (cache && cacheKey && response.status === 200 && cacheTtl > 0) {
    try {
      context.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
    } catch {
      // Ignora fallos de escritura en caché en entornos locales/preview
    }
  }

  return response;
}

function buildPayload(parsed, result) {
  return {
    ok: result.ok,
    status: result.status || result.code,
    code: result.code || result.status,
    cached: false,
    provider: result.provider,
    normalizedCode: parsed.normalizedCode,
    rawCode: parsed.raw,
    isS10: parsed.isS10,
    prefix: parsed.prefix,
    digits: parsed.digits,
    country: parsed.country,
    category: parsed.category,
    categoryLabel: parsed.categoryLabel,
    pieceType: parsed.pieceType,
    circuit: result.circuit || null,
    circuitLabel: result.circuitLabel || null,
    attemptedCircuits: result.attemptedCircuits || parsed.circuits,
    currentStatus: result.currentStatus || null,
    associatedPiece: result.associatedPiece || null,
    movements: result.movements || [],
    message: result.message || null,
    officialUrl: result.officialUrl || parsed.officialUrl,
    fetchedAt: new Date().toISOString(),
  };
}
