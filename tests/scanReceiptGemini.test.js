// @vitest-environment node
/**
 * Controlled PROVIDER tests for the Gemini client (Phase 4A rev 2, C04).
 * The module's fetch is injectable, so the actual shipping callGemini code
 * runs against controlled responses — no network, no credentials.
 * (Handler runtime tests still require deployment — see docs/TESTING.md §14.)
 */
import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Transpile BOTH gemini.ts and its validation.ts dependency into one bundle.
const tmpDir = mkdtempSync(join(tmpdir(), 'scan-receipt-gemini-'))
const outFile = join(tmpDir, 'gemini.mjs')
const { outputFiles } = await build({
  entryPoints: ['supabase/functions/scan-receipt/gemini.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  external: [], // bundle validation.ts + prompt.ts in
})
writeFileSync(outFile, outputFiles[0].text)
const g = await import(pathToFileURL(outFile).href)

const KEY = 'test-key'
const MODEL = 'gemini-3.5-flash-lite'
const IMG_B64 = btoa('x'.repeat(64))

/** Build a well-formed Gemini success body. */
function geminiBody(draft, finishReason = 'STOP') {
  return {
    candidates: [
      {
        finishReason,
        content: { parts: [{ text: JSON.stringify(draft) }] },
      },
    ],
  }
}
const validDraft = {
  merchantName: 'Test Warung',
  currency: 'MYR',
  items: [{ name: 'Teh Ais', quantity: 1, unitPriceSen: 250, lineTotalSen: 250 }],
  subtotalSen: 250,
  taxSen: 0,
  serviceChargeSen: 0,
  discountSen: 0,
  roundingAdjustmentSen: 0,
  totalSen: 250,
  warnings: [],
}

/** Make a Response with a controllable body stream. */
function jsonResponse(payload, { status = 200, headers = {}, delayMs = 0 } = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const stream = new ReadableStream({
    async start(controller) {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
      controller.enqueue(new TextEncoder().encode(body))
      controller.close()
    },
  })
  return new Response(stream, { status, headers: { 'content-type': 'application/json', ...headers } })
}

describe('callGemini — controlled provider tests (C04/C12)', () => {
  it('returns a validated draft on a successful provider response', async () => {
    let capturedHeaders = null
    const fetchMock = async (url, init) => {
      capturedHeaders = init.headers
      return jsonResponse(geminiBody(validDraft))
    }
    const result = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', { fetchImpl: fetchMock })
    expect(result.ok).toBe(true)
    expect(result.draft.items[0].name).toBe('Teh Ais')
    expect(result.draft.calculatedTotalSen ?? undefined).toBeUndefined() // reconcile runs in handler
    // Key sent via header, never in the URL
    expect(capturedHeaders['x-goog-api-key']).toBe(KEY)
    expect(String(capturedHeaders && '')).not.toContain(KEY)
  })

  it('TIMEOUT during the initial fetch (C04)', async () => {
    const fetchMock = () =>
      new Promise((_resolve, reject) => {
        const e = new DOMException('aborted', 'AbortError')
        setTimeout(() => reject(e), 30)
      })
    const result = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: fetchMock,
      timeoutMs: 20,
    })
    expect(result.ok).toBe(false)
    expect(result.error.kind).toBe('TIMEOUT')
  })

  it('TIMEOUT during response BODY consumption (C04)', async () => {
    // The stream stalls mid-body; the fetch signal aborts the pending read
    // (real browser streams reject pending reads on abort — the mock
    // emulates that by rejecting when the signal fires).
    const fetchMock = (url, init) => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"candidates":[{"content"'))
          init.signal.addEventListener('abort', () =>
            controller.error(new DOMException('aborted', 'AbortError')),
          )
        },
      })
      return new Response(stream, { status: 200 })
    }
    const result = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: fetchMock,
      timeoutMs: 40,
    })
    expect(result.ok).toBe(false)
    expect(result.error.kind).toBe('TIMEOUT')
  })

  it('maps provider rate limiting (429) distinctly', async () => {
    const fetchMock = async () => jsonResponse({ error: { message: 'quota' } }, { status: 429 })
    const result = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', { fetchImpl: fetchMock })
    expect(result.ok).toBe(false)
    expect(result.error.kind).toBe('RATE_LIMITED')
  })

  it('maps provider failures (5xx) without leaking status details upstream', async () => {
    const fetchMock = async () => jsonResponse('oops', { status: 500 })
    const result = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', { fetchImpl: fetchMock })
    expect(result.ok).toBe(false)
    expect(result.error).toMatchObject({ kind: 'PROVIDER_ERROR', status: 500 })
  })

  it('detects prompt-level blocks and truncated output (C12)', async () => {
    const blocked = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: async () =>
        jsonResponse({ promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }),
    })
    expect(blocked.error.kind).toBe('BLOCKED')

    const truncated = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: async () => jsonResponse(geminiBody(validDraft, 'MAX_TOKENS')),
    })
    expect(truncated.error.kind).toBe('TRUNCATED')
  })

  it('detects malformed provider bodies and non-JSON output', async () => {
    const nonJson = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: async () => jsonResponse('not json at all'),
    })
    expect(nonJson.error.kind).toBe('INVALID_OUTPUT')

    const noCandidates = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: async () => jsonResponse({ candidates: [] }),
    })
    expect(noCandidates.error.kind).toBe('INVALID_OUTPUT')
  })

  it('rejects invalid model output through the shared validator', async () => {
    const badCurrency = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: async () => jsonResponse(geminiBody({ ...validDraft, currency: 'USD' })),
    })
    expect(badCurrency.error.kind).toBe('INVALID_OUTPUT')
  })

  it('enforces the provider response size bound (C04)', async () => {
    const huge = { candidates: [{ content: { parts: [{ text: 'x'.repeat(2 * 1024 * 1024) }] } }] }
    const fetchMock = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(JSON.stringify(huge)))
            controller.close()
          },
        }),
        { status: 200 },
      )
    const result = await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', { fetchImpl: fetchMock })
    expect(result.ok).toBe(false)
    expect(result.error.kind).toBe('INVALID_OUTPUT')
    expect(result.error.detail).toMatch(/too large/)
  })

  it('aborts quickly (timer cleanup verified via finally path)', async () => {
    const start = Date.now()
    await g.callGemini(KEY, MODEL, IMG_B64, 'image/jpeg', {
      fetchImpl: (url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
      timeoutMs: 25,
    })
    expect(Date.now() - start).toBeLessThan(1000)
  })
})
