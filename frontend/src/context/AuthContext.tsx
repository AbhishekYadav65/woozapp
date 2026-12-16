import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, setAuthToken, setUnauthorizedHandler } from '../api/client'
import type { TokenResponse, User } from '../types/api'

// sessionStorage: survives a reload, is cleared when the tab closes, and is per tab, so two tabs
// can be signed in as two different users (handy for demos). Tokens are short-lived JWTs.
const STORAGE_KEY = 'woozapp.session'
const EXPIRED_NOTICE = 'Your session expired. Please log in again.'

interface Session {
  token: string
  expiresAt: number
}

interface AuthValue {
  status: 'loading' | 'authenticated' | 'anonymous'
  user: User | null
  token: string | null
  notice: string | null
  login: (phone: string, password: string) => Promise<void>
  register: (input: { name: string; phone_number: string; password: string; confirm_password: string }) => Promise<void>
  demoLogin: (phone: string) => Promise<void>
  logout: (notice?: string) => void
  expireSession: () => void
  setUser: (user: User) => void
}

const AuthContext = createContext<AuthValue | null>(null)

function readSession(): Session | null {
  try {
    const session = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Session | null
    return session && session.expiresAt > Date.now() + 5_000 ? session : null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session | null>(readSession)
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState<AuthValue['status']>(session ? 'loading' : 'anonymous')
  const [notice, setNotice] = useState<string | null>(null)
  const sessionRef = useRef(session)

  const clear = useCallback(
    (message?: string) => {
      sessionStorage.removeItem(STORAGE_KEY)
      setAuthToken(null)
      sessionRef.current = null
      setSession(null)
      setUser(null)
      setStatus('anonymous')
      setNotice(message ?? null)
      queryClient.clear()
    },
    [queryClient],
  )

  const logout = useCallback(
    (message?: string) => {
      if (sessionRef.current) {
        // Revokes the token server-side and drops its sockets; local state is cleared either way.
        api('/auth/logout', { method: 'POST' }).catch(() => undefined)
      }
      clear(message)
    },
    [clear],
  )

  const expireSession = useCallback(() => clear(EXPIRED_NOTICE), [clear])

  const start = useCallback((res: TokenResponse) => {
    const next = { token: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    setAuthToken(next.token)
    sessionRef.current = next
    setSession(next)
    setUser(res.user)
    setNotice(null)
    setStatus('authenticated')
  }, [])

  // Restore a session from this tab after a reload.
  useEffect(() => {
    if (!session || user) return
    setAuthToken(session.token)
    api<User>('/auth/me')
      .then((me) => {
        setUser(me)
        setStatus('authenticated')
      })
      .catch(() => clear())
  }, [session, user, clear])

  useEffect(() => {
    setUnauthorizedHandler(() => clear(EXPIRED_NOTICE))
    return () => setUnauthorizedHandler(null)
  }, [clear])

  // Sign out exactly when the token expires instead of failing on the next request.
  useEffect(() => {
    if (!session) return
    const timer = window.setTimeout(() => clear(EXPIRED_NOTICE), Math.max(0, session.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [session, clear])

  const value = useMemo<AuthValue>(
    () => ({
      status,
      user,
      token: session?.token ?? null,
      notice,
      login: async (phone_number, password) =>
        start(await api<TokenResponse>('/auth/login', { method: 'POST', body: { phone_number, password } })),
      register: async (input) => start(await api<TokenResponse>('/auth/register', { method: 'POST', body: input })),
      demoLogin: async (phone_number) =>
        start(await api<TokenResponse>('/auth/demo-login', { method: 'POST', body: { phone_number } })),
      logout,
      expireSession,
      setUser,
    }),
    [status, user, session, notice, start, logout, expireSession],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
