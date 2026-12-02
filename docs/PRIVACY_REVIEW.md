# SnapSplit — Privacy and Data-Handling Review (Phase 9B.2)

**Review date:** December 2, 2026
**Reviewer:** Technical lead (AI-assisted) · **Scope:** hackathon MVP, controlled beta
**Application baseline:** `8d5ca91` (application) / `315ba64` (docs)
**Production:** https://snap-split-my.vercel.app · Supabase project `idezeyakohljkardjyzwx`

This review is an evidence-based technical assessment for a university
hackathon MVP. It is **not** legal advice and does not claim security
certification or regulatory compliance.

---

## 1. Gemini API data-handling review

### Sources (official, accessed December 2, 2026)

- Gemini API Additional Terms: https://ai.google.dev/gemini-api/terms
- Gemini API Pricing: https://ai.google.dev/gemini-api/docs/pricing
- Gemini API Rate Limits: https://ai.google.dev/gemini-api/docs/rate-limits
- Gemini API Data Privacy FAQ (referenced from the terms page):
  https://ai.google.dev/gemini-api/terms#data-use-governance

### Findings

| Question | Finding (per the terms at review date) |
|---|---|
| Free vs paid tier | **CONFIRMED FREE TIER — owner verification December 2, 2026.** The owner confirmed the production Gemini API project uses the free tier, and has decided to remain on the free tier throughout the hackathon (no billing will be enabled). The app's request patterns (5 scans/hour/user, `gemini-3.5-flash-lite`) are compatible with free-tier rate limits. |
| Use of submitted content for training/improvement | On the **free (unpaid) tier**, the Gemini API terms permit Google to use submitted content (prompts, uploaded files such as receipt images, and outputs) **to improve its products and services** — including model training. This is the key difference from the paid tier and the reason real receipts require explicit participant consent (or synthetic/redacted images) before being submitted. |
| Human reviewers | On the free tier, the terms also allow **human review** of submitted content for the purposes described there (e.g. quality/abuse processing), so submitted receipt images may be visible to human reviewers. |
| Retention/logging | The terms describe limited retention of API inputs/outputs for abuse and monitoring purposes; the exact current retention windows are stated in the live terms and may change. |
| Free vs paid differences | Free tier: broader product-improvement rights for Google and potential human review. Paid tier: "not used to train" commitments with human review limited to abuse monitoring. **The SnapSplit project remains on the free tier for the hackathon, so the broader free-tier handling applies.** |
| Personal/sensitive data restrictions | The unpaid services' terms restrict submitting personal, sensitive or confidential information. A receipt image is **low-sensitivity but personal** (shows spending habits, venue, timestamps) — and participants' names/notes could appear on receipts. This restriction is why AI scanning during beta is limited to synthetic or fully sanitized receipts. |
| Suitability for real user receipts | **NOT for the beta under free-tier terms.** Real receipts may only be AI-scanned with explicit informed participant consent after the owner reviews the current terms text; during this beta, AI scanning is restricted to synthetic or fully sanitized receipts (no personal, sensitive or confidential information), and real bills are entered via manual entry. |

**Verification limitation:** this review summarized the official pages as of
December 2, 2026. Terms change over time; the owner must re-read the current
terms text personally (links above) before any change of handling decision.
No claims here should be treated as a substitute for that reading.

### Owner actions status (Task 1)

1. ~~Confirm the Google project/tier of the API key~~ — **DONE: free tier
   confirmed by the owner, December 2, 2026.**
2. Read the current https://ai.google.dev/gemini-api/terms "Use of Data"
   section for the free tier — the summary above applies; re-read before any
   change of decision.
3. **Decision recorded: remain on the free tier; no billing. Restricted
   controlled beta proceeds (synthetic/sanitized receipts for AI scanning;
   manual entry for real bills). Unrestricted real-receipt scanning remains
   an outstanding review item requiring explicit informed participant
   consent.**

---

## 2. Application data inventory

All facts below are from source-code inspection (files cited) and prior
executed runtime tests (docs/TESTING.md §25/§30).

| Data item | Collected | Processed | Stored | Who can access |
|---|---|---|---|---|
| Anonymous auth identifier (UUID) | Automatic on first action (`create_room`/`join_room`) | Session identity for all RLS checks | `auth.users` (Supabase-managed) | Server-side only; no profile data attached (auth is anonymous — no email/name collected) |
| Participant nickname | User input (≤20 chars) | Room display, claiming attribution | `participants.nickname` | Room members only (RLS: `participants_select_member`) |
| Room name + invitation code | Leader input / server-generated (6 chars, 32-char alphabet) | Invite links | `rooms.name`, `rooms.code` | Room members only (RLS: `rooms_select_member`); outsiders get no room existence info |
| Receipt image | Leader upload (≤10 MB, JPEG/PNG/WebP/HEIC) | **Sent to Gemini for extraction** (base64, Edge Function only) | `receipts` bucket (private) | Room members (read policy `receipts_read`); leader delete/update while unlocked |
| AI-extracted receipt info | Derived from image | Draft → leader edits → published receipt | `receipts`, `receipt_items` | Room members only (RLS) |
| Item allocations, financial amounts | User claims / server computation | Bill locking, settlement | `item_portions`, `allocations`, `participants.final_*` | Room members only; immutable after LOCKED (triggers) |
| Payment QR image | Leader upload (≤5 MB) | **Never sent to Gemini** — displayed to members via signed URL only | `room-qr` bucket (private) | Room members (signed URL, 300 s) |
| Payment proof image | Member upload (≤10 MB) | **Never sent to Gemini** — viewed by leader only | `payment-proofs` bucket (private) | Submitting participant + room leader only (RLS `payment_proofs_read`); outsiders 404 (executed test) |
| Payment verification status | Leader actions via RPC | Settlement tracking | `payments` rows | Payer + leader (RLS `payments_select_own_or_leader`) |
| Application/Edge Function logs | Automatic | Debugging | Supabase platform logs | Supabase project owner (dashboard); logs contain no receipt content by design (sanitized errors, `scan-receipt/index.ts` C02) |

