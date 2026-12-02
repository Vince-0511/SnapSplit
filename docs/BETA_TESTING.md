# SnapSplit — Beta Testing Plan (Phase 9B)

**Testing period:** December 3–5, 2026
**Production environment:** https://snap-split-my.vercel.app
**Baseline:** commit `8d5ca91` (feature freeze — no code changes during beta)

## 1. Objectives

Validate that SnapSplit works for real groups splitting real bills:

1. Confirm the full receipt-to-settlement workflow succeeds for untrained
   first-time users without assistance.
2. Verify financial correctness on genuine receipts (published totals must
   match the original receipt exactly).
3. Exercise the unit-price derivation on real receipts that omit unit
   prices (the most common local receipt format).
4. Surface usability friction, confusing wording and mobile-device issues
   that automated tests cannot catch.
5. Collect structured user feedback for the hackathon submission.

## 2. Target audience

University students and course mates who eat together in groups. 5–10 real
users across **at least two** independent group bill-splitting sessions.
Each session should have 2–4 participants (one payer/leader plus 1–3
members). Participants should be people who did NOT build the app.

## 3. Instructions for participants

### For the leader (the person who paid)

1. Open https://snap-split-my.vercel.app and tap **Create Room**.
2. Enter a room name and your nickname — no account needed.
3. Copy the invitation link (the **Invite** button) and share it with your
   group (WhatsApp/Telegram works).
4. Go to the **Receipt** tab. Either photograph the receipt (AI reads it) or
   tap **Start manual entry** and type the items.
5. Check every amount against the paper receipt. Fields marked **auto** are
   calculated for you; type over any value the receipt shows differently
   (promotions happen). If the receipt has no unit prices, they are derived
   for you — items that don't divide evenly will ask you to enter the price.
6. Tick the confirmation box and **Publish**.
7. In the **Split** tab, claim what you ate (tap quantities; use share for
   shared dishes). Wait until every item is fully claimed.
8. Confirm your share, then **Lock the bill**.
9. Upload your DuitNow QR in the **Payment** tab.
10. When members submit payment proofs, check your actual bank/e-wallet
    FIRST, then verify or reject each payment.
11. When everything is verified, the room completes — see the **Summary**
    tab.

### For members

1. Open the invite link your friend shared. Enter your nickname.
2. Wait for the leader to publish the receipt.
3. In the **Split** tab, claim the items you ate — including your share of
   shared dishes.
4. Confirm your share when everything is claimed.
5. After the leader locks the bill, the **Payment** tab shows exactly what
   you owe. Pay the leader through your own banking/e-wallet app (SnapSplit
   never moves money).
6. Upload a screenshot of your payment as proof, and wait for the leader to
   verify it.

## 4. Testing scenarios

| # | Scenario | Covers |
|---|---|---|
| S1 | AI scan of a printed receipt with unit prices | AI extraction, editing, reconciliation |
| S2 | AI scan of a receipt WITHOUT unit prices (qty + line total only) | Unit-price derivation, non-divisible handling |
| S3 | Full manual entry of a small bill | Auto-calculation, overrides, expected total |
| S4 | Shared dish between 2–3 people | Shared portions, weight-based split |
| S5 | Multiple quantities of one item | Quantity × price, derived unit prices |
| S6 | Receipt with a promotion/discount/rounding | Financial adjustments, signed rounding |
| S7 | Bill locking with all participants confirming | Confirmation invalidation, leader-only lock |
| S8 | Payment proof submit → reject → resubmit → verify | Payment lifecycle, rejection reasons |
| S9 | Room completion and summary | Auto-completion, "All settled!", totals |

## 5. Mobile and desktop compatibility checklist

Per session, record in `docs/BETA_RESULTS.md`:

- [ ] iPhone Safari — landing, receipt camera, editor usability
- [ ] Android Chrome — landing, receipt camera, editor usability
- [ ] Desktop Chrome/Edge — full workflow, keyboard navigation
- [ ] 320–390px width — all five room tabs reachable, no horizontal overflow
- [ ] Refresh mid-workflow — state persists (receipt draft excluded by design)
- [ ] Copy invite link — opens correctly on another device
- [ ] Copy amount / save QR — works on the member's device

