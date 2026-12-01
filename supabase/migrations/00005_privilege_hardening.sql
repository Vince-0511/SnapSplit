-- ==========================================================================
-- Migration 00005: privilege hardening (forward fix, sandbox-validated)
--
-- RUNTIME FINDING (S01): Supabase hosted projects grant SELECT on public
-- tables to anon and authenticated via default privileges when migrations
-- run. 00002 revoked mutations but not SELECT from anon. This migration
-- completes the RPC-only model: anon gets nothing; authenticated keeps
-- SELECT (RLS-scoped). Idempotent.
-- ==========================================================================

revoke select on
  public.rooms, public.participants, public.receipts, public.receipt_items,
  public.item_portions, public.allocations, public.payments
from anon, public;

-- Re-assert the intended authenticated SELECT (RLS still scopes rows).
grant select on
  public.rooms, public.participants, public.receipts, public.receipt_items,
  public.item_portions, public.allocations, public.payments
to authenticated;

-- Confirm no mutation privileges remain (belt & braces; 00002 covers this).
revoke insert, update, delete, truncate on
  public.rooms, public.participants, public.receipts, public.receipt_items,
  public.item_portions, public.allocations, public.payments
from anon, authenticated, public;
