import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useMe } from '../auth'
import { api, errorMessage } from '../lib/api'
import { MIN_PASSWORD_LENGTH } from '../lib/domain'
import { Alert, Button, Card, Input, PageHeader } from '../components/ui'

export default function ChangePasswordPage() {
  const me = useMe()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' })
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (form.newPassword !== form.confirm) return setError('كلمتا المرور غير متطابقتين')
    setBusy(true)
    try {
      await api('/auth/change-password', { method: 'POST', body: form })
      setDone(true)
      setForm({ currentPassword: '', newPassword: '', confirm: '' })
      if (me.mustChangePassword) {
        await qc.invalidateQueries({ queryKey: ['me'] })
        navigate('/', { replace: true })
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-lg">
      <PageHeader title="تغيير كلمة المرور" />
      {me.mustChangePassword && <div className="mb-4"><Alert kind="warning">يجب تغيير كلمة المرور المؤقتة قبل استخدام النظام.</Alert></div>}
      <Card>
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {done && <Alert kind="success">تم تغيير كلمة المرور، وأُنهيت جلساتك على الأجهزة الأخرى.</Alert>}
          <Input label="كلمة المرور الحالية" type="password" dir="ltr" autoComplete="current-password" required value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
          <Input label="كلمة المرور الجديدة" hint={`${MIN_PASSWORD_LENGTH} أحرف على الأقل، تحتوي حروفاً وأرقاماً`} type="password" dir="ltr" autoComplete="new-password" required value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
          <Input label="تأكيد كلمة المرور الجديدة" type="password" dir="ltr" autoComplete="new-password" required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
          <Button type="submit" busy={busy}>حفظ</Button>
        </form>
      </Card>
    </div>
  )
}
