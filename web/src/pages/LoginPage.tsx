import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../auth'
import { api, errorMessage } from '../lib/api'
import type { Me } from '../lib/types'
import { Alert, Button, Input, PageLoader } from '../components/ui'
import AuthShell from './AuthShell'

export default function LoginPage() {
  const { me, loading, setMe } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const setup = useQuery({ queryKey: ['setup-status'], queryFn: () => api<{ required: boolean }>('/setup/status') })

  if (loading) return <PageLoader />
  if (me) return <Navigate to={from} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const result = await api<Me>('/auth/login', { method: 'POST', body: { email, password } })
      setMe(result)
      navigate(result.mustChangePassword ? '/account/password' : from, { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="نظام توثيق الإجراءات" subtitle="سجّل الدخول للمتابعة">
      <form onSubmit={submit} className="space-y-4">
        {setup.data?.required && (
          <Alert kind="info">
            النظام لم يُهيَّأ بعد. <Link to="/setup" className="font-medium underline">ابدأ التهيئة</Link>
          </Alert>
        )}
        {error && <Alert>{error}</Alert>}
        <Input label="البريد الإلكتروني" type="email" dir="ltr" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input label="كلمة المرور" type="password" dir="ltr" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" busy={busy} className="w-full">دخول</Button>
        <p className="text-center text-xs text-slate-500">
          نسيت كلمة المرور؟ تواصل مع مدير النظام لإعادة تعيينها.
          <br />
          <Link to="/recover" className="underline">أنت مدير النظام؟ استعد حسابك برمز التهيئة</Link>
        </p>
      </form>
    </AuthShell>
  )
}
