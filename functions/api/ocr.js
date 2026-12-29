const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_REQUEST_BYTES = Math.ceil(3.5 * 1024 * 1024); // ~3.5 MB antes de JSON.parse
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const GROQ_PRIMARY_MODEL = 'qwen/qwen3.8-27b';
const GROQ_TIMEOUT_MS = 10000;
const GEMINI_TIMEOUT_MS = 8000;
const MODEL_LIST_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutos

const GEMINI_EXCLUDED_TOKENS = [
  '2.0',
  'tts',
  'audio',
  'image',
  'live',
  'embedding',
  'lite-preview',
];

const GROQ_EXCLUDED_TOKENS = ['guard', 'whisper', 'tts', 'orpheus', 'embed', 'moderation'];

// Pares de confusión manuscrita frecuentes (1↔7, 3↔8, 5↔6, 0↔8, 2↔7, 4↔9)
const HANDWRITING_DIGIT_SWAPS = {
  '0': ['8'],
  '1': ['7'],
  '2': ['7'],
  '3': ['8'],
  '4': ['9'],
  '5': ['6'],
  '6': ['5'],
  '7': ['1', '2'],
  '8': ['0', '3'],
  '9': ['4'],
};

const S10_WEIGHTS = [8, 6, 4, 2, 3, 5, 9, 7];

// Caché en memoria del isolate de Cloudflare Workers
let cachedGroqWorkingModel = null;
let cachedGroqList = { models: [], allIds: [], expiresAt: 0 };
let cachedGeminiWorkingModel = null;
let cachedGeminiList = { models: [], expiresAt: 0 };

