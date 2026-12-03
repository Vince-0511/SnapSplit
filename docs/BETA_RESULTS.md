# SnapSplit — Beta Testing Results (Phase 9B)

**Status: TEMPLATE — no sessions have been conducted yet.**
Testing period December 3–5, 2026 · Plan: `docs/BETA_TESTING.md`.
Rows are appended per session by Member 4; do not pre-fill.

---

## Session log

### Session S-__ (template — copy per session)

| Field | Value |
|---|---|
| Session date | _YYYY-MM-DD_ |
| Anonymous participant identifiers | _P1, P2, P3…_ |
| Device and browser | _e.g. P1: iPhone 12 / Safari 17; P2: desktop Chrome 120_ |
| Receipt format | _AI-scanned printed receipt / receipt without unit prices / manual entry_ |
| Number of participants | __ |
| Completion status | _Completed through verified payment / partial / aborted — at which step_ |
| Financial accuracy | _Original receipt total vs published total; discrepancy RM 0.00 expected_ |
| Time taken | _Per phase: receipt → claim → lock → payment → completion_ |
| Bugs encountered | _Bug IDs (B-<session>-<n>) with severity — see template in BETA_TESTING.md §6_ |
| User feedback | _Questionnaire scores 1–5 + notable comments (anonymized)_ |
| Consent status | _Consent obtained from all participants? Screenshots consented?_ |
| Evidence references | _Local filenames / private-drive links ONLY — never commit receipts, proofs or personal data_ |
| Follow-up actions | _Fixes needed, retest required, questions raised_ |

---

## Bug register

| Bug ID | Session | Severity | Summary | Status |
|---|---|---|---|---|
| BUG-001 | Beta testing (participant report) | S2 Major | Estimated financial adjustments during partial claiming concentrated the entire receipt tax/service charge onto claimed items (e.g. food RM 35.66 → allocated tax RM 8.66 instead of ≈ RM 2.14). Root cause: estimate allocated over claimed food instead of the full receipt subtotal. **Fixed** — estimates now allocate against the full receipt subtotal basis; final locked amounts were never affected (server always used the full subtotal). Owner-accepted (24/24). |
| UX-001 | Beta testing (usability) | S3 Minor | Leader had no convenient way to set the restaurant's tax and service charge from typical percentage rates. **Implemented** — leader-only percentage sliders, presets and precise inputs on the Receipt tab (member view unchanged/read-only). Owner-accepted (24/24). |
| BUG-002 | Owner review round | S2 Major | Fully allocated preview could fail to reconcile exactly to the receipt total (independent nearest-sen rounding per participant). **Fixed** — full allocation now uses the authoritative-compatible largest-remainder pass (RM 10.01 regression test). |
| BUG-003 | Owner review round | S3 Minor | No accessible action to leave auto-calculation mode for a manually entered charge amount. **Fixed** — "Enter manually" action added to auto-mode amounts. |

| BUG-004 | Beta testing (real receipt report) | S2 Major | AI extraction treated negative promotional lines (e.g. `MSRBEV30%OFF −RM5.55`) as claimable items — a Starbucks receipt produced 4 items instead of 2. **Fixed** — three-layer discount classification plus a structured promotion extraction contract (`promotions` array): item-level promotions folded into authoritative discounted line totals (original unit prices preserved), bill-level promotions into `discountSen`, uncertain negative adjustments require leader resolution and are never auto-classified; Gemini association nondeterminism handled via structured capture (leader review always required). Sandbox-verified end-to-end (AI scan → publish → claim → lock: shares 1372 + 953 = 2325 sen, RM 0.00 discrepancy). Owner-accepted (16/16 + 12/12 sandbox + 10/10 production). Production Edge Function v6 deployed and production-accepted. |
| UX-002 | Phase 9C (leader experience) | S3 Enhancement | AI-scanned and manually entered receipts used different calculation controls, so leaders had two mental models. **Implemented** — unified calculation controls on the shared receipt editor: automatic and manual line-total modes (reconciling AI lines load automatic; discounted/mismatched lines stay override with the extracted net total authoritative), discount overwrite confirmation, exact unit-price derivation with derived labelling, extracted subtotal/printed total preservation, approximate effective tax/service rates with explicit activation of percentage-based calculation, unknown-value preservation. Owner local acceptance 21/21. Production acceptance pending. |

_(No other bugs reported. No completed-session feedback recorded yet — see
session log above.)

---

## Questionnaire aggregate (filled after all sessions)

| Question | Results |
|---|---|
| Ease of use (1–5) | _n responses, average —_ |
| AI scan experience (1–5) | _n responses, average —_ |
| Amounts matched expectations | _Yes __ / No __ |
| Would use again | _Yes __ / Maybe __ / No __ |

---

## Compatibility matrix (filled per session)

| Platform | Result | Notes |
|---|---|---|
| iPhone Safari | _untested_ | |
| Android Chrome | _untested_ | |
| Desktop Chrome/Edge | _untested_ | |
| 320px width | _untested_ | |

---

## Success criteria tracking (docs/BETA_TESTING.md §10)

| Criterion | Target | Actual |
|---|---|---|
| Completed sessions | ≥ 2 | _—_ |
| Distinct member-flow users | ≥ 5 | _—_ |
| Financial accuracy | RM 0.00 discrepancy, all sessions | _—_ |
| Receipts without unit prices processed correctly | ≥ 1 | _—_ |
| Ease-of-use average | ≥ 4/5 | _—_ |
| S2 bugs per session | ≤ 2 | _—_ |
| Platforms covered | mobile + desktop | _—_ |