**Sent to Gemini:** receipt images ONLY (the `scan-receipt` Edge Function
sends `{ text: EXTRACTION_PROMPT, inlineData: imageBase64 }` to
`generativelanguage.googleapis.com` — verified in
`supabase/functions/scan-receipt/gemini.ts`; the function never reads the
`room-qr` or `payment-proofs` buckets — grep-verified).

---

## 3. Storage and access review

| Control | Evidence type | Status |
|---|---|---|
| Receipt image access | Source: `receipts_read` policy (00004) | Implemented |
| Receipt image access | Runtime: member/leader/outsider REST checks | Executed (TESTING §30, §25) |
| Payment QR access | Source: `room_qr_read` policy; Runtime: member 200, outsider 404 | Implemented + executed |
| Payment proof access | Source: `payment_proofs_read` (payer + leader only); Runtime: fellow member + outsider 404 | Implemented + executed |
| Cross-room isolation | Source: RLS membership policies + same-room triggers; Runtime: non-member sees `[]` | Implemented + executed |
| Anonymous authentication | Source: 00001/00002; Runtime: signup → create/join flows | Implemented + executed |
| Server-side API key protection | Source: `GEMINI_API_KEY` in Supabase Secrets; frontend bundle contains only publishable key; client code rejects service-role-shaped keys | Implemented + verified in deployed bundle |
| Signed URL expiry | Source: `createSignedUrl(path, 300)` (300 s); Runtime: expiry handled with retry UI (9A fix) | Implemented + executed |
| Direct table mutation denial | Runtime: authenticated PATCH on rooms/payments → 42501 | Executed |
| JWT verification (Edge Function) | Runtime: invalid JWT → 401 | Executed |

---

## 4. Data retention review

| Aspect | Currently implemented | Notes / proposed improvement |
|---|---|---|
| Automatic image deletion | **None.** Uploaded receipts, QR images and proofs persist until manually deleted | Proposed: retention job (backlog, post-hackathon) |
| Replaced receipts/QR/proofs | Superseded objects **remain stored** (immutability by design — evidence history) | Same proposed cleanup |
| Completed room expiry | **None** — completed rooms remain readable indefinitely | Proposed: expiration/cleanup policy after hackathon |
| User-initiated deletion | **Not available.** No user-facing delete; anonymous identity means no account recovery and no self-service removal. Leader delete policies exist on receipt storage only while unlocked | Proposed: "delete my room" leader action (post-hackathon) |
| Anonymous account recovery | Not possible by design — session loss = room access loss. Also means identifiers carry no personal data | Documented limitation |
| Cleanup of synthetic fixtures | Retained on production pending authorized cleanup (TESTING §30) | Explicit-authorization task (backlog) |

---

## 5. Beta privacy disclosure

See `docs/PRIVACY_NOTICE.md` — plain-language notice for beta participants.
Until the Gemini tier review (§1 owner actions) is completed, beta testing
under these restrictions:

- AI scanning uses **synthetic or appropriately redacted** receipt images.
- Real bills may be entered via **manual entry** (no image upload needed).
- QR images and payment proofs used in beta are **synthetic/simulated**.
- Consent is obtained before collecting screenshots or testimonials.
- No private receipts, QR images, proofs or personal information are ever
  committed to GitHub.

---

## 6. Findings and classification

| ID | Finding | Class |
|---|---|---|
| P-1 | Gemini tier — **CONFIRMED FREE TIER** (owner, December 2, 2026). Free-tier terms permit Google to use submitted content for product improvement and human review, so personal/sensitive information must not be submitted. Resolution: beta AI scanning restricted to synthetic/sanitized receipts; unrestricted real-receipt scanning retained as an outstanding item requiring informed consent + owner re-review of the live terms. | **P0 resolved for beta** (restriction retained; unrestricted scanning stays open post-hackathon) |
| P-2 | No automatic retention/cleanup for uploaded images and completed rooms | **P1** (before broader public use) |
| P-3 | No user-initiated room/identity deletion | **P1** (before broader public use) |
| P-4 | Edge Function logs limited to abuse counters without receipt content; platform-level logs out of our control | P2 |
| P-5 | Invitation codes are guess-resistant but not secrets; room access = having the code | P2 (acceptable for hackathon) |
| P-6 | Nicknames are user-supplied free text — participants should be advised not to use real names | P2 (disclosure added) |

### Recommendation

**Controlled beta testing CAN proceed** under these restrictions:

1. AI receipt scanning restricted to **synthetic or fully sanitized receipts
   containing no personal, sensitive or confidential information** (free-tier
   terms permit Google product-improvement use and human review of submitted
   content).
2. Real bills entered via **manual entry**, without unnecessary personal
   information.
3. **Synthetic QR images and simulated payment proofs** for the payment flow.
4. Participants must be **adults aged 18 and above** and must receive the
   privacy notice (`PRIVACY_NOTICE.md`) before testing; consent per
   `docs/BETA_TESTING.md` §8.

With those restrictions, no free-tier data-handling exposure is active during
beta: the content that reaches Gemini is synthetic/sanitized, all private
media stays in private buckets with executed access controls, and the
collected dataset is minimal (anonymous identifiers, nicknames, uploaded
images — which may themselves contain personal information, disclosed in the
notice).

P-1 (Gemini tier confirmation) is the single owner action needed to lift the
synthetic-receipt restriction; P-2 items are post-hackathon.