const OCR_PROMPT = `Sos un lector OCR especializado en etiquetas y anotaciones manuscritas de envíos postales de Correo Argentino y paquetería en Argentina.
Tu ÚNICA tarea es extraer el código de seguimiento postal visible en la imagen.

Formatos válidos frecuentes y orden de PRIORIDAD:
1. PRIORIDAD 1 — Estándar postal S10: 2 letras + 9 números + 2 letras de país (ej. HC606372094AR, TN123456789AR, RR123456789CN) o nacional corto (2 letras + 5 a 9 números con o sin "AR", ej. CD12345AR).
   - En etiquetas Paq.Ar suele aparecer abajo precedido por el rótulo impreso "T&T" (ej. "T&T HC606372094AR"). Devolvé SIEMPRE ese código S10 SIN el rótulo "T&T" (ej. "HC606372094AR") si está visible, aunque también aparezca un código "TN ..." más arriba.
2. PRIORIDAD 2 — Paq.Ar / E-commerce / Mercado Libre: códigos alfanuméricos o numéricos de 12 a 25 caracteres (ej. 000097139553CIC5GL5C301, 19781708E237CT0001).
   - En etiquetas Paq.Ar suele aparecer precedido por el rótulo impreso "TN" (ej. "TN 000097139553CIC5GL5C301"). Si NO hay un código S10 visible, devolvé este código SIN el prefijo "TN" (ej. "000097139553CIC5GL5C301").

Reglas estrictas:
1. IGNORÁ EXPLÍCITAMENTE los campos "F.PAGADO", "VENDEDOR", "CLIENTE", "CP", códigos de sucursal o planta (ej. "PBA-BHIF", "T&T CP SUC BGS"), pesos, medidas, renglones de cuaderno, fechas, direcciones, nombres y precios.
2. Eliminá rótulos impresos ("T&T", "TN" delante de códigos largos Paq.Ar), espacios, guiones, dos puntos y puntos del código.
3. En los bloques que deben ser estrictamente numéricos (por ejemplo los dígitos centrales de un S10), no confundas el cero "0" con la letra "O", ni el "1" con "I" o "l", y prestá especial atención a distinguir "7" manuscrito de "1".
4. Si no hay ningún código de seguimiento legible en la imagen, devolvé null.

Respondé EXCLUSIVAMENTE con un JSON válido y nada más, con esta forma exacta:
{"code":"CODIGO_EN_MAYUSCULAS_SIN_ESPACIOS"} o {"code":null}`;

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function summarizeCatchError(err) {
  if (err?.name === 'AbortError') return 'timeout';
  const name = err?.name || 'Error';
  const msg = String(err?.message || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return msg ? `${name}:${msg}` : name;
}

export function isValidS10Digits(digits9) {
  if (!/^\d{9}$/.test(digits9)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i += 1) {
    sum += Number(digits9[i]) * S10_WEIGHTS[i];
  }
  const rem = sum % 11;
  let expected = 11 - rem;
  if (expected === 10) expected = 0;
  else if (expected === 11) expected = 5;

  return Number(digits9[8]) === expected;
}

export function autocorrectS10CheckDigit(code) {
  const match = String(code || '').match(/^([A-Z]{2})(\d{9})([A-Z]{2})$/);
  if (!match) return code;

  const [, prefix, digits, country] = match;
  if (isValidS10Digits(digits)) {
    return code;
  }

  const validCandidates = new Set();

  for (let i = 0; i < 9; i += 1) {
    const swaps = HANDWRITING_DIGIT_SWAPS[digits[i]] || [];
    for (const replacement of swaps) {
      const candidate = `${digits.slice(0, i)}${replacement}${digits.slice(i + 1)}`;
      if (isValidS10Digits(candidate)) {
        validCandidates.add(candidate);
      }
    }
  }

  if (validCandidates.size === 1) {
    const [fixedDigits] = validCandidates;
    return `${prefix}${fixedDigits}${country}`;
  }

  // Si hay 0 o más de 1 candidato válido, devolver el leído original sin inventar
  return code;
}

const JUNK_LABELED_REGEX =
  /\b(?:F\.?\s*PAGADO|VENDEDOR|CLIENTE|SUC(?:URSAL)?)\b\s*[:#-]?\s*[A-Z0-9-]{2,20}/gi;
const JUNK_CP_REGEX = /\bCP\b\s*[:#-]?\s*(?:[A-Z]\d{4}[A-Z]{3}|\d{4})(?![A-Z0-9])/gi;
const JUNK_BRANCH_REGEX = /\b(?:PBA-[A-Z0-9]{2,8}|T\s*&\s*T\s+CP(?:\s+SUC(?:\s+BGS)?)?)\b/gi;

function stripJunkFields(text) {
  return String(text || '')
    .toUpperCase()
    .replace(JUNK_LABELED_REGEX, ' ')
    .replace(JUNK_CP_REGEX, ' ')
    .replace(JUNK_BRANCH_REGEX, ' ');
}

export function cleanExtractedCode(rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return null;

  let text = rawCode.trim().toUpperCase();
  if (!text || text === 'NULL' || text === 'NONE') return null;

  // Quitar rótulo impreso "T&T" / "T&T:" al inicio
  text = text.replace(/^T\s*&\s*T[\s:.-]*/i, '');

  // Compactar espacios, guiones, puntos y dos puntos antes de evaluar prefijo TN
  let cleaned = text.replace(/[\s:.-]+/g, '');
  if (!cleaned || cleaned === 'NULL' || cleaned === 'NONE') return null;

  // Quitar rótulo impreso "TN" cuando precede a un código largo Paq.Ar / E-commerce (12..25 alfanuméricos)
  // sin afectar códigos S10 que empiezan con TN (ej. TN123456789AR o TN45678)
  const tnLabeled = cleaned.match(/^TN([A-Z0-9]{12,25})$/);
  if (tnLabeled && /\d{4,}/.test(tnLabeled[1]) && !/^\d{1,9}AR$/.test(tnLabeled[1])) {
    cleaned = tnLabeled[1];
  }

  // Si OCR perdió el "&" de "T&T" dejando "TT" pegado a un S10
  const ttS10 = cleaned.match(/^TT([A-Z]{2}[0-9OI]{5,9}(?:[A-Z]{2})?)$/);
  if (ttS10) {
    cleaned = ttS10[1];
  }

  const s10Candidate = cleaned.match(/^([A-Z]{2})([0-9OI]{5,9})([A-Z]{2})?$/);
  if (s10Candidate) {
    const [, prefix, middle, suffix = ''] = s10Candidate;
    const fixedDigits = middle.replace(/O/g, '0').replace(/I/g, '1');
    cleaned = `${prefix}${fixedDigits}${suffix}`;
    return autocorrectS10CheckDigit(cleaned);
  }

  // Paq.Ar / E-commerce: 12 a 25 alfanuméricos con al menos 4 dígitos (descarta F.PAGADO/VENDEDOR/CLIENTE de 8..10 dígitos y sucursales sin dígitos)
  if (/^[A-Z0-9]{12,25}$/.test(cleaned) && /\d{4,}/.test(cleaned)) {
    return cleaned;
  }

  return null;
}

function extractFromFreeText(rawText) {
  const sanitized = stripJunkFields(rawText);

  // Prioridad 1: S10 completo (2 letras + 9 dígitos + 2 letras de país, ej. T&T HC606372094AR)
  const s10Full = sanitized.match(
    /(?:T\s*&\s*T[\s:.-]*)?\b([A-Z]{2}[\s-]?[0-9OI]{9}[\s-]?[A-Z]{2})\b/
  );
  if (s10Full) {
    const code = cleanExtractedCode(s10Full[1]);
    if (code) return code;
  }

  // Prioridad 2: Rótulo TN + código largo Paq.Ar / E-commerce (con o sin guiones internos, sin prefijo TN)
  const tnPaqar = sanitized.match(/\bTN[\s:.-]*([A-Z0-9][A-Z0-9-]{11,32})\b/);
  if (tnPaqar) {
    const compact = tnPaqar[1].replace(/-/g, '');
    if (/^[A-Z0-9]{12,25}$/.test(compact) && /\d{4,}/.test(compact) && !/^\d{1,9}AR$/.test(compact)) {
      const code = cleanExtractedCode(compact);
      if (code) return code;
    }
  }

  // Prioridad 3: S10 nacional corto o sin AR (ej. CD12345AR o HC606372094)
  const s10Short = sanitized.match(/\b([A-Z]{2}[\s-]?[0-9OI]{5,9}(?:[\s-]?AR)?)\b/);
  if (s10Short) {
    const code = cleanExtractedCode(s10Short[1]);
    if (code) return code;
  }

  // Prioridad 4: Paq.Ar / E-commerce suelto de 12 a 25 caracteres con al menos 4 dígitos
  const ecommerceMatches = sanitized.matchAll(/\b([A-Z0-9]{12,25})\b/g);
  for (const m of ecommerceMatches) {
    const code = cleanExtractedCode(m[1]);
    if (code) return code;
  }

  return null;
}

export function parseModelResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;

  // Eliminar bloques <think>...</think> (y posibles bloques <think> sin cierre) y fences ```json
  const withoutThink = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();

  const trimmed = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'code')) {
      if (parsed.code === null) return null;
      return cleanExtractedCode(parsed.code) || extractFromFreeText(String(parsed.code));
    }
  } catch {
    // Continúa a extractores de respaldo
  }

  const jsonFieldMatch = trimmed.match(/"code"\s*:\s*"([^"]+)"/i);
  if (jsonFieldMatch) {
    return cleanExtractedCode(jsonFieldMatch[1]) || extractFromFreeText(jsonFieldMatch[1]);
  }
  if (/"code"\s*:\s*null/i.test(trimmed)) {
    return null;
  }

  return extractFromFreeText(trimmed);
}

