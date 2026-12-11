import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { api, ApiError, setApiHandlers } from './lib/api'
import type { Role } from './lib/domain'
import type { Me } from './lib/types'

interface AuthValue {
  me: Me | null
  loading: boolean
  setMe: (me: Me | null) => void
  logout: () => Promise<void>
  can: (...roles: Role[]) => boolean
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const navigate = useNavigate()

  const query = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<Me>('/auth/me')
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  })

  useEffect(() => {
    setApiHandlers({
      unauthorized: () => qc.setQueryData(['me'], null),
      mustChangePassword: () => navigate('/account/password'),
    })
  }, [qc, navigate])

  const me = query.data ?? null
  const value: AuthValue = {
    me,
    loading: query.isPending,
    setMe: (m) => qc.setQueryData(['me'], m),
    logout: async () => {
      try {
        await api('/auth/logout', { method: 'POST' })
      } finally {
        qc.clear()
        qc.setQueryData(['me'], null)
        navigate('/login')
      }
    },
    can: (...roles) => !!me && (me.roles.includes('admin') || roles.some((r) => me.roles.includes(r))),
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}

/** المستخدم الحالي داخل الصفحات المحمية (مضمون الوجود). */
export function useMe(): Me {
  const { me } = useAuth()
  if (!me) throw new Error('useMe without session')
  return me
}
