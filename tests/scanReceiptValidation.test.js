// @vitest-environment node
/**
 * Edge Function pure-logic regression tests (Phase 4A rev 2, C01–C09/C12).
 * The validation module is esbuild-transpiled at test time so the exact
 * shipping code is exercised. Categories:
 *   - Pure-logic tests (this file).
 *   - Controlled handler/provider tests: see scanReceiptDeps.test.js.
 *   - SQL tests: prepared, not executed (00009).
 *   - Deployed integration tests: not yet executed.
 */
import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const source = readFileSync('supabase/functions/scan-receipt/validation.ts', 'utf8')
const tmpDir = mkdtempSync(join(tmpdir(), 'scan-receipt-'))
const outFile = join(tmpDir, 'validation.mjs')
const { outputFiles } = await build({
  stdin: { contents: source, resolveDir: 'supabase/functions/scan-receipt', loader: 'ts' },
  bundle: true,
  format: 'esm',
  write: false,
})
writeFileSync(outFile, outputFiles[0].text)
const v = await import(pathToFileURL(outFile).href)

// --- helpers -------------------------------------------------------------
/** Valid minimal JPEG: SOI + APP1 header padded to >64 bytes. */
function jpegBytes(size = 100) {
  const head = [0xff, 0xd8, 0xff, 0xe1]
  return new Uint8Array([...head, ...new Array(size - head.length).fill(0x11)])
}
function pngBytes(size = 100) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdr = [0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]
  return new Uint8Array([...sig, ...ihdr, ...new Array(size - 16).fill(0x00)])
}
function webpBytes(size = 100) {
  const riff = [...'RIFF'].map((c) => c.charCodeAt(0))
  const webp = [...'WEBP'].map((c) => c.charCodeAt(0))
  const body = new Array(size - 12).fill(0x11)
  const sizeLE = [size - 8, 0, 0, 0]
  return new Uint8Array([...riff, ...sizeLE, ...webp, ...body])
}
const ROOM = '9e1ee2a2-1111-4111-8111-111111111111'
const FILE_ID = '0f1ee2a2-2222-4222-8222-222222222222'

// ---------------------------------------------------------------------------
// C01: chunked base64
// ---------------------------------------------------------------------------
describe('bytesToBase64 (C01)', () => {
  it('round-trips small byte arrays', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
    const decoded = Uint8Array.from(atob(v.bytesToBase64(bytes)), (c) => c.charCodeAt(0))
    expect([...decoded]).toEqual([...bytes])
  })

  it('round-trips arrays larger than the 32k chunk size', () => {
    const bytes = new Uint8Array(100_000)
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 256
    const decoded = Uint8Array.from(atob(v.bytesToBase64(bytes)), (c) => c.charCodeAt(0))
    expect(decoded.length).toBe(bytes.length)
    expect(decoded[0]).toBe(0)
    expect(decoded[99_999]).toBe(99_999 % 256)
  })

  it('round-trips an array approaching the 5 MB limit without throwing', () => {
    // 5 MB spread — String.fromCharCode spread of this size would throw.
    const bytes = new Uint8Array(5 * 1024 * 1024 - 1)
    for (let i = 0; i < bytes.length; i += 4096) bytes[i] = (i / 4096) % 256
    const encoded = v.bytesToBase64(bytes) // must not throw
    const decoded = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
    expect(decoded.length).toBe(bytes.length)
    expect(decoded[bytes.length - 1]).toBe(bytes[bytes.length - 1])
  })
})