function sanitizeErrorText(rawBody) {
  let msg = '';
  try {
    const parsed = JSON.parse(rawBody || '{}');
    msg = parsed?.error?.message || parsed?.message || '';
  } catch {
    msg = String(rawBody || '').replace(/<[^>]+>/g, ' ');
  }

  return msg
    .replace(/AIza[0-9A-Za-z\-_]+/g, '[REDACTED]')
    .replace(/gsk_[0-9A-Za-z\-_]+/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

// ==========================================
// GROQ (Proveedor principal rápido: Qwen 3.8 27B)
// ==========================================

function scoreGroqVisionModel(id) {
  const lower = id.toLowerCase();
  let score = 0;

  if (lower.includes('qwen')) {
    score += 300;
    if (lower.includes('3.8')) score += 120;
    if (lower.includes('27b')) score += 80;
    if (lower.includes('vl') || lower.includes('vision')) score += 60;
  } else if (lower.includes('vision')) {
    score += 220;
  } else if (/(?:^|[-_/])vl(?:$|[-_/])/.test(lower) || lower.includes('-vl-')) {
    score += 200;
  } else if (lower.includes('pixtral') || lower.includes('llava')) {
    score += 140;
  }

  return score;
}

async function discoverGroqVisionModels(apiKey) {
  const now = Date.now();
  if (cachedGroqList.allIds.length > 0 && now < cachedGroqList.expiresAt) {
    return { ok: true, models: cachedGroqList.models, allIds: cachedGroqList.allIds };
  }

  try {
    const res = await fetchWithTimeout(
      'https://api.groq.com/openai/v1/models',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
      },
      GROQ_TIMEOUT_MS
    );

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const reason = sanitizeErrorText(errBody);
      const detail = `list:${res.status}${reason ? ` ${reason}` : ''}`;
      console.error('[ocr] Groq', detail);
      return { ok: false, status: res.status, detail };
    }

    const json = await res.json();
    const rawModels = Array.isArray(json?.data) ? json.data : [];
    const activeIds = rawModels
      .filter((m) => m?.active !== false && m?.id)
      .map((m) => String(m.id));

    const filtered = activeIds
      .filter((id) => {
        const lower = id.toLowerCase();
        if (GROQ_EXCLUDED_TOKENS.some((tok) => lower.includes(tok))) return false;
        return scoreGroqVisionModel(id) > 0;
      })
      .sort((a, b) => scoreGroqVisionModel(b) - scoreGroqVisionModel(a));

    const unique = [...new Set(filtered)];
    cachedGroqList = {
      models: unique,
      allIds: activeIds,
      expiresAt: now + MODEL_LIST_CACHE_TTL_MS,
    };

    return { ok: true, models: unique, allIds: activeIds };
  } catch (err) {
    const detail = `list:${summarizeCatchError(err)}`;
    console.error('[ocr] Groq', detail);
    return { ok: false, status: 0, detail };
  }
}

