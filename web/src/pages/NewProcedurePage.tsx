import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useAuth, useMe } from '../auth'
import { api, errorMessage } from '../lib/api'
import { useCategories, useDepartments, useUserOptions } from '../lib/queries'
import { Alert, Button, Card, Input, PageHeader, Select } from '../components/ui'

export default function NewProcedurePage() {
  const me = useMe()
  const { can } = useAuth()
  const navigate = useNavigate()
  const departments = useDepartments()
  const categories = useCategories()
  const users = useUserOptions()
  const all = can('quality')
  const allowed = (departments.data ?? []).filter((d) => all || d.id === me.departmentId)
  const [form, setForm] = useState({ title: '', departmentId: me.departmentId ?? '', categoryId: '', ownerId: me.id, reviewCycleMonths: 12 })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!can('quality', 'author')) return <Alert>لا تملك صلاحية إنشاء إجراءات.</Alert>

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const res = await api<{ versionId: string }>('/procedures', {
        method: 'POST',
        body: { ...form, categoryId: form.categoryId || null, departmentId: form.departmentId || null },
      })
      navigate(`/versions/${res.versionId}/edit`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-2xl">
      <PageHeader title="إجراء جديد" subtitle="أدخل البيانات الأساسية، ثم تنتقل لتحرير محتوى الإجراء وخطواته." />
      <Card>
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {!all && !me.departmentId && <Alert kind="warning">حسابك غير مرتبط بإدارة؛ اطلب من مدير النظام ربطه أولاً.</Alert>}
          <Input label="عنوان الإجراء" required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="مثال: إجراء طلب إجازة" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="الإدارة المالكة" required value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} hint="تحدد بادئة رمز الإجراء">
              <option value="">اختر…</option>
              {allowed.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.codePrefix})</option>)}
            </Select>
            <Select label="التصنيف" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
              <option value="">بدون تصنيف</option>
              {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Select label="مالك الإجراء" value={form.ownerId} onChange={(e) => setForm({ ...form, ownerId: e.target.value })}>
              {users.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
            <Input label="دورة المراجعة (بالأشهر)" type="number" min={1} max={60} value={form.reviewCycleMonths} onChange={(e) => setForm({ ...form, reviewCycleMonths: Number(e.target.value) })} />
          </div>
          <Button type="submit" busy={busy}>إنشاء ومتابعة التحرير</Button>
        </form>
      </Card>
    </div>
  )
}
