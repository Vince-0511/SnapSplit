import { createContext, useMemo, useState } from 'react'

/**
 * AuthContext — skeleton for anonymous authentication (Phase 3).
 * Holds a placeholder identity so pages can render.
 * The live Supabase anonymous sign-in will be added in Phase 3.
 * The useAuth hook lives in src/hooks/useAuth.js.
 */

export const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user] = useState({ id: 'local-dev-user', isMock: true })
  const [loading] = useState(false)

  const value = useMemo(() => ({ user, loading }), [user, loading])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