async function postGroqChat(model, apiKey, base64Data, mimeType, reasoningEffort) {
  const payload = {
    model,
    temperature: 0,
    max_completion_tokens: 150,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: OCR_PROMPT },
          {
            type: 'image_url',
            image_url: {
              url: `data:${mimeType};base64,${base64Data}`,
            },
          },
        ],
      },
    ],
  };

  if (reasoningEffort) {
    payload.reasoning_effort = reasoningEffort;
  }

  return fetchWithTimeout(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    },
    GROQ_TIMEOUT_MS
  );
}

async function callSingleGroqModel(model, apiKey, base64Data, mimeType) {
  try {
    let res = await postGroqChat(model, apiKey, base64Data, mimeType, 'none');

    // Si Groq rechaza reasoning_effort: "none" con HTTP 400, reintentar una vez con "low" o sin ese campo
    if (res.status === 400) {
      const errBody = await res.text().catch(() => '');
      const lowerErr = errBody.toLowerCase();
      if (lowerErr.includes('reasoning_effort') || lowerErr.includes('reasoning')) {
        res = await postGroqChat(
          model,
          apiKey,
          base64Data,
          mimeType,
          lowerErr.includes('low') ? 'low' : null
        );
      } else {
        const reason = sanitizeErrorText(errBody);
        console.error('[ocr] Groq', `${model}:400 ${reason}`);
        return { ok: false, status: 400, shortDetail: `${model}:400`, reason };
      }
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const reason = sanitizeErrorText(errBody);
      console.error('[ocr] Groq', `${model}:${res.status} ${reason}`);
      return { ok: false, status: res.status, shortDetail: `${model}:${res.status}`, reason };
    }

    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content || '';
    cachedGroqWorkingModel = model;
    return { ok: true, model, code: parseModelResponse(text) };
  } catch (err) {
    const reason = summarizeCatchError(err);
    console.error('[ocr] Groq', `${model}:${reason}`);
    return { ok: false, status: 0, shortDetail: `${model}:${reason}`, reason };
  }
}

