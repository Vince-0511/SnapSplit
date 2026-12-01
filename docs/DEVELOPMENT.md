
## Environment modes (Phase 3C)

`.env.local` (never committed) controls the mode:

- **Mock mode** — `VITE_USE_MOCK_DATA=true`: everything runs on sample data
  (no network). Use this for offline development and UI work. Mock code: `ABC234`.
- **Live sandbox mode** — `VITE_USE_MOCK_DATA=false` with the SnapSplit
  Sandbox URL + publishable key: real Supabase auth, rooms and RLS.
  Unfinished features (receipt scanning, splitting, payments) show clear
  "arrives in Phase 4/5" notices and are not functional.
- Switch modes by editing the flag and restarting `npm run dev`.
- Before production deployment, point the URL/key at the main SnapSplit
  project (requires applying migrations 00001–00008 there first).

## Receipt scanning architecture (Phase 4A)

- `supabase/functions/scan-receipt/` — Edge Function (Deno):
  `index.ts` (handler), `validation.ts` (pure logic, unit-tested),
  `prompt.ts` (extraction prompt), `gemini.ts` (provider client).
- Frontend: `aiService.extractReceipt(file, roomId, imagePath)` calls the
  function; `receiptService.uploadReceiptImage(roomId, file)` uploads to the
  private `receipts` bucket first.
- Rate limit: 5 scans/hour per user, database-backed
  (`scan_rate_limits` table — migration 00009, apply with owner approval).
- Local function testing requires Deno or the Supabase CLI stack (Docker) —
  currently unavailable on this machine; validation logic is tested via the
  esbuild-transpiled module in `tests/scanReceiptValidation.test.js`.


## Receipt scanning runtime (Phase 4A.6 — deployed to sandbox)

- `scan-receipt` is deployed to the sandbox with secrets configured.
- Flow: `receiptService.uploadReceiptImage(roomId, file)` (validates content
  signatures client-side, rejects HEIC until Phase 4B) →
  `aiService.extractReceipt(file, roomId, imagePath)` → Edge Function verifies
  JWT + leader + room state → quota + per-room lease → Gemini → validated,
  reconciled draft returned for leader review.
- The draft is never persisted automatically; publishing arrives in Phase 4D.
- Quota: 5 scans/hour/user (fixed window) + provisional 60/hour project-wide.
- Auth note: the function verifies tokens via the Auth REST endpoint
  (`GET /auth/v1/user`) rather than the JS SDK (esm.sh SDK auth failed in
  Deno runtime — kept as a documented workaround).


## Receipt publication (Phase 4D)

- Leader confirms an edited READY draft → "Publish receipt to the room" →
  `receiptService.publishReceipt(roomId, payload)` → RPC `publish_receipt`
  (migration 00010) re-validates everything server-side, persists receipt +
  items atomically and moves the room to SELECTING.
- Members read the published receipt via RLS-protected selects; the leader's
  local draft is cleared only after the server confirms persistence.
- Publication failure preserves the draft with the server's error message.
- Duplicate publication is impossible (unique active-receipt index + RPC
  check).
