/**
 * scan-receipt — Supabase Edge Function (Phase 4A).
 *
 * POST /functions/v1/scan-receipt
 * Auth: caller's Supabase JWT (Authorization: Bearer <token>).
 * Body: { roomId: uuid, imagePath: "receipts/<roomId>/<uuid>.<ext>" }
 *
 * SECURITY MODEL:
 *  - The caller is identified ONLY from the verified JWT (never the body).
 *  - Leader authorization + room state are checked via the database using
 *    the caller's JWT (as-authenticated RLS reads), not client claims.
 *  - Storage access uses the caller's token (service credentials only for
 *    the rate-limiter write, justified below).
 *  - GEMINI_API_KEY lives in Supabase Secrets and never leaves this function.
 *
 * PRIVILEGED-CREDENTIAL JUSTIFICATION:
 *  consume_scan_quota() is invoked with the service-role key because the
 *  rate-limit table has no client grants by design; the user id passed to it
 *  comes exclusively from the verified JWT. All authorization checks happen
 *  BEFORE any privileged access and BEFORE Gemini is called.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { callGemini } from './gemini.ts'
import {
  bytesToBase64,
  extractBearerToken,
  MAX_IMAGE_BYTES,
  parseScanRequest,
  reconcile,
  validateImage,
} from './validation.ts'

// Sanitized error responses — never expose provider details or internals.
const ERRORS = {
  UNAUTHENTICATED: { status: 401, message: 'Please sign in before scanning.' },
  FORBIDDEN: { status: 403, message: 'Only the room leader can scan the receipt.' },
  BAD_ROOM: { status: 403, message: 'Room not found or receipt scanning is not available for it.' },
  BAD_REQUEST: { status: 400, message: 'Invalid request.' },
  RATE_LIMITED: { status: 429, message: 'Scan limit reached. Please wait before scanning again.' },
  INVALID_IMAGE: { status: 400, message: 'Invalid receipt image.' },
  MISSING_CONFIG: { status: 503, message: 'Receipt scanning is temporarily unavailable (missing configuration).' },
  TIMEOUT: { status: 504, message: 'The receipt scan timed out. Please try again.' },
  RATE_LIMITED_PROVIDER: { status: 429, message: 'The AI provider is busy. Please try again in a moment.' },
  PROVIDER_ERROR: { status: 502, message: 'The AI provider returned an error. Please try again.' },
  BLOCKED: { status: 422, message: 'The image could not be processed. Please try a clearer photo.' },
  INVALID_OUTPUT: { status: 422, message: 'The AI could not read this receipt reliably. Please try a clearer photo or enter items manually.' },
} as const

type ErrorKey = keyof typeof ERRORS

function errorResponse(key: ErrorKey, headers: Record<string, string>) {
  // B03: headers are REQUIRED — no default, so a missing set is a compile-time
  // style failure rather than a silent CORS omission.
  const { status, message } = ERRORS[key]
  return Response.json({ error: message }, { status, headers })
}

/** C02: sanitized top-level handler — no stack traces or internals leak. */
async function handleRequest(req: Request): Promise<Response> {
  return await serveRequest(req)
}

// Allowed room states for receipt preparation (matches room lifecycle).
const ALLOWED_ROOM_STATES = new Set(['WAITING', 'SELECTING'])

// CORS: the app's own origins only. Authentication is NOT bypassed by CORS —
// it is enforced by the JWT check on every actual request; this header set
// merely lets the browser-based frontend complete the POST.
//
// The allowlist = localhost development origins + extra origins configured
// via the ALLOWED_ORIGINS function secret (comma-separated exact origins,
// e.g. "https://snapsplit.vercel.app"). Exact-match only: no wildcards, no
// suffix matching, no arbitrary reflection — an origin not on the list
// simply gets no allow-origin header. Phase 8D: set ALLOWED_ORIGINS to the
// exact production Vercel origin once the domain is known:
//   supabase secrets set ALLOWED_ORIGINS="https://<the-vercel-domain>" --project-ref <ref>
const ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...(Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)),
]

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? ''
  const headers: Record<string, string> = {
    'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info',
    'access-control-allow-methods': 'POST, OPTIONS',
    vary: 'Origin', // caches must not share CORS responses across origins
  }
  if (ALLOWED_ORIGINS.includes(origin)) {
    headers['access-control-allow-origin'] = origin
  }
  return headers
}

// Request body ceiling (roomId + imagePath is ~200 bytes; 16 KB is generous).
const MAX_BODY_BYTES = 16 * 1024

