# SnapSplit Privacy Notice (Beta Testing)

**Plain-language summary for beta participants.**
Effective date: December 2026 · Team contact: speak to any SnapSplit team
member during your session, or raise it in your feedback form.

SnapSplit helps groups split restaurant bills. It never processes, holds or
transfers money — all payments happen between you and the bill payer through
your own bank or e-wallet app. SnapSplit only *records* that a payment was
made.

## What SnapSplit collects

SnapSplit collects some personal information — the list below explains
exactly what, so you can decide what to share:

- **A random anonymous ID** created when you open a room — no account, email
  or phone number is required.
- **Your nickname** (any name you choose — please don't use your real name if
  you prefer privacy). Your nickname is visible to your room members and is
  stored with your claims.
- **A room name and a 6-character invite code** created by the bill payer.
- **Receipt photos** (uploaded by the payer) and what the AI reads from them.
- **What you claim** you ate, and the amounts calculated from it.
- The payer's **DuitNow QR image** and your **payment proof screenshot** (if
  you upload one).
- **Payment status** (pending/verified/rejected).

## How AI receipt scanning works

If the payer uses the AI scan feature, the receipt photo is sent to **Google
Gemini** (Google's AI service) to read the items and prices. The photo goes
from SnapSplit's server to Google's API — not to any other party. The AI
returns the text of the receipt; SnapSplit stores the photo and the extracted
items privately.

**Important — we use Gemini's FREE tier.** Under Google's free-tier API
terms, content submitted to Gemini (including receipt photos) **may be used
by Google to improve its products and services, and may be reviewed by human
reviewers**. This is why we ask you to follow the receipt rules below. (Paid
API tiers carry stricter limits — SnapSplit does not use them.)

**During this beta, only use receipts for AI scanning that are sample
receipts or fully sanitized — containing no personal, sensitive or
confidential information** (no real names, addresses, card numbers or
account details). If your real bill can't be sanitized, type it in manually
instead — no photo needed, and manual entry is always available.

## Third-party services involved

- **Supabase** — stores the app's data and images (backend hosting).
- **Google Gemini API** — reads receipt photos (AI scan only).
- **Vercel** — hosts the website itself.

## Who can see what

- Only people in your room can see the room, receipt, and who claimed what.
- Payment proof images: **only you and the bill payer** can view them.
- The payer's QR image: only room members.
- Nobody outside your room can see your room exists.
- SnapSplit team members with admin access to the backend can technically
  access stored data; access is limited to what debugging requires.

## What is NOT sent to AI

Your payment proof screenshots and the payer's QR image are **never** sent
to any AI service. Only receipt photos (when the payer chooses to scan) go
to Gemini.

## Who can participate

Beta participants must be **adults aged 18 and above**.

## Data retention (current limitations — be aware)

- Uploaded images (receipts, QR, proofs) are **kept until manually deleted**;
  there is no automatic expiry yet.
- Completed rooms currently remain viewable indefinitely.
- There is currently **no self-service deletion** — if you want something
  removed from a beta session, tell a team member during the session and we
  will remove it from our backend.
- Because login is anonymous, losing your browser session means losing
  access to your room (by design — your room data cannot be recovered by
  you, though it still exists in our backend until deleted).
- **We do not claim zero data retention, full privacy compliance or
  comprehensive security certification.** This is a hackathon beta, and the
  limitations above are real.

## Payments

- Pay the bill payer directly through your own bank or e-wallet app.
- SnapSplit never touches the money and cannot verify a transfer by itself —
  the **bill payer confirms** each payment by checking their own bank app.
- An uploaded screenshot alone is not treated as proof of payment; the payer
  verifies the actual incoming transaction.
- Only upload payment screenshots that show **no sensitive information**
  beyond the transfer itself (e.g. crop out account balances).

## Your responsibilities

- Use a nickname, not your real name, if you prefer privacy.
- Only upload receipt/QR/proof images that you have the right to share.
- Don't upload images containing unrelated personal details.
- Don't share your room link outside your group.

## Screenshots and testimonials

We may ask to screenshot the app (showing sample data) and quote your
feedback for our hackathon submission. This only happens **with your
consent**, which you can decline without affecting your participation.

## Privacy concerns

If you have any privacy question or want data from your session removed,
tell any SnapSplit team member during the session or mention it in your
feedback form — we will action it before the hackathon submission.

*This notice describes the beta version honestly and completely as of
December 2026. It is not a legal compliance statement.*