## 6. Bug reporting template

```
Bug ID: B-<session>-<number>
Title: <one line>
Scenario: <S1–S9>
Device/browser: <e.g. iPhone 12 / Safari 17>
Steps to reproduce:
1.
2.
Expected: <what should happen>
Actual: <what happened>
Screenshot: <file reference, with consent>
Severity: <S1–S4, see below>
```

**Severity classification:**

| Level | Meaning | Examples |
|---|---|---|
| S1 Critical | Blocks completing a session or corrupts money | Wrong payable amount; crash; cannot lock |
| S2 Major | Feature unusable but a workaround exists | Cannot upload proof on one device; AI scan always fails |
| S3 Minor | Usability friction, confusing wording | Unclear button label; small layout glitch |
| S4 Cosmetic | Visual only, no functional impact | Spacing, alignment, color |

## 7. User feedback questionnaire (after each session)

1. Overall, how easy was SnapSplit to use? (1–5)
2. What did you think of scanning the receipt with AI? (1–5 + comment)
3. Did the amounts match what you expected to pay? (Yes/No + comment)
4. Was anything confusing or annoying? (free text)
5. Which part took the longest? (free text)
6. Would you use this for your next group meal? (Yes/Maybe/No + why)
7. Any feature you wish it had? (free text)

## 8. Consent and privacy requirements

- **Participants must be adults aged 18 and above.**
- **Participants must receive the plain-language privacy notice
  (`docs/PRIVACY_NOTICE.md`) BEFORE testing begins**, and have the chance to
  ask questions.
- **Explain before the session:** receipts and payment proofs are stored
  privately in the app (only the payer and that member can view them), and
  the AI scan sends the receipt image to Google's Gemini service — which on
  the **free tier** may use submitted content for product improvement and
  human review. Participants may decline AI scanning and use manual entry.
- **Consent before evidence:** obtain verbal/written consent before taking
  screenshots containing any real receipt, participant nickname, or payment
  proof; note consent status in `docs/BETA_RESULTS.md`.
- **Never commit to GitHub:** real receipt images, QR images, payment
  proofs, participant personal information or unredacted screenshots must
  NOT be committed to this repository. Store evidence locally or in the
  team's private drive, referenced by filename only.
- **Anonymize:** use nicknames (not real names) in rooms; refer to
  participants as P1/P2/P3 in reports.
- **AI scanning restricted to synthetic or fully sanitized receipts** (no
  personal, sensitive or confidential information) — the owner confirmed the
  **free tier** on December 2, 2026, whose terms permit Google product-
  improvement use and human review of submitted content. Real bills are
  entered via manual entry without unnecessary personal information. QR
  images and payment proofs used in beta are synthetic/simulated.
  Findings: `docs/PRIVACY_REVIEW.md`.

## 9. Evidence collection guidelines

- Session leader records one row per session in `docs/BETA_RESULTS.md`.
- Collect: screenshots of key steps (with consent), the paper receipt totals
  vs published totals, time taken per phase, and the completed questionnaire.
- Financial accuracy evidence: photograph the original receipt total and the
  SnapSplit published total side by side (redact personal details).
- Bug evidence: reproduction steps + screenshot + device/browser, per the
  template in §6. File bugs in the team tracker; reference IDs in
  `docs/BETA_RESULTS.md`.

## 10. Beta success criteria

- **Completion:** ≥ 2 sessions completed end-to-end (through verified
  payment) with no S1 bugs outstanding.
- **Users:** ≥ 5 distinct participants who completed the member flow.
- **Financial accuracy:** published totals match receipt totals in every
  completed session (RM 0.00 discrepancy).
- **Derivation:** at least one receipt without unit prices processed with
  correct derived prices and zero silent rounding.
- **Usability:** average questionnaire ease-of-use ≥ 4/5; no more than 2 S2
  bugs per session.
- **Platform:** workflow completed on both a mobile device and a desktop.
