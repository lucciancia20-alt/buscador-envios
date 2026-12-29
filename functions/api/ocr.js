const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const FETCH_TIMEOUT_MS = 10000;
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

// Caché en memoria del isolate de Cloudflare Workers
let cachedGeminiWorkingModel = null;
let cachedGeminiList = { models: [], expiresAt: 0 };
let cachedGroqWorkingModel = null;
let cachedGroqList = { models: [], allIds: [], expiresAt: 0 };

const OCR_PROMPT = `Sos un lector OCR especializado en etiquetas y anotaciones manuscritas de envíos postales de Correo Argentino y paquetería en Argentina.
Tu ÚNICA tarea es extraer el código de seguimiento postal visible en la imagen.

Formatos válidos frecuentes:
- Estándar postal S10: 2 letras + 5 a 9 números + 2 letras de país (ej. HC606372094AR, TN123456789AR, CD12345AR, RR123456789CN) o 2 letras + 5 a 9 números sin "AR".
- Paq.Ar / E-commerce / Mercado Libre: códigos alfanuméricos o numéricos de 12 a 25 caracteres (ej. 19781708E237CT0001).

Reglas estrictas:
1. Ignorá renglones de cuaderno, fechas, direcciones, nombres, precios u otro texto irrelevante.
2. Eliminá espacios, guiones y puntos del código.
3. En los bloques que deben ser estrictamente numéricos (por ejemplo los dígitos centrales de un S10), no confundas el cero "0" con la letra "O", ni el "1" con "I" o "l".
4. Si no hay ningún código de seguimiento legible en la imagen, devolvé null.

Respondé EXCLUSIVAMENTE con un JSON válido y nada más, con esta forma exacta:
{"code":"CODIGO_EN_MAYUSCULAS_SIN_ESPACIOS"} o {"code":null}`;

async function fetchWithTimeout(url, options, timeoutMs = FETCH_TIMEOUT_MS) {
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

function cleanExtractedCode(rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return null;

  let cleaned = rawCode.replace(/[\s.-]+/g, '').toUpperCase();
  if (!cleaned || cleaned === 'NULL' || cleaned === 'NONE') return null;

  const s10Candidate = cleaned.match(/^([A-Z]{2})([0-9OI]{5,9})([A-Z]{2})?$/);
  if (s10Candidate) {
    const [, prefix, middle, suffix = ''] = s10Candidate;
    const fixedDigits = middle.replace(/O/g, '0').replace(/I/g, '1');
    cleaned = `${prefix}${fixedDigits}${suffix}`;
  }

  if (!/^[A-Z0-9]{6,30}$/.test(cleaned)) {
    return null;
  }

  return cleaned;
}

function parseModelResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;

  const trimmed = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'code')) {
      return cleanExtractedCode(parsed.code);
    }
  } catch {
    // Continúa a extractores de respaldo
  }

  const jsonFieldMatch = trimmed.match(/"code"\s*:\s*"([^"]+)"/i);
  if (jsonFieldMatch) {
    return cleanExtractedCode(jsonFieldMatch[1]);
  }
  if (/"code"\s*:\s*null/i.test(trimmed)) {
    return null;
  }

  const normalized = trimmed.toUpperCase();
  const s10Plain = normalized.match(/\b([A-Z]{2}[\s-]?[0-9OI]{5,9}[\s-]?(?:[A-Z]{2})?)\b/);
  if (s10Plain) {
    return cleanExtractedCode(s10Plain[1]);
  }

  const ecommercePlain = normalized.match(/\b([A-Z0-9]{12,25})\b/);
  if (ecommercePlain && /\d{4,}/.test(ecommercePlain[1])) {
    return cleanExtractedCode(ecommercePlain[1]);
  }

  return null;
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

function parseGeminiVersion(name) {
  const m = name.toLowerCase().match(/gemini-(\d+)(?:\.(\d+))?/);
  if (!m) return { major: 0, minor: 0 };
  return { major: Number(m[1]), minor: m[2] ? Number(m[2]) : 0 };
}

function scoreGeminiModel(name) {
  const lower = name.toLowerCase();
  const { major, minor } = parseGeminiVersion(lower);
  let score = major * 1000 + minor * 100;
  if (lower.includes('flash-lite')) score += 35; // Prioriza respuesta rápida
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
      FETCH_TIMEOUT_MS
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

  // 1) Modelo flash-lite o flash más reciente (3.x)
  const latest3x = allModels.find((m) => parseGeminiVersion(m).major >= 3 && !picked.includes(m));
  if (latest3x && picked.length < 2) {
    picked.push(latest3x);
  }

  // 2) Fallback de generación anterior (2.5-flash o 2.5-flash-lite)
  const fallback25 = allModels.find(
    (m) =>
      (m.toLowerCase().includes('2.5-flash') || m.toLowerCase().includes('flash-latest')) &&
      !picked.includes(m)
  );
  if (fallback25 && picked.length < 2) {
    picked.push(fallback25);
  }

  // Completar hasta 2 si no había 3.x o 2.5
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
    FETCH_TIMEOUT_MS
  );
}

