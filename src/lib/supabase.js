/**
 * supabase.js — the single Supabase client for the whole app.
 *
 * RULES:
 * - Only the PUBLIC (publishable) key belongs here. Never put the
 *   service_role key or any secret in a VITE_ variable — VITE_ variables
 *   are bundled into the JavaScript that every visitor's browser downloads.
 * - Import { supabase } from this file wherever the backend is needed.
 *   UI components should go through service modules instead (Phase 3C).
 *
 * MOCK MODE: when VITE_USE_MOCK_DATA=true the service modules return
 * sample data and never call this client, so no live connection is made.
 * The client is still created (it is lazy — it opens no connection until
 * the first request), so switching to live mode only means turning mock
 * mode off in .env.local.
 */

import { createClient } from '@supabase/supabase-js'
import { USE_MOCK_DATA } from '../utils/constants'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

/**
 * Validate configuration up front so a misconfigured .env.local fails
 * fast with a clear message instead of a confusing network error later.
 * In mock mode a missing config is tolerated (the client is never used).
 */
function validateConfig() {
  if (USE_MOCK_DATA) return
  const problems = []
  if (!supabaseUrl) {
    problems.push('VITE_SUPABASE_URL is missing')
  } else if (!/^https:\/\/.+\.supabase\.co$/.test(supabaseUrl)) {
    problems.push('VITE_SUPABASE_URL should look like https://<ref>.supabase.co')
  }
  if (!supabasePublishableKey) {
    problems.push('VITE_SUPABASE_PUBLISHABLE_KEY is missing')
  } else if (/service_role|secret|sb_secret_/i.test(supabasePublishableKey)) {
    problems.push(
      'VITE_SUPABASE_PUBLISHABLE_KEY looks like a PRIVILEGED key. ' +
        'Only the publishable (anon) key may be used in the frontend.',
    )
  }
  if (problems.length > 0) {
    throw new Error(
      `Supabase configuration problem in .env.local:\n- ${problems.join('\n- ')}\n` +
        'Fix .env.local (or set VITE_USE_MOCK_DATA=true for mock development).',
    )
  }
}

validateConfig()

export const supabase = createClient(
  supabaseUrl || 'https://mock.invalid.supabase.co',
  supabasePublishableKey || 'mock-not-used-in-mock-mode',
)