// ---------------------------------------------------------------------------
// C08: image validation
// ---------------------------------------------------------------------------
describe('validateImage (C08)', () => {
  it('accepts JPEG/PNG/WebP with structural checks', () => {
    expect(v.validateImage(jpegBytes())).toMatchObject({ ok: true, mime: 'image/jpeg' })
    expect(v.validateImage(pngBytes())).toMatchObject({ ok: true, mime: 'image/png' })
    expect(v.validateImage(webpBytes())).toMatchObject({ ok: true, mime: 'image/webp' })
  })

  it('rejects unsupported types by content', () => {
    expect(v.validateImage(new Uint8Array(100).fill(0x47)).ok).toBe(false) // 'G'
  })

  it('rejects empty, tiny and oversized files', () => {
    expect(v.validateImage(new Uint8Array([])).ok).toBe(false)
    expect(v.validateImage(new Uint8Array(32).fill(0x11)).ok).toBe(false) // <64 bytes
    const big = new Uint8Array(v.MAX_IMAGE_BYTES + 1)
    big[0] = 0xff
    big[1] = 0xd8
    expect(v.validateImage(big).ok).toBe(false)
  })

  it('rejects PNG with wrong chunk after signature', () => {
    const bad = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(56).fill(0x00)]
    expect(v.validateImage(new Uint8Array(bad)).ok).toBe(false)
  })

  it('rejects RIFF non-WebP and truncated WebP (B07 corrected semantics)', () => {
    const wave = [...'RIFFWAVE'].map((c) => c.charCodeAt(0))
    expect(v.validateImage(new Uint8Array([...wave, ...new Array(58).fill(0x00)])).ok).toBe(false)
    // Genuinely truncated: DECLARED RIFF size (500) exceeds actual bytes (100).
    const truncated = webpBytes(100)
    truncated.set([500 - 8, 0, 0, 0], 4) // declares 492 bytes after header; only 92 exist
    expect(v.validateImage(truncated).ok).toBe(false)
  })

  it('B07: tolerates trailing bytes beyond the declared RIFF size', () => {
    // Declared size smaller than actual file — common in the wild; accepted.
    const padded = webpBytes(120)
    padded.set([90, 0, 0, 0], 4) // declares 90 after header; 112 available
    expect(v.validateImage(padded).ok).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// C03: bearer extraction; C07: strict path
// ---------------------------------------------------------------------------
describe('extractBearerToken (C03)', () => {
  const JWT = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.sig'
  it('accepts a well-formed three-part Bearer token', () => {
    expect(v.extractBearerToken(`Bearer ${JWT}`)).toBe(JWT)
    expect(v.extractBearerToken(`bearer   ${JWT}`)).toBe(JWT)
  })
  it('rejects missing/malformed headers', () => {
    expect(v.extractBearerToken(null)).toBeNull()
    expect(v.extractBearerToken('Bearer')).toBeNull()
    expect(v.extractBearerToken('Bearer abc')).toBeNull() // not a JWT shape
    expect(v.extractBearerToken(`Basic ${JWT}`)).toBeNull()
    expect(v.extractBearerToken(`Bearer ${JWT}.extra`)).toBeNull()
  })
})

describe('parseScanRequest (C07 strict path)', () => {
  it('accepts the canonical path', () => {
    const r = v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}.jpg` })
    expect(r.ok).toBe(true)
  })

  it('requires the literal receipts bucket segment', () => {
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `bucket/${ROOM}/${FILE_ID}.jpg` }).ok).toBe(false)
  })

  it('rejects cross-room paths', () => {
    const other = '9e1ee2a2-9999-4999-8999-999999999999'
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${other}/${FILE_ID}.jpg` }).ok).toBe(false)
  })

  it('allows only jpg/jpeg/png/webp extensions', () => {
    for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
      expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}.${ext}` }).ok).toBe(true)
    }
    for (const bad of ['gif', 'txt', 'exe', 'JP%20G', '']) {
      expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}.${bad}` }).ok).toBe(false)
    }
  })

  it('rejects no-extension, double-dot and uppercase-name paths', () => {
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}` }).ok).toBe(false)
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}.jpg.png` }).ok).toBe(false)
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/NOTAUUID.jpg` }).ok).toBe(false)
  })

  it('rejects URLs, traversal, encodings, query strings and fragments', () => {
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: 'https://evil.example/r.jpg' }).ok).toBe(false)
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/../secret.jpg` }).ok).toBe(false)
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}%2Ejpg` }).ok).toBe(false)
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}.jpg?x=1` }).ok).toBe(false)
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}.jpg#frag` }).ok).toBe(false)
  })

  it('rejects malformed room ids and oversized paths', () => {
    expect(v.parseScanRequest({ roomId: 'not-a-uuid', imagePath: `receipts/${ROOM}/${FILE_ID}.jpg` }).ok).toBe(false)
    expect(v.parseScanRequest({ roomId: ROOM, imagePath: `receipts/${ROOM}/${FILE_ID}.${'a'.repeat(300)}` }).ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Gemini output validation (C05/C06/C12)
// ---------------------------------------------------------------------------
const validOutput = {
  merchantName: 'Warung Nasi Kukus Corner',
  currency: 'MYR',
  items: [{ name: 'Chicken Chop', quantity: 1, unitPriceSen: 1800, lineTotalSen: 1800 }],
  subtotalSen: 1800,
  taxSen: 0,
  serviceChargeSen: 180,
  discountSen: 0,
  roundingAdjustmentSen: 0,
  totalSen: 1980,
  warnings: [],
}

describe('validateGeminiOutput (C05/C06/C12)', () => {
  it('accepts a valid structured extraction', () => {
    const r = v.validateGeminiOutput(validOutput)
    expect(r.ok).toBe(true)
    expect(r.draft.totalSen).toBe(1980)
  })

  it('keeps null for unknown values (never invents zeros)', () => {
    const r = v.validateGeminiOutput({ ...validOutput, taxSen: null, totalSen: null })
    expect(r.ok).toBe(true)
    expect(r.draft.taxSen).toBeNull()
    expect(r.draft.totalSen).toBeNull()
  })

  it('rejects non-MYR currency instead of relabeling (C12)', () => {
    const r = v.validateGeminiOutput({ ...validOutput, currency: 'SGD' })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/Unsupported currency \(SGD\)/)
    expect(v.validateGeminiOutput({ ...validOutput, currency: null }).ok).toBe(false)
  })

  it('C05: zero quantity is INVALID, positive quantity accepted', () => {
    const r = v.validateGeminiOutput({
      ...validOutput,
      items: [{ name: 'Rice', quantity: 0, unitPriceSen: 100, lineTotalSen: 0 }],
    })
    expect(r.ok).toBe(true)
    expect(r.draft.items[0].quantity).toBeNull() // zero → invalid → null
    expect(r.draft.warnings.join(' ')).toMatch(/invalid quantity/)
    const ok = v.validateGeminiOutput({ ...validOutput, items: [{ name: 'Rice', quantity: 3, unitPriceSen: 100, lineTotalSen: 300 }] })
    expect(ok.draft.items[0].quantity).toBe(3)
  })

  it('C05: quantities above the documented maximum are rejected', () => {
    const r = v.validateGeminiOutput({
      ...validOutput,
      items: [{ name: 'Bulk', quantity: 1001, unitPriceSen: 1, lineTotalSen: 1001 }],
    })
    expect(r.ok).toBe(true)
    expect(r.draft.items[0].quantity).toBeNull()
  })

  it('C06: preserves independently valid fields with field-specific warnings', () => {
    const r = v.validateGeminiOutput({
      ...validOutput,
      items: [{ name: 'Mixed', quantity: 0.5, unitPriceSen: 900, lineTotalSen: 450 }],
    })
    expect(r.ok).toBe(true)
    // quantity invalid → null, but unit price and line total PRESERVED
    expect(r.draft.items[0]).toEqual({ name: 'Mixed', quantity: null, unitPriceSen: 900, lineTotalSen: 450 })
    expect(r.draft.warnings.join(' ')).toMatch(/invalid quantity/)
    const r2 = v.validateGeminiOutput({
      ...validOutput,
      items: [{ name: 'Mixed2', quantity: 2, unitPriceSen: 'lots', lineTotalSen: 500 }],
    })
    expect(r2.draft.items[0]).toEqual({ name: 'Mixed2', quantity: 2, unitPriceSen: null, lineTotalSen: 500 })
    expect(r2.draft.warnings.join(' ')).toMatch(/invalid unit price/)
  })

  it('rejects negative values where prohibited and allows signed rounding', () => {
    expect(v.validateGeminiOutput({ ...validOutput, subtotalSen: -5 }).ok).toBe(false)
    const r = v.validateGeminiOutput({ ...validOutput, roundingAdjustmentSen: -2 })
    expect(r.ok).toBe(true)
    expect(r.draft.roundingAdjustmentSen).toBe(-2)
  })

  it('rejects unsafe integers', () => {
    expect(v.validateGeminiOutput({ ...validOutput, subtotalSen: 9_000_000_000 }).ok).toBe(false)
  })

  it('warns on empty item lists rather than failing (manual-entry recovery)', () => {
    const r = v.validateGeminiOutput({ ...validOutput, items: [] })
    expect(r.ok).toBe(true)
    expect(r.draft.warnings.join(' ')).toMatch(/No readable items/)
  })

  it('counts dropped lines and truncated lists explicitly (C12)', () => {
    const r = v.validateGeminiOutput({
      ...validOutput,
      items: [validOutput.items[0], { name: '', quantity: 1 }, 'junk', 42],
    })
    expect(r.ok).toBe(true)
    expect(r.draft.items).toHaveLength(1)
    expect(r.draft.warnings.join(' ')).toMatch(/3 receipt line\(s\)/)
    const r2 = v.validateGeminiOutput({
      ...validOutput,
      items: Array.from({ length: 105 }, (_, i) => ({ name: `Item ${i}`, quantity: 1, unitPriceSen: 1, lineTotalSen: 1 })),
    })
    expect(r2.draft.warnings.join(' ')).toMatch(/more than 100 lines/)
  })
})

// ---------------------------------------------------------------------------
// Reconciliation (C09)
// ---------------------------------------------------------------------------
describe('reconcile (C09)', () => {
  it('calculates the total and stays silent on a perfect receipt', () => {
    const r = v.reconcile(v.validateGeminiOutput(validOutput).draft)
    expect(r.calculatedTotalSen).toBe(1980)
    expect(r.warnings).toHaveLength(0)
  })

  it('warns when printed total differs from calculated (never adjusts)', () => {
    const draft = v.validateGeminiOutput({ ...validOutput, totalSen: 2100 }).draft
    const r = v.reconcile(draft)
    expect(r.warnings.join(' ')).toMatch(/does not match/)
    expect(r.calculatedTotalSen).toBe(1980)
  })

  it('C09: negative calculated total is NOT formatted as RM and NOT compared', () => {
    const draft = v.validateGeminiOutput({
      ...validOutput,
      discountSen: 5000, // forces subtotal + charges − discount < 0
      totalSen: 1980,
    }).draft
    const r = v.reconcile(draft)
    expect(r.calculatedTotalSen).toBeNull()
    expect(r.warnings.join(' ')).toMatch(/negative total/)
    expect(r.warnings.join(' ')).not.toMatch(/RM0\.00/)
    expect(r.warnings.join(' ')).not.toMatch(/does not match/)
  })

  it('warns when item lines do not sum to the subtotal', () => {
    const draft = v.validateGeminiOutput({ ...validOutput, subtotalSen: 2500 }).draft
    expect(v.reconcile(draft).warnings.join(' ')).toMatch(/Item lines sum/)
  })

  it('applies discounts additively (discountSen >= 0, subtracted)', () => {
    const draft = v.validateGeminiOutput({ ...validOutput, discountSen: 100, totalSen: 1880 }).draft
    expect(v.reconcile(draft).calculatedTotalSen).toBe(1880)
  })

  it('handles signed rounding adjustments', () => {
    const draft = v.validateGeminiOutput({ ...validOutput, roundingAdjustmentSen: -2, totalSen: 1978 }).draft
    const r = v.reconcile(draft)
    expect(r.calculatedTotalSen).toBe(1978)
    expect(r.warnings).toHaveLength(0)
  })

  it('warns per-field for unknown amounts (C09)', () => {
    const draft = v.validateGeminiOutput({ ...validOutput, taxSen: null, serviceChargeSen: null }).draft
    const r = v.reconcile(draft)
    expect(r.calculatedTotalSen).toBeNull()
    expect(r.warnings.join(' ')).toMatch(/The tax was not readable/)
    expect(r.warnings.join(' ')).toMatch(/The service charge was not readable/)
  })

  it('C09: warns for missing unit prices and line totals per item', () => {
    const draft = v.validateGeminiOutput({
      ...validOutput,
      items: [{ name: 'Mystery', quantity: 1, unitPriceSen: null, lineTotalSen: null }],
    }).draft
    const warnings = v.reconcile(draft).warnings.join(' ')
    expect(warnings).toMatch(/unit price was unreadable/)
    expect(warnings).toMatch(/line total was unreadable/)
  })

  it('flags quantity × unit-price mismatches without forcing changes', () => {
    const draft = v.validateGeminiOutput({
      ...validOutput,
      items: [{ name: 'Discounted Set', quantity: 2, unitPriceSen: 1000, lineTotalSen: 1500 }],
    }).draft
    expect(v.reconcile(draft).warnings.join(' ')).toMatch(/line discount/)
  })

  it('C05: arithmetic stays within safe integer bounds', () => {
    const draft = v.validateGeminiOutput({
      ...validOutput,
      items: [{ name: 'Huge', quantity: 1000, unitPriceSen: 2_000_000_000, lineTotalSen: 2_000_000_000 }],
    }).draft
    const warnings = v.reconcile(draft).warnings.join(' ')
    // 1000 × 2e9 = 2e12 — safe, but exceeds receipt sanity: mismatch warning
    expect(warnings).toMatch(/line discount|too large/)
  })
})
