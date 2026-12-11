import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, errorMessage } from '../../lib/api'
import { useDepartments } from '../../lib/queries'
import type { Department } from '../../lib/types'
import { Alert, Button, Card, EmptyState, Input, Modal, PageHeader, PageLoader, Select, Table, Td } from '../../components/ui'

export default function DepartmentsPage() {
  const qc = useQueryClient()
  const q = useDepartments()
  const [editing, setEditing] = useState<Department | 'new' | null>(null)
  const [form, setForm] = useState({ name: '', codePrefix: '', parentId: '' })
  const [error, setError] = useState('')

  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, parentId: form.parentId || null }
      return editing === 'new' ? api('/departments', { method: 'POST', body }) : api(`/departments/${(editing as Department).id}`, { method: 'PUT', body })
    },
    onSuccess: async () => { setEditing(null); await qc.invalidateQueries({ queryKey: ['departments'] }) },
  })
  const remove = useMutation({
    mutationFn: (d: Department) => api(`/departments/${d.id}`, { method: 'DELETE' }),
    onSuccess: () => { setError(''); return qc.invalidateQueries({ queryKey: ['departments'] }) },
    onError: (e) => setError(errorMessage(e)),
  })

  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  const name = (id: string | null) => q.data.find((d) => d.id === id)?.name ?? '—'

  return (
    <>
      <PageHeader
        title="الإدارات"
        subtitle="رمز الإدارة يُستخدم في ترميز الإجراءات، مثل HR-PR-001"
        actions={<Button onClick={() => { save.reset(); setForm({ name: '', codePrefix: '', parentId: '' }); setEditing('new') }}>+ إدارة جديدة</Button>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <Table head={['الإدارة', 'الرمز', 'تتبع لـ', 'المستخدمون', 'الإجراءات', '']} empty={q.data.length === 0 && <EmptyState>أضف أول إدارة للبدء.</EmptyState>}>
          {q.data.map((d) => (
            <tr key={d.id} className="hover:bg-slate-50">
              <Td className="font-medium">{d.name}</Td>
              <Td><span className="ltr font-mono text-xs">{d.codePrefix}</span></Td>
              <Td className="text-slate-600">{name(d.parentId)}</Td>
              <Td>{d.userCount}</Td>
              <Td>{d.procedureCount}</Td>
              <Td>
                <div className="flex gap-1">
                  <Button variant="ghost" className="px-2 py-1" onClick={() => { save.reset(); setForm({ name: d.name, codePrefix: d.codePrefix, parentId: d.parentId ?? '' }); setEditing(d) }}>تعديل</Button>
                  <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => confirm(`حذف «${d.name}»؟`) && remove.mutate(d)}>حذف</Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'إدارة جديدة' : 'تعديل إدارة'}
        footer={<><Button busy={save.isPending} onClick={() => save.mutate()}>حفظ</Button><Button variant="secondary" onClick={() => setEditing(null)}>إلغاء</Button></>}
      >
        {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
        <Input label="اسم الإدارة" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Input label="الرمز" hint="من 2 إلى 6 حروف إنجليزية" dir="ltr" maxLength={6} required value={form.codePrefix} onChange={(e) => setForm({ ...form, codePrefix: e.target.value.toUpperCase() })} />
        <Select label="تتبع لإدارة" value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
          <option value="">لا شيء (إدارة رئيسية)</option>
          {q.data.filter((d) => editing === 'new' || d.id !== (editing as Department | null)?.id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
      </Modal>
    </>
  )
}
