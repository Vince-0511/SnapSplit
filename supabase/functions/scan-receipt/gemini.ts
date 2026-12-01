/**
 * gemini.ts — the only module that talks to the Gemini API.
 * Called exclusively from the scan-receipt Edge Function with the server-side
 * GEMINI_API_KEY (Supabase Secret). Never imported by frontend code.
 */

import { EXTRACTION_PROMPT, GENERATION_CONFIG } from './prompt.ts'
import { ReceiptDraft, validateGeminiOutput } from './validation.ts'

const GEMINI_TIMEOUT_MS = 30_000

export interface GeminiCallResult {
  ok: true
  draft: ReceiptDraft
}

export type GeminiCallError =
  | { kind: 'MISSING_CONFIG' }
  | { kind: 'PROVIDER_ERROR'; status: number } // sanitized upstream
  | { kind: 'TIMEOUT' }
  | { kind: 'RATE_LIMITED' }
  | { kind: 'BLOCKED' }
  | { kind: 'TRUNCATED' }
  | { kind: 'INVALID_OUTPUT'; detail: string }

/** Extract the JSON payload from a Gemini generateContent response body. */
export function extractJsonFromGeminiResponse(body: unknown): unknown | 'NO_CANDIDATES' {
  const b = body as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
  const parts = b?.candidates?.[0]?.content?.parts
  const text = Array.isArray(parts) ? parts.map((p) => p?.text ?? '').join('') : ''
  if (!text) return 'NO_CANDIDATES'
  // Strip accidental markdown fences even though we request JSON mime type.
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  try {
    return JSON.parse(cleaned)
  } catch {
    return 'NO_CANDIDATES'
  }
}

/**
 * Call Gemini generateContent with the receipt image (base64) using the
 * structured-output config. Returns a validated ReceiptDraft.
 */
/** C04: fetch is injectable per-call for controlled provider tests. */
function defaultFetch(...args: Parameters<typeof fetch>): ReturnType<typeof fetch> {
  return globalThis.fetch(...args)
}

export async function callGemini(
  apiKey: string,
  model: string,
  imageBase64: string,
  imageMime: string,
  testOverrides: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<GeminiCallResult | { ok: false; error: GeminiCallError }> {
  if (!apiKey || !model) return { ok: false, error: { kind: 'MISSING_CONFIG' } }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const payload = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: EXTRACTION_PROMPT },
          { inlineData: { mimeType: imageMime, data: imageBase64 } },
        ],
      },
    ],
    generationConfig: GENERATION_CONFIG,
  }

  const controller = new AbortController()
  // C04: the timer stays active through the ENTIRE response (headers AND
  // body read) and is cleaned up in finally.
  const timeout = setTimeout(() => controller.abort(), testOverrides.timeoutMs ?? GEMINI_TIMEOUT_MS)
  // C04: bound the provider response size (a receipt extraction is < 100 KB;
  // 1 MB is generous). Reads beyond this are treated as malformed output.
  const MAX_PROVIDER_BYTES = 1024 * 1024

  try {
    let response: Response
    try {
      response = await (testOverrides.fetchImpl ?? defaultFetch)(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey, // header, never in the URL or logs
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, error: { kind: 'TIMEOUT' } }
      }
      return { ok: false, error: { kind: 'PROVIDER_ERROR', status: 0 } } // network failure
    }

    if (response.status === 429) return { ok: false, error: { kind: 'RATE_LIMITED' } }
    if (!response.ok) return { ok: false, error: { kind: 'PROVIDER_ERROR', status: response.status } }

    // C04: enforce the size bound on the actual body stream.
    const declaredLength = Number(response.headers.get('content-length') ?? '0')
    if (declaredLength > MAX_PROVIDER_BYTES) {
      return { ok: false, error: { kind: 'INVALID_OUTPUT', detail: 'Provider response too large.' } }
    }
    let text = ''
    try {
      const reader = response.body?.getReader()
      if (!reader) throw new TypeError('no body')
      const chunks: Uint8Array[] = []
      let received = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > MAX_PROVIDER_BYTES) {
          controller.abort()
          return { ok: false, error: { kind: 'INVALID_OUTPUT', detail: 'Provider response too large.' } }
        }
        chunks.push(value)
      }
      const all = new Uint8Array(received)
      let offset = 0
      for (const chunk of chunks) {
        all.set(chunk, offset)
        offset += chunk.byteLength
      }
      text = new TextDecoder().decode(all)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, error: { kind: 'TIMEOUT' } }
      }
      return { ok: false, error: { kind: 'INVALID_OUTPUT', detail: 'Provider returned an unreadable body.' } }
    }

    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return { ok: false, error: { kind: 'INVALID_OUTPUT', detail: 'Provider returned non-JSON body.' } }
    }

  const b = body as {
    promptFeedback?: { blockReason?: string }
    candidates?: Array<{ finishReason?: string }>
  }
  // Blocked at prompt level OR truncated mid-generation (finishReason other
  // than STOP) — truncated JSON will fail parsing anyway, but an explicit
  // check gives a cleaner error than 'no readable content'.
  if (b?.promptFeedback?.blockReason) return { ok: false, error: { kind: 'BLOCKED' } }
  const finish = b?.candidates?.[0]?.finishReason
  if (finish && finish !== 'STOP') {
    return {
      ok: false,
      error: { kind: finish === 'MAX_TOKENS' ? 'TRUNCATED' : 'BLOCKED' },
    }
  }

  const parsed = extractJsonFromGeminiResponse(body)
  if (parsed === 'NO_CANDIDATES') {
    return { ok: false, error: { kind: 'INVALID_OUTPUT', detail: 'No readable content returned.' } }
  }

    const validated = validateGeminiOutput(parsed)
    if (!validated.ok) return { ok: false, error: { kind: 'INVALID_OUTPUT', detail: validated.error } }

    // Merge reconciliation warnings into the draft for the review screen.
    return { ok: true, draft: validated.draft }
  } finally {
    clearTimeout(timeout)
  }
}
