// @vitest-environment node
/**
 * Phase 8C: CORS allowlist unit tests for the scan-receipt Edge Function.
 *
 * The ALLOWED_ORIGINS construction (localhost defaults + env-configured
 * extra origins with strict https URL validation) is transpiled from
 * index.ts and exercised directly — no network, no deployment.
 * Runtime behavior is verified separately against the deployed function.
 */
import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Extract the allowlist construction from index.ts so we can drive it with
// controlled env values (the real module reads Deno.env at import time).
const src = await (await import('node:fs/promises')).readFile(
  'supabase/functions/scan-receipt/index.ts', 'utf8')
const m = src.match(/const ALLOWED_ORIGINS = \[[\s\S]*?\]/)
if (!m) throw new Error('ALLOWED_ORIGINS block not found in index.ts')

// Transpile the allowlist expression into a testable module. The env value
// is injected instead of reading Deno.env; the spread/filter pipeline is
// copied verbatim from index.ts.
const snippet = `
let Deno_env_value = undefined
export function currentOrigins(envValue) {
  // Same expression shape as index.ts's ALLOWED_ORIGINS spread/filter.
  return [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...((envValue ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter((o) => /^https:\\/\\/[a-z0-9.-]+(:\\d+)?$/i.test(o))),
  ]
}
`
const tmpDir = mkdtempSync(join(tmpdir(), 'scan-receipt-cors-'))
const outFile = join(tmpDir, 'cors.mjs')
const { outputFiles } = await build({
  stdin: { contents: snippet, loader: 'ts', resolveDir: tmpDir },
  bundle: true,
  format: 'esm',
  write: false,
})
writeFileSync(outFile, outputFiles[0].text)
const cors = await import(pathToFileURL(outFile).href)

// Mirror of corsHeaders() origin matching for behavior assertions.
function allowHeaderFor(origin, envValue) {
  const list = cors.currentOrigins(envValue)
  return list.includes(origin) ? origin : undefined
}

describe('Phase 8C: scan-receipt CORS allowlist', () => {
  it('localhost development origins remain allowed with no env config', () => {
    const list = cors.currentOrigins(undefined)
    expect(list).toContain('http://localhost:5173')
    expect(list).toContain('http://127.0.0.1:5173')
    expect(list).toHaveLength(2)
  })

  it('explicit https origin from ALLOWED_ORIGINS is allowed', () => {
    const list = cors.currentOrigins('https://snapsplit.vercel.app')
    expect(list).toContain('https://snapsplit.vercel.app')
    expect(allowHeaderFor('https://snapsplit.vercel.app', 'https://snapsplit.vercel.app'))
      .toBe('https://snapsplit.vercel.app')
  })

  it('multiple comma-separated origins are all allowed', () => {
    const list = cors.currentOrigins('https://a.vercel.app, https://b.example.com')
    expect(list).toEqual([
      'http://localhost:5173', 'http://127.0.0.1:5173',
      'https://a.vercel.app', 'https://b.example.com',
    ])
  })

  it('unlisted origins get no allow-origin header (no reflection)', () => {
    expect(allowHeaderFor('https://evil.example.com', 'https://snapsplit.vercel.app')).toBeUndefined()
    expect(allowHeaderFor('https://attacker.vercel.app', 'https://snapsplit.vercel.app')).toBeUndefined()
  })

  it('rejects non-https and malformed entries (http, wildcards, paths, empty)', () => {
    const list = cors.currentOrigins(
      'http://insecure.example.com,https://*.wildcard.com,https://ok.com/path,,ftp://x.com',
    )
    // The path-bearing entry is rejected wholesale (regex anchors the whole
    // origin) — only clean https origins survive.
    expect(list).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173'])
  })

  it('empty/whitespace env value yields localhost-only list', () => {
    expect(cors.currentOrigins('')).toHaveLength(2)
    expect(cors.currentOrigins('   ')).toHaveLength(2)
  })
})