async function callSingleGeminiModel(model, apiKey, base64Data, mimeType) {
  const shortName = model.replace(/^gemini-/, '');
  try {
    let res = await postGeminiModel(model, apiKey, base64Data, mimeType, true);

    // Si el modelo devuelve HTTP 400 rechazando thinkingConfig, reintentar 1 vez sin ese campo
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
      FETCH_TIMEOUT_MS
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

async function callSingleGroqModel(model, apiKey, base64Data, mimeType) {
  try {
    const res = await fetchWithTimeout(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 120,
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
        }),
      },
      FETCH_TIMEOUT_MS
    );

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

async function runGroqOcr(apiKey, base64Data, mimeType) {
  const candidates = [];

  if (cachedGroqWorkingModel) {
    candidates.push(cachedGroqWorkingModel);
  }

  const discovery = await discoverGroqVisionModels(apiKey);
  if (!discovery.ok && candidates.length === 0) {
    return { ok: false, detail: `Groq[${discovery.detail}]` };
  }

  for (const m of discovery.models || []) {
    if (!candidates.includes(m)) candidates.push(m);
    if (candidates.length >= 2) break;
  }

  if (candidates.length === 0) {
    const sample = (discovery.allIds || []).slice(0, 6).join(', ');
    return {
      ok: false,
      detail: sample
        ? `Groq[sin visión activos; disponibles: ${sample}]`
        : 'Groq[sin modelos activos en esta cuenta]',
    };
  }

  const attempts = [];
  let firstReason = '';

  for (const model of candidates.slice(0, 2)) {
    const res = await callSingleGroqModel(model, apiKey, base64Data, mimeType);
    if (res.ok) {
      return res;
    }

    if (cachedGroqWorkingModel === model) {
      cachedGroqWorkingModel = null;
    }

    attempts.push(res.shortDetail);
    if (!firstReason && res.reason) firstReason = res.reason;
    if (res.status === 401 || res.status === 403) break;
  }

  const summary = attempts.join(', ');
  const detail = firstReason
    ? `Groq[${summary} - ${firstReason.slice(0, 90)}]`
    : `Groq[${summary}]`;

  return { ok: false, detail };
}

export async function onRequestPost(context) {
  const geminiKey = String(context.env?.GEMINI_API_KEY || '').trim();
  const groqKey = String(context.env?.GROQ_API_KEY || '').trim();

  if (!geminiKey && !groqKey) {
    return Response.json(
      {
        ok: false,
        code: 'OCR_NOT_CONFIGURED',
        error: 'Falta configurar la clave de visión en Cloudflare.',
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
      { status: 400 }
    );
  }

  const rawBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  const base64Data = rawBase64
    .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
    .replace(/\s+/g, '');
  const mimeType = ALLOWED_MIME_TYPES.has(body?.mimeType) ? body.mimeType : 'image/jpeg';

  if (!base64Data) {
    return Response.json(
      { ok: false, code: 'INVALID_IMAGE', error: 'No se recibió una imagen válida.' },
      { status: 400 }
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
      { status: 413 }
    );
  }

  const geminiAttempts = [];
  let geminiFirstReason = '';
  let geminiCandidates = [];
  let geminiKeyBlocked = false;
  let groqDetail = '';
  let providerResult = null;

  // 1) Primer candidato rápido de Gemini
  if (geminiKey) {
    const discovery = await discoverGeminiModels(geminiKey);
    if (discovery.ok) {
      geminiCandidates = pickTwoGeminiCandidates(discovery.models);
    } else if (cachedGeminiWorkingModel) {
      geminiCandidates = [cachedGeminiWorkingModel];
    } else {
      geminiAttempts.push(discovery.detail);
      if (discovery.status === 401 || discovery.status === 403) {
        geminiKeyBlocked = true;
      }
    }

    if (geminiCandidates.length > 0) {
      const firstModel = geminiCandidates[0];
      const res1 = await callSingleGeminiModel(firstModel, geminiKey, base64Data, mimeType);
      if (res1.ok) {
        providerResult = res1;
      } else {
        if (cachedGeminiWorkingModel === firstModel) cachedGeminiWorkingModel = null;
        geminiAttempts.push(res1.shortDetail);
        if (res1.reason) geminiFirstReason = res1.reason;
        if (res1.status === 401 || res1.status === 403) geminiKeyBlocked = true;
      }
    }
  }

  // 2) Orden ágil: si falla el 1er candidato de Gemini, pasar enseguida a Groq (Qwen 3.8 27B / visión)
  if (!providerResult && groqKey) {
    const groqRes = await runGroqOcr(groqKey, base64Data, mimeType);
    if (groqRes.ok) {
      providerResult = groqRes;
    } else if (groqRes.detail) {
      groqDetail = groqRes.detail;
    }
  }

  // 3) Si Groq también falló (o no hay Groq), probar el 2do candidato de Gemini (generación 2.5)
  if (!providerResult && geminiKey && !geminiKeyBlocked && geminiCandidates.length > 1) {
    const secondModel = geminiCandidates[1];
    const res2 = await callSingleGeminiModel(secondModel, geminiKey, base64Data, mimeType);
    if (res2.ok) {
      providerResult = res2;
    } else {
      if (cachedGeminiWorkingModel === secondModel) cachedGeminiWorkingModel = null;
      geminiAttempts.push(res2.shortDetail);
      if (!geminiFirstReason && res2.reason) geminiFirstReason = res2.reason;
    }
  }

  if (!providerResult?.ok) {
    const parts = [];
    if (geminiKey) {
      const gSummary = geminiAttempts.join(', ') || 'sin modelos flash disponibles';
      parts.push(
        geminiFirstReason && !gSummary.includes(geminiFirstReason)
          ? `Gemini[${gSummary} - ${geminiFirstReason.slice(0, 80)}]`
          : `Gemini[${gSummary}]`
      );
    }
    if (groqDetail) {
      parts.push(groqDetail);
    }

    const combinedDetail = parts.join(' | ') || 'Error del proveedor de visión';
    console.error('[ocr] Fallo total:', combinedDetail);

    return Response.json(
      {
        ok: false,
        code: 'OCR_PROVIDER_ERROR',
        error: 'No se pudo procesar la imagen en este momento. Intentá de nuevo.',
        detail: combinedDetail,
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
