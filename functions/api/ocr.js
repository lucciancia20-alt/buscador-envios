const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const REQUEST_TIMEOUT_MS = 18000;
const GEMINI_MODELS = [
  'gemini-3.0-flash',
  'gemini-flash-latest',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
];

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

function cleanExtractedCode(rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return null;

  let cleaned = rawCode.replace(/[\s.-]+/g, '').toUpperCase();
  if (!cleaned || cleaned === 'NULL' || cleaned === 'NONE') return null;

  // Corrección conservadora de O/I en bloque numérico de códigos S10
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

  // 1) JSON directo
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'code')) {
      return cleanExtractedCode(parsed.code);
    }
  } catch {
    // Continúa a extractores de respaldo
  }

  // 2) Campo "code" dentro de texto con ruido
  const jsonFieldMatch = trimmed.match(/"code"\s*:\s*"([^"]+)"/i);
  if (jsonFieldMatch) {
    return cleanExtractedCode(jsonFieldMatch[1]);
  }
  if (/"code"\s*:\s*null/i.test(trimmed)) {
    return null;
  }

  // 3) Respaldo regex si devolvió texto plano: S10 postal o alfanumérico largo con dígitos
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

function formatProviderDetail(providerLabel, status, rawErrorBody) {
  let msg = '';
  try {
    const parsed = JSON.parse(rawErrorBody || '{}');
    msg = parsed?.error?.message || parsed?.message || '';
  } catch {
    msg = String(rawErrorBody || '').replace(/<[^>]+>/g, ' ');
  }

  // Sanitiza cualquier posible token o clave antes de exponer o loguear
  const safeMsg = msg
    .replace(/AIza[0-9A-Za-z\-_]+/g, '[REDACTED]')
    .replace(/gsk_[0-9A-Za-z\-_]+/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

  if (status === 429 && !safeMsg) {
    return `${providerLabel} 429: cuota excedida`;
  }

  return safeMsg ? `${providerLabel} ${status}: ${safeMsg}` : `${providerLabel} HTTP ${status}`;
}

async function callSingleGeminiModel(model, apiKey, base64Data, mimeType) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(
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
          generationConfig: {
            temperature: 0,
          },
        }),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const detail = formatProviderDetail(model, res.status, errBody);
      console.error('[ocr]', detail);
      return { ok: false, model, status: res.status, detail };
    }

    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const text = parts
      .filter((part) => !part?.thought && typeof part?.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim();

    return { ok: true, model, code: parseModelResponse(text) };
  } catch (err) {
    const detail =
      err.name === 'AbortError'
        ? `${model}: tiempo de espera agotado`
        : `${model}: ${err.message}`;
    console.error('[ocr]', detail);
    return { ok: false, model, status: 0, detail };
  } finally {
    clearTimeout(timeout);
  }
}

async function callGeminiCascade(apiKey, base64Data, mimeType) {
  const summaryParts = [];
  let firstDetail = '';

  for (const model of GEMINI_MODELS) {
    const res = await callSingleGeminiModel(model, apiKey, base64Data, mimeType);
    if (res.ok) {
      return res;
    }

    const shortName = model.replace(/^gemini-/, '');
    summaryParts.push(`${shortName}:${res.status || 'ERR'}`);
    if (!firstDetail && res.detail) {
      firstDetail = res.detail;
    }

    // Si la clave misma es rechazada (401/403), no tiene sentido reintentar otros modelos
    if (res.status === 401 || res.status === 403) {
      break;
    }
  }

  const compactSummary = summaryParts.join(' | ');
  const combinedDetail =
    summaryParts.length > 1
      ? `${compactSummary} (${firstDetail.slice(0, 120)})`
      : firstDetail || compactSummary || 'Gemini: sin respuesta';

  return {
    ok: false,
    detail: combinedDetail,
  };
}

async function callGroqVision(apiKey, base64Data, mimeType) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'meta-llama/llama-4-scout-17b-16e-instruct',
        temperature: 0,
        response_format: { type: 'json_object' },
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
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const detail = formatProviderDetail('Groq', res.status, errBody);
      console.error('[ocr]', detail);
      return { ok: false, status: res.status, detail };
    }

    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content || '';
    return { ok: true, code: parseModelResponse(text) };
  } catch (err) {
    const detail =
      err.name === 'AbortError' ? 'Groq: tiempo de espera agotado' : `Groq: ${err.message}`;
    console.error('[ocr]', detail);
    return { ok: false, status: 0, detail };
  } finally {
    clearTimeout(timeout);
  }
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

  let providerResult = null;

  if (geminiKey) {
    providerResult = await callGeminiCascade(geminiKey, base64Data, mimeType);
    if (!providerResult.ok && groqKey) {
      providerResult = await callGroqVision(groqKey, base64Data, mimeType);
    }
  } else if (groqKey) {
    providerResult = await callGroqVision(groqKey, base64Data, mimeType);
  }

  if (!providerResult?.ok) {
    return Response.json(
      {
        ok: false,
        code: 'OCR_PROVIDER_ERROR',
        error: 'No se pudo procesar la imagen en este momento. Intentá de nuevo.',
        detail: providerResult?.detail || 'Error del proveedor de visión',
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