async function runGroqDirect(apiKey, base64Data, mimeType) {
  const directModel = cachedGroqWorkingModel || GROQ_PRIMARY_MODEL;
  const firstRes = await callSingleGroqModel(directModel, apiKey, base64Data, mimeType);
  if (firstRes.ok) {
    return firstRes;
  }

  if (cachedGroqWorkingModel === directModel) {
    cachedGroqWorkingModel = null;
  }

  const attempts = [firstRes.shortDetail];
  let firstReason = firstRes.reason || '';

  // Solo si el modelo directo dio 404, descubrir el ID activo exacto en la cuenta y reintentar 1 vez
  if (firstRes.status === 404) {
    const discovery = await discoverGroqVisionModels(apiKey);
    if (discovery.ok) {
      const altModel = (discovery.models || []).find((m) => m !== directModel);
      if (altModel) {
        const altRes = await callSingleGroqModel(altModel, apiKey, base64Data, mimeType);
        if (altRes.ok) return altRes;
        attempts.push(altRes.shortDetail);
        if (!firstReason && altRes.reason) firstReason = altRes.reason;
      } else if (discovery.allIds?.length) {
        firstReason = `disponibles: ${discovery.allIds.slice(0, 5).join(', ')}`;
      }
    }
  }

  const summary = attempts.join(', ');
  const detail = firstReason
    ? `Groq[${summary} - ${firstReason.slice(0, 90)}]`
    : `Groq[${summary}]`;

  return { ok: false, detail };
}

// ==========================================
// GEMINI (Respaldo con timeout de 8s)
// ==========================================

function parseGeminiVersion(name) {
  const m = name.toLowerCase().match(/gemini-(\d+)(?:\.(\d+))?/);
  if (!m) return { major: 0, minor: 0 };
  return { major: Number(m[1]), minor: m[2] ? Number(m[2]) : 0 };
}

function scoreGeminiModel(name) {
  const lower = name.toLowerCase();
  const { major, minor } = parseGeminiVersion(lower);
  let score = major * 1000 + minor * 100;
  if (lower.includes('flash-lite')) score += 35;
  else if (lower.includes('flash')) score += 25;
  if (!lower.includes('preview') && !lower.includes('exp')) score += 15;
  return score;
}

async function discoverGeminiModels(apiKey) {
  const now = Date.now();
  if (cachedGeminiList.models.length > 0 && now < cachedGeminiList.expiresAt) {
    return { ok: true, models: cachedGeminiList.models };
  }

  try {
    const res = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models',
      {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      },
      GEMINI_TIMEOUT_MS
    );

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const reason = sanitizeErrorText(errBody);
      const detail = `list:${res.status}${reason ? ` ${reason}` : ''}`;
      console.error('[ocr] Gemini', detail);
      return { ok: false, status: res.status, detail };
    }

    const json = await res.json();
    const rawModels = Array.isArray(json?.models) ? json.models : [];

    const filtered = rawModels
      .filter((m) => {
        const methods = Array.isArray(m?.supportedGenerationMethods)
          ? m.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) return false;

        const shortName = String(m?.name || '').replace(/^models\//, '');
        const lower = shortName.toLowerCase();
        if (!lower.includes('flash')) return false;
        if (GEMINI_EXCLUDED_TOKENS.some((tok) => lower.includes(tok))) return false;
        return true;
      })
      .map((m) => String(m.name).replace(/^models\//, ''))
      .sort((a, b) => scoreGeminiModel(b) - scoreGeminiModel(a));

    const unique = [...new Set(filtered)];
    cachedGeminiList = {
      models: unique,
      expiresAt: now + MODEL_LIST_CACHE_TTL_MS,
    };

    return { ok: true, models: unique };
  } catch (err) {
    const detail = `list:${summarizeCatchError(err)}`;
    console.error('[ocr] Gemini', detail);
    return { ok: false, status: 0, detail };
  }
}

