import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAuth } from '../auth'
import { api, errorMessage } from '../lib/api'
import { MIN_PASSWORD_LENGTH } from '../lib/domain'
import type { Me } from '../lib/types'
import { Alert, Button, Input } from '../components/ui'
import AuthShell from './AuthShell'

/** استعادة حساب مدير النظام برمز التهيئة عند نسيان كلمة المرور. */
export default function RecoverPage() {
  const { setMe } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ token: '', email: '', password: '', confirm: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (form.password !== form.confirm) return setError('كلمتا المرور غير متطابقتين')
    setBusy(true)
    try {
      const me = await api<Me>('/setup/recover', {
        method: 'POST',
        body: { token: form.token, email: form.email, password: form.password },
      })
      setMe(me)
      navigate('/', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="استعادة حساب مدير النظام" subtitle="لمدير النظام فقط، برمز التهيئة">
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Input label="رمز التهيئة" hint="تجده في Netlify ضمن متغيرات البيئة (Environment variables) باسم SETUP_TOKEN" dir="ltr" autoComplete="off" required value={form.token} onChange={set('token')} />
        <Input label="البريد الإلكتروني لحساب المدير" type="email" dir="ltr" autoComplete="username" required value={form.email} onChange={set('email')} />
        <Input label="كلمة المرور الجديدة" hint={`${MIN_PASSWORD_LENGTH} أحرف على الأقل، تحتوي حروفاً وأرقاماً`} type="password" dir="ltr" autoComplete="new-password" required value={form.password} onChange={set('password')} />
        <Input label="تأكيد كلمة المرور" type="password" dir="ltr" autoComplete="new-password" required value={form.confirm} onChange={set('confirm')} />
        <Button type="submit" busy={busy} className="w-full">تعيين كلمة المرور والدخول</Button>
        <p className="text-center text-xs text-slate-500">
          <Link to="/login" className="underline">العودة لتسجيل الدخول</Link>
        </p>
      </form>
    </AuthShell>
  )
}
