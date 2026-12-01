import { useContext } from 'react'
import { AuthContext } from '../contexts/AuthContext'

/** Hook: const { user } = useAuth() — access the current anonymous user. */
export function useAuth() {
  return useContext(AuthContext)
}