function pickTwoGeminiCandidates(allModels) {
  const picked = [];

  if (cachedGeminiWorkingModel) {
    picked.push(cachedGeminiWorkingModel);
  }

  const latest3x = allModels.find((m) => parseGeminiVersion(m).major >= 3 && !picked.includes(m));
  if (latest3x && picked.length < 2) picked.push(latest3x);

  const fallback25 = allModels.find(
    (m) =>
      (m.toLowerCase().includes('2.5-flash') || m.toLowerCase().includes('flash-latest')) &&
      !picked.includes(m)
  );
  if (fallback25 && picked.length < 2) picked.push(fallback25);

  for (const m of allModels) {
    if (picked.length >= 2) break;
    if (!picked.includes(m)) picked.push(m);
  }

  return picked;
}

async function postGeminiModel(model, apiKey, base64Data, mimeType, includeThinkingBudget) {
  const generationConfig = {
    temperature: 0,
    maxOutputTokens: 120,
  };
  if (includeThinkingBudget) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  return fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: OCR_PROMPT },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig,
      }),
    },
    GEMINI_TIMEOUT_MS
  );
}

async function callSingleGeminiModel(model, apiKey, base64Data, mimeType) {
  const shortName = model.replace(/^gemini-/, '');
  try {
    let res = await postGeminiModel(model, apiKey, base64Data, mimeType, true);

    if (res.status === 400) {
      const errBody = await res.text().catch(() => '');
      if (errBody.toLowerCase().includes('thinking')) {
        res = await postGeminiModel(model, apiKey, base64Data, mimeType, false);
      } else {
        const reason = sanitizeErrorText(errBody);
        console.error('[ocr] Gemini', `${shortName}:400 ${reason}`);
        return { ok: false, status: 400, shortDetail: `${shortName}:400`, reason };
      }
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const reason = sanitizeErrorText(errBody);
      console.error('[ocr] Gemini', `${shortName}:${res.status} ${reason}`);
      return { ok: false, status: res.status, shortDetail: `${shortName}:${res.status}`, reason };
    }

    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const text = parts
      .filter((part) => !part?.thought && typeof part?.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim();

    cachedGeminiWorkingModel = model;
    return { ok: true, model, code: parseModelResponse(text) };
  } catch (err) {
    const reason = summarizeCatchError(err);
    console.error('[ocr] Gemini', `${shortName}:${reason}`);
    return { ok: false, status: 0, shortDetail: `${shortName}:${reason}`, reason };
  }
}

async function runGeminiFallback(apiKey, base64Data, mimeType) {
  const discovery = await discoverGeminiModels(apiKey);
  const candidates = discovery.ok
    ? pickTwoGeminiCandidates(discovery.models)
    : cachedGeminiWorkingModel
      ? [cachedGeminiWorkingModel]
      : [];

  if (candidates.length === 0) {
    return {
      ok: false,
      detail: `Gemini[${discovery.detail || 'sin modelos flash disponibles'}]`,
    };
  }

  const attempts = [];
  let firstReason = '';

  for (const model of candidates) {
    const res = await callSingleGeminiModel(model, apiKey, base64Data, mimeType);
    if (res.ok) return res;

    if (cachedGeminiWorkingModel === model) cachedGeminiWorkingModel = null;
    attempts.push(res.shortDetail);
    if (!firstReason && res.reason) firstReason = res.reason;
    if (res.status === 401 || res.status === 403) break;
  }

  const summary = attempts.join(', ');
  const detail =
    firstReason && !summary.includes(firstReason)
      ? `Gemini[${summary} - ${firstReason.slice(0, 80)}]`
      : `Gemini[${summary}]`;

  return { ok: false, detail };
}

function isLocalHostname(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

function isAllowedOrigin(request) {
  let reqUrl;
  try {
    reqUrl = new URL(request.url);
  } catch {
    return false;
  }

  const allowedOrigin = reqUrl.origin;
  const reqIsLocal = isLocalHostname(reqUrl.hostname);

  const checkOriginString = (candidate) => {
    try {
      const parsed = new URL(candidate);
      if (parsed.origin === allowedOrigin) return true;
      if (isLocalHostname(parsed.hostname)) return true;
      return false;
    } catch {
      return false;
    }
  };

  const originHeader = request.headers.get('origin');
  if (originHeader) {
    return checkOriginString(originHeader);
  }

  const refererHeader = request.headers.get('referer');
  if (refererHeader) {
    return checkOriginString(refererHeader);
  }

  return reqIsLocal;
}

export function detectImageMimeFromBase64(base64Data) {
  if (!base64Data || typeof base64Data !== 'string') return null;
  if (base64Data.length < 16 || base64Data.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64Data)) return null;

  let binaryHead;
  try {
    binaryHead = atob(base64Data.slice(0, 16));
  } catch {
    return null;
  }

  if (binaryHead.length < 12) return null;
  const b = new Uint8Array(binaryHead.length);
  for (let i = 0; i < binaryHead.length; i += 1) {
    b[i] = binaryHead.charCodeAt(i);
  }

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP (52 49 46 46 ... 57 45 42 50)
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export async function onRequestPost(context) {
  if (!isAllowedOrigin(context.request)) {
    return Response.json(
      { ok: false, code: 'FORBIDDEN_ORIGIN', error: 'Origen no autorizado.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const contentType = String(context.request.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return Response.json(
      {
        ok: false,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        error: 'Tipo de contenido no soportado. Se requiere application/json.',
      },
      { status: 415, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const contentLength = Number(context.request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return Response.json(
      {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        error: 'La solicitud supera el tamaño máximo permitido.',
      },
      { status: 413, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const groqKey = String(context.env?.GROQ_API_KEY || '').trim();
  const geminiKey = String(context.env?.GEMINI_API_KEY || '').trim();

  if (!groqKey && !geminiKey) {
    return Response.json(
      {
        ok: false,
        code: 'OCR_NOT_CONFIGURED',
        error: 'El lector de texto no está disponible en este momento.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let body;
  try {
    body = await context.request.json();
  } catch {
    return Response.json(
      { ok: false, code: 'INVALID_REQUEST', error: 'Solicitud JSON inválida.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const rawBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  const base64Data = rawBase64
    .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
    .replace(/\s+/g, '');

  if (!base64Data) {
    return Response.json(
      { ok: false, code: 'INVALID_IMAGE', error: 'No se recibió una imagen válida.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const estimatedBytes = Math.ceil((base64Data.length * 3) / 4);
  if (estimatedBytes > MAX_IMAGE_BYTES) {
    return Response.json(
      {
        ok: false,
        code: 'IMAGE_TOO_LARGE',
        error: 'La imagen supera el límite de 2 MB.',
      },
      { status: 413, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const detectedMime = detectImageMimeFromBase64(base64Data);
  if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
    return Response.json(
      {
        ok: false,
        code: 'INVALID_IMAGE',
        error: 'El archivo enviado no es una imagen JPEG, PNG o WebP válida.',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const mimeType = detectedMime;

  const errorDetails = [];
  let providerResult = null;

  // 1) Groq primero y directo (qwen/qwen3.8-27b, respuesta en ~2s)
  if (groqKey) {
    const groqRes = await runGroqDirect(groqKey, base64Data, mimeType);
    if (groqRes.ok) {
      providerResult = groqRes;
    } else if (groqRes.detail) {
      errorDetails.push(groqRes.detail);
    }
  }

  // 2) Gemini únicamente como respaldo si falta GROQ_API_KEY o si Groq falla (timeout 8s)
  if (!providerResult && geminiKey) {
    const geminiRes = await runGeminiFallback(geminiKey, base64Data, mimeType);
    if (geminiRes.ok) {
      providerResult = geminiRes;
    } else if (geminiRes.detail) {
      errorDetails.push(geminiRes.detail);
    }
  }

  if (!providerResult?.ok) {
    const combinedDetail = errorDetails.join(' | ') || 'Error del proveedor de visión';
    console.error('[ocr] Fallo total:', combinedDetail);

    return Response.json(
      {
        ok: false,
        code: 'OCR_PROVIDER_ERROR',
        error: 'No se pudo procesar la imagen en este momento. Intentá de nuevo.',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!providerResult.code) {
    return Response.json(
      {
        ok: false,
        code: 'NO_CODE_FOUND',
        error:
          'No se pudo leer ningún código claro. Acercá un poco más la cámara e intentá de nuevo.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  return Response.json(
    {
      ok: true,
      code: providerResult.code,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
