import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../auth'
import { api, errorMessage } from '../lib/api'
import { MIN_PASSWORD_LENGTH } from '../lib/domain'
import type { Me } from '../lib/types'
import { Alert, Button, Input, PageLoader } from '../components/ui'
import AuthShell from './AuthShell'

export default function SetupPage() {
  const { setMe } = useAuth()
  const navigate = useNavigate()
  const status = useQuery({ queryKey: ['setup-status'], queryFn: () => api<{ required: boolean; enabled: boolean }>('/setup/status') })
  const [form, setForm] = useState({ token: '', orgName: '', name: '', email: '', password: '', confirm: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (status.isPending) return <PageLoader />
  if (status.data && !status.data.required) return <Navigate to="/login" replace />

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (form.password !== form.confirm) return setError('كلمتا المرور غير متطابقتين')
    setBusy(true)
    try {
      const me = await api<Me>('/setup', { method: 'POST', body: form })
      setMe(me)
      navigate('/admin/departments', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="تهيئة النظام" subtitle="إنشاء حساب مدير النظام الأول">
      <form onSubmit={submit} className="space-y-4">
        {status.data && !status.data.enabled && <Alert kind="warning">التهيئة غير مفعّلة: أضف المتغير SETUP_TOKEN في متغيرات البيئة لمشروع Netlify ثم أعد النشر.</Alert>}
        {error && <Alert>{error}</Alert>}
        <Input label="رمز التهيئة" hint="تجده في Netlify ضمن متغيرات البيئة (Environment variables) باسم SETUP_TOKEN" dir="ltr" required value={form.token} onChange={set('token')} />
        <Input label="اسم الجهة" placeholder="مثال: شركة ..." value={form.orgName} onChange={set('orgName')} />
        <Input label="اسمك" required value={form.name} onChange={set('name')} />
        <Input label="البريد الإلكتروني" type="email" dir="ltr" autoComplete="username" required value={form.email} onChange={set('email')} />
        <Input label="كلمة المرور" hint={`${MIN_PASSWORD_LENGTH} أحرف على الأقل، تحتوي حروفاً وأرقاماً`} type="password" dir="ltr" autoComplete="new-password" required value={form.password} onChange={set('password')} />
        <Input label="تأكيد كلمة المرور" type="password" dir="ltr" autoComplete="new-password" required value={form.confirm} onChange={set('confirm')} />
        <Button type="submit" busy={busy} className="w-full">إنشاء الحساب والبدء</Button>
      </form>
    </AuthShell>
  )
}
