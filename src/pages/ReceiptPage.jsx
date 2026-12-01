import { useState } from 'react'
import { Camera, FileEdit, ScanLine, TriangleAlert } from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import LoadingSpinner from '../components/common/LoadingSpinner'
import { useRoom } from '../hooks/useRoom'
import { extractReceipt } from '../services/aiService'
import { formatMYR } from '../utils/currency'
import { USE_MOCK_DATA } from '../utils/constants'

/**
 * ReceiptPage — leader uploads/scans a receipt and reviews the result.
 * MOCK DEMO: "Scan receipt" runs the mock AI extraction (sample data,
 * with a visible warning). Manual entry and live scanning come in
 * Phases 3–4. Members see a read-only placeholder for now.
 */
function ReceiptPage() {
  const { isLeader } = useRoom()
  const [file, setFile] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState(null)
  const [extraction, setExtraction] = useState(null)

  function handleFileChange(event) {
    setFile(event.target.files?.[0] ?? null)
    setExtraction(null)
    setError(null)
  }

  async function handleScan() {
    if (!file) {
      setError('Choose a receipt photo first.')
      return
    }
    setScanning(true)
    setError(null)
    try {
      const result = await extractReceipt(file)
      setExtraction(result)
    } catch (scanError) {
      setError(scanError.message)
    } finally {
      setScanning(false)
    }
  }

  if (!isLeader) {
    return (
      <Card>
        <h2 className="font-semibold">Receipt</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Only the leader uploads the receipt here. You&apos;ll claim your items in the Split tab once it&apos;s published.
        </p>
      </Card>
    )
  }

  if (!USE_MOCK_DATA) {
    return (
      <Card>
        <h2 className="font-semibold">Receipt preparation</h2>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-warning">
          <TriangleAlert aria-hidden="true" className="size-4" />
          Receipt upload and AI scanning arrive in Phase 4 — this area is not
          functional in the live backend yet.
        </p>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <h2 className="font-semibold">Upload receipt</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Take a photo or upload an image (JPG, PNG, WebP, HEIC).
        </p>
        <label
          htmlFor="receipt-file"
          className="mt-3 flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line px-4 py-6 text-center text-sm text-ink-secondary hover:border-primary hover:bg-primary-soft/40"
        >
          <Camera aria-hidden="true" className="size-7 text-primary" />
          {file ? <span className="font-medium text-ink">{file.name}</span> : 'Tap to choose a receipt photo'}
          <input id="receipt-file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
            className="sr-only" onChange={handleFileChange} />
        </label>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button onClick={handleScan} loading={scanning} disabled={!file}>
            <ScanLine aria-hidden="true" className="size-4" />
            {scanning ? 'Scanning…' : 'Scan receipt'}
          </Button>
          <Button variant="secondary">
            <FileEdit aria-hidden="true" className="size-4" />
            Manual entry
          </Button>
        </div>
        {error && (
          <p role="alert" className="mt-3 flex items-center gap-1.5 text-sm text-error">
            <TriangleAlert aria-hidden="true" className="size-4" /> {error}
          </p>
        )}
      </Card>

      {scanning && <LoadingSpinner label="Reading the receipt with AI…" />}

      {extraction && (
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Review extraction</h2>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-warning">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            {extraction.warnings[0] ?? 'Check every line before publishing.'}
          </p>
          <div className="mt-3 overflow-hidden rounded-xl border border-line">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {extraction.items.map((item) => (
                  <tr key={item.name}>
                    <td className="px-3 py-2">
                      {item.name}
                      <span className="text-ink-secondary"> ×{item.quantity}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-medium">{formatMYR(item.lineTotalSen)}</td>
                  </tr>
                ))}
                <tr className="bg-page">
                  <td className="px-3 py-2 text-ink-secondary">Subtotal</td>
                  <td className="px-3 py-2 text-right">{formatMYR(extraction.subtotalSen)}</td>
                </tr>
                <tr className="bg-page">
                  <td className="px-3 py-2 text-ink-secondary">Service charge</td>
                  <td className="px-3 py-2 text-right">{formatMYR(extraction.serviceChargeSen)}</td>
                </tr>
                <tr className="bg-page font-semibold">
                  <td className="px-3 py-2">Total</td>
                  <td className="px-3 py-2 text-right">{formatMYR(extraction.totalSen)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-ink-secondary">
            Mock demo — editing, correction and publishing arrive in later phases.
          </p>
        </Card>
      )}
    </div>
  )
}

export default ReceiptPage
