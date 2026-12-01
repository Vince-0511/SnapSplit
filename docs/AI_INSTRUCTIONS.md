# AI Instructions — SnapSplit Team Guide

How teammates (human or AI-assisted) should work on SnapSplit safely.

## Mandatory database safety rules

These rules apply to **every future development phase** and to **every
environment, including disposable sandboxes**. They exist because a cleanup
mistake on 2026-12-01 deleted all sandbox auth users (see
`docs/TESTING.md` §11).

1. **Verify the target project reference before every remote database
   operation.** Check `supabase/.temp/project-ref` (or the printed CLI
   target) matches the authorized project exactly. Stop on any mismatch.
2. **Use the sandbox for development and testing.** The main project is for
   production only and requires explicit owner approval for any change.
3. **Never execute DELETE, TRUNCATE, DROP, database resets, bulk
   authentication-user deletion or other destructive maintenance without
   explicit owner approval** — even on disposable environments.
4. **Never use unrestricted cleanup predicates.** Every DELETE/UPDATE must
   identify rows by explicit primary keys or dedicated fixture identifiers
   (e.g. emails ending `@rebuild.local`). `OR TRUE`, bare `WHERE true`, or
   missing WHERE clauses are forbidden.
5. **Before proposing a deletion**, execute a read-only `SELECT` with the
   *exact* intended predicate and report the affected row count and
   identifiers to the owner.
6. **Use explicit test fixture identifiers for cleanup** — create fixtures
   with known, dedicated ids/names so cleanup can target them precisely.
7. **Use rollback-protected transactions where supported** (BEGIN …
   ROLLBACK for test scripts; migration files for schema changes).
8. **Abort if affected rows exceed the expected scope.** If a pre-check
   count is higher than declared, stop and investigate — never "delete
   anyway".
9. **Never delete authentication users as routine test cleanup.** Anon users
   are cheap; leave them. Room-level fixtures can be removed by room id.
10. **Never modify already-applied migration files** without an explicitly
    documented and verified recovery reason; prefer forward migrations.
11. **Never expose credentials** — no keys, tokens, passwords or connection
    strings in chat, code, logs or committed files.
12. **Do not perform unrelated remote operations** — every remote command
    must serve the currently approved phase.

## Approved stack (do not change without approval)

React + Vite + JavaScript/JSX, Tailwind v4, React Router, Lucide React,
Supabase (Postgres, anonymous auth, storage, edge functions, RLS),
Gemini via Edge Function only, Vercel, Vitest, ESLint.

## Architecture conventions

- All money is **integer sen** (RM 1.00 = 1000 sen).
- **RPC-only mutations**: client roles have SELECT-only grants; writes go
  through SECURITY DEFINER functions that take the room advisory lock.
- Services in `src/services/` are the only code talking to Supabase; UI
  components never call the client directly.
- Mock mode is explicit (`VITE_USE_MOCK_DATA=true`) and always visibly
  labelled; live failures throw — never fall back to mocks.
- AI extracts receipts only; financial calculations are deterministic
  (`src/utils/splitCalculator.js`) and authoritative server-side.

## Coding conventions

- Small, focused components with a usage-example comment at the top.
- Beginner-readable code over clever code; comments explain constraints.
- ESLint must pass with zero errors; every feature ships with tests.
- Branch-per-feature (GitHub Flow), conventional commit messages.

## Security restrictions

- Only publishable/anon keys in `VITE_` variables; service keys never leave
  the server. Gemini keys live only in Supabase Secrets.
- Never request or paste credentials into AI conversations.
- Payment proofs are never sent to external AI services; AI can never mark
  a payment VERIFIED.

## Reviewing AI-generated code

- Check the diff touches only the files named in the task.
- Confirm no new dependencies without justification.
- Confirm no secrets and no schema changes outside migrations.
- Run `npm run lint && npm test && npm run build` before approving.


## Quality-gate process rule (mandatory — added Phase 4D rev 2)

**Any code modification after a lint, test or build run invalidates those
results.** All three checks (`npm run lint`, `npm test`, `npm run build`)
must be re-executed against the FINAL implementation state — after the last
file edit — before completion is reported. Never report gate results from an
earlier code state. (This rule was added after the Phase 4D undefined-variable
regression escaped because final wiring edits post-dated the last gate run.)