async function serveRequest(req: Request): Promise<Response> {
  const baseHeaders = corsHeaders(req)
  try {
    return await processScan(req, baseHeaders)
  } catch (_err) {
    // C02: sanitized top-level handler — no stack traces or internals leak.
    return Response.json(
      { error: 'An unexpected error occurred. Please try again.' },
      { status: 500, headers: baseHeaders },
    )
  }
}

/** C03: enforce the body limit on ACTUAL received bytes (Content-Length is
 * optional and client-controlled). Returns null when oversized. */
async function readBoundedBody(req: Request): Promise<string | null> {
  const reader = req.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > MAX_BODY_BYTES) return null
    chunks.push(value)
  }
  const all = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    all.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(all)
}

Deno.serve((req: Request) => handleRequest(req))

async function processScan(req: Request, baseHeaders: Record<string, string>): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: baseHeaders })
  }
  if (req.method !== 'POST') {
    return Response.json(
      { error: ERRORS.BAD_REQUEST.message },
      { status: 405, headers: baseHeaders },
    )
  }

  // 1) Authenticate from the verified JWT (C03: header format validated).
  const token = extractBearerToken(req.headers.get('authorization'))
  if (!token) return errorResponse('UNAUTHENTICATED', baseHeaders)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!

  // C03: verify required environment configuration before any client work.
  if (!supabaseUrl || !anonKey) return errorResponse('MISSING_CONFIG', baseHeaders)

  // Caller-scoped client: RLS applies exactly as for the frontend.
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  })
  // Verify the JWT via the Auth server directly (no SDK session machinery).
  // GET /auth/v1/user with the caller's token returns the verified identity.
  // Bounded timeout: a stalled Auth server fails closed as unauthenticated.
  const authController = new AbortController()
  const authTimeout = setTimeout(() => authController.abort(), 10_000)
  let caller: { id: string } | null = null
  try {
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        authorization: `Bearer ${token}`,
        apikey: anonKey,
      },
      signal: authController.signal,
    })
    if (authResponse.ok) {
      const authBody = (await authResponse.json()) as { id?: string }
      if (authBody?.id) caller = { id: authBody.id }
    }
  } catch {
    caller = null // network/auth failure/timeout → unauthenticated
  } finally {
    clearTimeout(authTimeout)
  }
  if (!caller) return errorResponse('UNAUTHENTICATED', baseHeaders)

  // 2) Validate the request body.
  // C03: enforce the 16 KB limit on ACTUAL received bytes before parsing
  // (Content-Length is optional and client-controlled).
  const rawBody = await readBoundedBody(req)
  if (rawBody === null) {
    return Response.json({ error: ERRORS.BAD_REQUEST.message }, { status: 413, headers: baseHeaders })
  }
  let body: unknown
  try {
    body = JSON.parse(rawBody || '{}')
  } catch {
    return errorResponse('BAD_REQUEST', baseHeaders)
  }
  const parsed = parseScanRequest(body)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400, headers: baseHeaders })
  const { roomId, imagePath } = parsed.value

  // 3) Leader + room state authorization (via caller's RLS-scoped reads).
  const { data: room, error: roomError } = await callerClient
    .from('rooms')
    .select('id, status, leader_id')
    .eq('id', roomId)
    .maybeSingle()
  if (roomError || !room) return errorResponse('BAD_ROOM', baseHeaders)
  if (room.leader_id === null) return errorResponse('BAD_ROOM', baseHeaders)

  // C07 defense in depth: room_id condition added to the leader lookup.
  const { data: leaderRow, error: leaderError } = await callerClient
    .from('participants')
    .select('id, role')
    .eq('id', room.leader_id)
    .eq('room_id', roomId)
    .eq('auth_user_id', caller.id)
    .maybeSingle()
  if (leaderError || !leaderRow || leaderRow.role !== 'LEADER') {
    return errorResponse('FORBIDDEN', baseHeaders)
  }
  if (!ALLOWED_ROOM_STATES.has(room.status)) {
    return errorResponse('BAD_ROOM', baseHeaders)
  }

  // 4) Abuse prevention (database-backed): per-room in-flight lease FIRST
  //    (rejects duplicate concurrent scans), quota consumed immediately
  //    before the provider request (C11). Privileged client justified in the
  //    header comment; the user id comes from the verified JWT only.
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!serviceKey) return errorResponse('MISSING_CONFIG', baseHeaders)
  const serviceClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  })

  const { data: leaseToken, error: leaseError } = await serviceClient.rpc('acquire_scan_lease', {
    p_room_id: roomId,
  })
  if (leaseError) {
    // B09: classify — only the EXPECTED contention error is 'scan in
    // progress'; unexpected database failures fail closed with a sanitized
    // service error (never misrepresented as an active scan).
    if (/Scan in progress/.test(leaseError.message)) {
      return Response.json(
        { error: 'A scan is already in progress for this room. Please wait a moment.' },
        { status: 429, headers: baseHeaders },
      )
    }
    return errorResponse('PROVIDER_ERROR', baseHeaders)
  }
  if (typeof leaseToken !== 'string') {
    return errorResponse('PROVIDER_ERROR', baseHeaders)
  }

  /**
   * B02: guaranteed lease release. Runs on every success, failure, early
   * return and unexpected exception after acquisition. Release errors are
   * swallowed (logged nowhere sensitive) so they never replace the original
   * response — the lease simply expires in ≤2 minutes if release fails.
   */
  const releaseLease = async () => {
    try {
      await serviceClient.rpc('release_scan_lease', { p_room_id: roomId, p_token: leaseToken })
    } catch {
      // Intentionally ignored: expiry is the safety net.
    }
  }

  // B02: everything after acquisition is inside try/finally.
  try {

    // 5) Download the image from the private receipts bucket (caller's token:
    //    storage RLS verifies leader access to this room's path).
    const { data: fileData, error: fileError } = await callerClient.storage
      .from('receipts')
      .download(imagePath.replace(/^receipts\//, ''))
    if (fileError || !fileData) return errorResponse('INVALID_IMAGE', baseHeaders)

    // B06: check the Blob size BEFORE converting to ArrayBuffer.
    if (fileData.size > MAX_IMAGE_BYTES) return errorResponse('INVALID_IMAGE', baseHeaders)
    const bytes = new Uint8Array(await fileData.arrayBuffer())
    // Defense in depth: re-check the byte length after conversion.
    if (bytes.byteLength > MAX_IMAGE_BYTES) return errorResponse('INVALID_IMAGE', baseHeaders)

    // 6) Content-signature validation (never trust MIME/extension).
    const imageCheck = validateImage(bytes)
    if (!imageCheck.ok) return Response.json({ error: imageCheck.error }, { status: 400, headers: baseHeaders })
    const imageMime = imageCheck.mime

    // 7) Gemini configuration (server-side secrets) — checked BEFORE quota is
    //    consumed so configuration problems never burn the leader's quota.
    const apiKey = Deno.env.get('GEMINI_API_KEY')
    const model = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite'
    if (!apiKey) {
      return errorResponse('MISSING_CONFIG', baseHeaders)
    }

    // C11: quota consumed immediately before the provider request (image and
    // configuration validation already passed). Provider failures still count —
    // the call was attempted.
    const { error: quotaError } = await serviceClient.rpc('consume_scan_quota', {
      p_auth_user_id: caller.id,
    })
    if (quotaError) {
      if (/Scan limit reached/.test(quotaError.message)) return errorResponse('RATE_LIMITED', baseHeaders)
      return errorResponse('PROVIDER_ERROR', baseHeaders) // limiter unavailable: fail closed
    }

    // 8) Call Gemini with the validated image; release the lease afterwards.
    const base64 = bytesToBase64(bytes)
    const result = await callGemini(apiKey, model, base64, imageMime)
    if (!result.ok) {
      switch (result.error.kind) {
        case 'MISSING_CONFIG': return errorResponse('MISSING_CONFIG', baseHeaders)
        case 'TIMEOUT': return errorResponse('TIMEOUT', baseHeaders)
        case 'RATE_LIMITED': return errorResponse('RATE_LIMITED_PROVIDER', baseHeaders)
        case 'PROVIDER_ERROR': return errorResponse('PROVIDER_ERROR', baseHeaders)
        case 'BLOCKED':
        case 'TRUNCATED':
          return errorResponse('BLOCKED', baseHeaders)
        case 'INVALID_OUTPUT': return errorResponse('INVALID_OUTPUT', baseHeaders)
      }
    }

    // 9) Deterministic reconciliation (computed independently of the AI).
    const reconciliation = reconcile(result.draft)

      // 10) Normalized draft for human review — NOT persisted as a receipt.
      return Response.json(
        {
          draft: {
            ...result.draft,
            warnings: [...new Set([...result.draft.warnings, ...reconciliation.warnings])],
          },
          calculatedTotalSen: reconciliation.calculatedTotalSen,
        },
        { status: 200, headers: baseHeaders },
      )
  } finally {
    await releaseLease()
  }
}
