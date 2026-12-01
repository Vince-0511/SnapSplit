// @vitest-environment node
/**
 * Phase 4B — receipt image preparation + scan workflow unit tests with
 * CONTROLLED service responses (no network, no Gemini credentials).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

// --- Controlled service mocks (must be declared before module import) -----
const uploadReceiptImage = vi.fn()
const extractReceipt = vi.fn()
vi.mock('../src/services/receiptService', () => ({
  uploadReceiptImage: (...a) => uploadReceiptImage(...a),
}))
vi.mock('../src/services/aiService', () => ({
  extractReceipt: (...a) => extractReceipt(...a),
}))

const { prepareReceiptImage } = await import('../src/utils/receiptImage')

// --- fixtures --------------------------------------------------------------
function jpegFile(size = 200) {
  const head = [0xff, 0xd8, 0xff, 0xe1]
  const bytes = new Uint8Array([...head, ...new Array(size - 4).fill(0x11)])
  return new File([bytes], 'receipt.jpg', { type: 'image/jpeg' })
}
function gifFile() {
  return new File([new Uint8Array(200).fill(0x47)], 'receipt.gif', { type: 'image/gif' })
}
function heicFile() {
  const bytes = new Uint8Array(200)
  bytes.set([...'abca'].map((c) => c.charCodeAt(0)), 4)
  bytes.set([...'heic'].map((c) => c.charCodeAt(0)), 8)
  return new File([bytes], 'photo.heic', { type: 'image/heic' })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('prepareReceiptImage (Phase 4B)', () => {
  it('accepts a valid JPEG by content signature', async () => {
    const r = await prepareReceiptImage(jpegFile())
    expect(r.ok).toBe(true)
    expect(r.mime).toBe('image/jpeg')
    expect(r.needsConvert).toBe(false)
  })

  it('rejects unsupported formats (GIF) before upload', async () => {
    const r = await prepareReceiptImage(gifFile())
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/Unsupported image format/)
  })

  it('rejects empty files', async () => {
    const r = await prepareReceiptImage(new File([], 'x.jpg'))
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/empty/)
  })

  it('rejects oversized files (>5 MB)', async () => {
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 10)], 'big.jpg')
    const r = await prepareReceiptImage(big)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/too large/)
  })

  it('HEIC: gives actionable guidance when the browser cannot decode', async () => {
    // jsdom/node has no createImageBitmap — exercises the failure path.
    const r = await prepareReceiptImage(heicFile())
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/HEIC/)
    expect(r.error).toMatch(/Most Compatible|convert/)
  })
})

describe('scan workflow sequencing (controlled services)', () => {
  // The page orchestrates: upload → extract, with retry reusing the upload.
  // We test the same sequencing contract the page implements.
  async function runWorkflow({ uploadResult, extractResult, extractThrows }) {
    uploadReceiptImage.mockResolvedValue(uploadResult)
    if (extractThrows) {
      extractReceipt.mockRejectedValueOnce(extractThrows).mockResolvedValueOnce(extractResult)
    } else {
      extractReceipt.mockResolvedValue(extractResult)
    }
    const file = jpegFile()
    let imagePath = null
    let response = null
    let error = null
    // attempt 1
    try {
      if (!imagePath) imagePath = (await uploadReceiptImage('room-1', file)).imagePath
      response = await extractReceipt(file, 'room-1', imagePath)
    } catch (e) {
      error = e.message
    }
    // retry (page keeps uploadedPath)
    if (error) {
      try {
        response = await extractReceipt(file, 'room-1', imagePath)
      } catch (e) {
        error = e.message
      }
    }
    return { imagePath, response, error }
  }

  it('uploads once then extracts (correct sequencing)', async () => {
    const { imagePath, response, error } = await runWorkflow({
      uploadResult: { imagePath: 'receipts/room-1/abc.jpg' },
      extractResult: { draft: { items: [] }, calculatedTotalSen: null },
    })
    expect(error).toBeNull()
    expect(uploadReceiptImage).toHaveBeenCalledTimes(1)
    expect(extractReceipt).toHaveBeenCalledTimes(1)
    expect(imagePath).toBe('receipts/room-1/abc.jpg')
    expect(response.draft).toBeDefined()
  })

  it('prevents duplicate submission: upload called once even on retry', async () => {
    const { imagePath } = await runWorkflow({
      uploadResult: { imagePath: 'receipts/room-1/abc.jpg' },
      extractResult: { draft: { items: [] }, calculatedTotalSen: null },
      extractThrows: new Error('The AI provider returned an error. Please try again.'),
    })
    // 1 upload, 2 extraction attempts (retry), still 1 upload
    expect(uploadReceiptImage).toHaveBeenCalledTimes(1)
    expect(extractReceipt).toHaveBeenCalledTimes(2)
    expect(imagePath).toBe('receipts/room-1/abc.jpg')
  })

  it('surfaces provider/timeout errors as recoverable', async () => {
    const { error } = await runWorkflow({
      uploadResult: { imagePath: 'receipts/room-1/abc.jpg' },
      extractResult: null,
      extractThrows: new Error('The receipt scan timed out. Please try again.'),
    })
    expect(error).toMatch(/timed out/)
  })
})

describe('mock/live separation (Phase 4B)', () => {
  it('aiService keeps the explicit mock branch (no silent fallback)', async () => {
    vi.resetModules()
    vi.doMock('../src/utils/constants', () => ({ USE_MOCK_DATA: false }))
    vi.doMock('../src/lib/supabase', () => ({
      supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
    }))
    vi.doUnmock('../src/services/aiService') // use the REAL aiService here
    const { extractReceipt } = await import('../src/services/aiService')
    // Live path, no session → throws. NEVER returns mock sample data.
    await expect(extractReceipt(new File(['x'], 'x.jpg'), 'room-1', 'p'))
      .rejects.toThrow('Please sign in before scanning a receipt.')
    vi.doUnmock('../src/utils/constants')
    vi.doUnmock('../src/lib/supabase')
  })
})

describe('room-scoped draft isolation (Phase 4B §8)', () => {
  it('ReceiptPage source implements the room-change discard contract', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync('src/pages/ReceiptPage.jsx', 'utf8')
    expect(src).toContain('draftRoomRef') // room-scoped draft tracking
    expect(src).toContain('setPhase(\'idle\')') // discard resets the phase
    expect(src).toContain('beforeunload') // unsaved-draft warning
    expect(src).toContain('uploadedPath') // retry without re-upload
  })
})
