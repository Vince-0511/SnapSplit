import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { USE_MOCK_DATA } from '../utils/constants'

/**
 * AuthContext — real anonymous authentication (Phase 3C).
 *
 * Lifecycle:
 *  1. On mount, look for an existing Supabase session (page refresh).
 *  2. If none, DON'T sign in immediately — a session is created lazily
 *     via ensureSession() when the user actually creates/joins a room.
 *     This avoids burning anonymous users on visitors who never join.
 *  3. Listen for auth state changes (SIGNED_IN, SIGNED_OUT, TOKEN_REFRESHED).
 *
 * StrictMode/concurrency safety: every caller awaits the SAME in-flight
 * promise (signInPromise ref), so concurrent calls or double-invoked
 * effects can never create two sessions.
 *
 * The useAuth hook lives in src/hooks/useAuth.js.
 */

export const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  // Mock mode: stable placeholder identity, no network, no effects.
  const [user, setUser] = useState(
    USE_MOCK_DATA ? { id: 'local-dev-user', isMock: true } : null,
  )
  const [loading, setLoading] = useState(!USE_MOCK_DATA)
  const [error, setError] = useState(null)
  const signInPromise = useRef(null)

  // 1) Restore an existing session before doing anything else (live only).
  useEffect(() => {
    if (USE_MOCK_DATA) return undefined

    let subscription = null
    let cancelled = false

    async function init() {
      try {
        const { data, error: sessionError } = await supabase.auth.getSession()
        if (cancelled) return
        if (sessionError) throw sessionError
        setUser(data.session?.user ?? null)
      } catch (err) {
        if (!cancelled) setError(err.message)
      } finally {
        if (!cancelled) setLoading(false)
      }

      // 3) Keep following auth state changes; cleanup on unmount.
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        setUser(session?.user ?? null)
      })
      subscription = data.subscription
    }

    init()
    return () => {
      cancelled = true
      subscription?.unsubscribe()
    }
  }, [])

  /**
   * Ensure an anonymous session exists; returns the auth user.
   * Concurrent callers share one in-flight sign-in (no duplicates).
   */
  const ensureSession = useCallback(async () => {
    if (USE_MOCK_DATA) {
      return { id: 'local-dev-user', isMock: true }
    }
    const { data } = await supabase.auth.getSession()
    if (data.session?.user) return data.session.user

    if (!signInPromise.current) {
      signInPromise.current = supabase.auth
        .signInAnonymously()
        .then(({ data, error }) => {
          if (error) throw error
          setUser(data.user)
          return data.user
        })
        .finally(() => {
          signInPromise.current = null
        })
    }
    return signInPromise.current
  }, [])

  const value = useMemo(
    () => ({ user, loading, error, ensureSession }),
    [user, loading, error, ensureSession],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
