import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, errorMessage } from '../../lib/api'
import { MIN_PASSWORD_LENGTH, ROLES, ROLE_LABELS, type Role } from '../../lib/domain'
import { fmtDateTime } from '../../lib/format'
import { useDepartments } from '../../lib/queries'
import type { UserRow } from '../../lib/types'
import { Alert, Button, Card, Input, Modal, PageHeader, PageLoader, Select, Table, Td } from '../../components/ui'

interface FormState {
  name: string
  email: string
  departmentId: string
  jobTitle: string
  roles: Role[]
  isActive: boolean
  password: string
}

/** كلمة مرور مؤقتة عشوائية تُسلَّم للمستخدم ويُجبر على تغييرها عند أول دخول. */
function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  const s = Array.from(bytes, (b) => chars[b % chars.length]).join('')
  return `${s.slice(0, 6)}-${s.slice(6)}7`
}

export default function UsersPage() {
  const qc = useQueryClient()
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserRow[]>('/users') })
  const departments = useDepartments()
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null)
  const [resetting, setResetting] = useState<UserRow | null>(null)
  const [form, setForm] = useState<FormState>({ name: '', email: '', departmentId: '', jobTitle: '', roles: ['viewer'], isActive: true, password: '' })
  const [shownPassword, setShownPassword] = useState<{ email: string; password: string } | null>(null)

  const openNew = () => {
    setForm({ name: '', email: '', departmentId: '', jobTitle: '', roles: ['viewer'], isActive: true, password: tempPassword() })
    setEditing('new')
  }
  const openEdit = (u: UserRow) => {
    setForm({ name: u.name, email: u.email, departmentId: u.departmentId ?? '', jobTitle: u.jobTitle ?? '', roles: u.roles, isActive: u.isActive, password: '' })
    setEditing(u)
  }

  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, departmentId: form.departmentId || null }
      return editing === 'new' ? api('/users', { method: 'POST', body }) : api(`/users/${(editing as UserRow).id}`, { method: 'PUT', body })
    },
    onSuccess: async () => {
      if (editing === 'new') setShownPassword({ email: form.email, password: form.password })
      setEditing(null)
      await qc.invalidateQueries({ queryKey: ['users'] })
      qc.invalidateQueries({ queryKey: ['user-options'] })
    },
  })

  const [resetPassword, setResetPassword] = useState('')
  const reset = useMutation({
    mutationFn: () => api(`/users/${resetting!.id}/reset-password`, { method: 'POST', body: { password: resetPassword } }),
    onSuccess: async () => {
      setShownPassword({ email: resetting!.email, password: resetPassword })
      setResetting(null)
      await qc.invalidateQueries({ queryKey: ['users'] })
    },
  })

  const toggleRole = (r: Role) =>
    setForm((f) => ({ ...f, roles: f.roles.includes(r) ? f.roles.filter((x) => x !== r) : [...f.roles, r] }))

  if (users.isPending) return <PageLoader />
  if (users.isError) return <Alert>{users.error.message}</Alert>

  return (
    <>
      <PageHeader title="المستخدمون" subtitle={`${users.data.length} مستخدم`} actions={<Button onClick={openNew}>+ مستخدم جديد</Button>} />
      {shownPassword && (
        <div className="mb-4">
          <Alert kind="success">
            كلمة المرور المؤقتة لـ <span className="ltr">{shownPassword.email}</span>: <code className="ltr rounded bg-white px-2 py-0.5 font-mono">{shownPassword.password}</code>
            <span className="block text-xs">سلّمها للمستخدم بطريقة آمنة؛ سيُطلب منه تغييرها عند أول دخول. لن تظهر مرة أخرى.</span>
          </Alert>
        </div>
      )}
      <Card>
        <Table head={['الاسم', 'البريد', 'الإدارة', 'الأدوار', 'الحالة', 'آخر دخول', '']}>
          {users.data.map((u) => (
            <tr key={u.id} className="hover:bg-slate-50">
              <Td><div className="font-medium">{u.name}</div>{u.jobTitle && <div className="text-xs text-slate-500">{u.jobTitle}</div>}</Td>
              <Td><span className="ltr text-slate-600">{u.email}</span></Td>
              <Td className="text-slate-600">{u.departmentName ?? '—'}</Td>
              <Td className="text-xs text-slate-600">{u.roles.map((r) => ROLE_LABELS[r]).join('، ')}</Td>
              <Td>
                {!u.isActive ? <span className="text-xs text-red-600">معطّل</span>
                  : u.lockedUntil && new Date(u.lockedUntil) > new Date() ? <span className="text-xs text-amber-700">مقفل مؤقتاً</span>
                  : u.mustChangePassword ? <span className="text-xs text-slate-500">بانتظار أول دخول</span>
                  : <span className="text-xs text-emerald-700">نشط</span>}
              </Td>
              <Td className="text-xs whitespace-nowrap text-slate-500">{fmtDateTime(u.lastLoginAt)}</Td>
              <Td>
                <div className="flex gap-1">
                  <Button variant="ghost" className="px-2 py-1" onClick={() => openEdit(u)}>تعديل</Button>
                  <Button variant="ghost" className="px-2 py-1" onClick={() => { reset.reset(); setResetPassword(tempPassword()); setResetting(u) }}>كلمة المرور</Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'مستخدم جديد' : 'تعديل مستخدم'}
        wide
        footer={<><Button busy={save.isPending} onClick={() => save.mutate()}>حفظ</Button><Button variant="secondary" onClick={() => setEditing(null)}>إلغاء</Button></>}
      >
        {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="الاسم" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="البريد الإلكتروني" type="email" dir="ltr" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Select label="الإدارة" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} hint="مطلوبة لمالك الإجراء والمراجع">
            <option value="">بدون</option>
            {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          <Input label="المسمى الوظيفي" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} />
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-700">الأدوار</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {ROLES.map((r) => (
              <label key={r} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-brand-700" checked={form.roles.includes(r)} onChange={() => toggleRole(r)} />
                {ROLE_LABELS[r]}
              </label>
            ))}
          </div>
        </fieldset>
        {editing === 'new' ? (
          <Input label="كلمة المرور المؤقتة" hint={`${MIN_PASSWORD_LENGTH} أحرف على الأقل؛ يُجبر المستخدم على تغييرها`} dir="ltr" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        ) : (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-brand-700" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            الحساب نشط
          </label>
        )}
      </Modal>

      <Modal
        open={resetting !== null}
        onClose={() => setResetting(null)}
        title={`إعادة تعيين كلمة مرور ${resetting?.name ?? ''}`}
        footer={<><Button busy={reset.isPending} onClick={() => reset.mutate()}>تعيين</Button><Button variant="secondary" onClick={() => setResetting(null)}>إلغاء</Button></>}
      >
        {reset.isError && <Alert>{errorMessage(reset.error)}</Alert>}
        <p className="text-sm text-slate-600">ستُنهى جلسات المستخدم الحالية ويُفك القفل إن وُجد، ويُطلب منه تغيير كلمة المرور عند الدخول.</p>
        <Input label="كلمة المرور المؤقتة" dir="ltr" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} />
      </Modal>
    </>
  )
}
