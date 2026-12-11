import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, errorMessage } from '../../lib/api'
import { useCategories } from '../../lib/queries'
import type { Category } from '../../lib/types'
import { Alert, Button, Card, EmptyState, Input, Modal, PageHeader, PageLoader, Table, Td, TextArea } from '../../components/ui'

export default function CategoriesPage() {
  const qc = useQueryClient()
  const q = useCategories()
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const [form, setForm] = useState({ name: '', description: '' })
  const [error, setError] = useState('')

  const save = useMutation({
    mutationFn: () => editing === 'new' ? api('/categories', { method: 'POST', body: form }) : api(`/categories/${(editing as Category).id}`, { method: 'PUT', body: form }),
    onSuccess: async () => { setEditing(null); await qc.invalidateQueries({ queryKey: ['categories'] }) },
  })
  const remove = useMutation({
    mutationFn: (c: Category) => api(`/categories/${c.id}`, { method: 'DELETE' }),
    onSuccess: () => { setError(''); return qc.invalidateQueries({ queryKey: ['categories'] }) },
    onError: (e) => setError(errorMessage(e)),
  })

  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>

  return (
    <>
      <PageHeader title="التصنيفات" subtitle="تصنيف الإجراءات لتسهيل التصفح (مثل: مالية، موارد بشرية، تقنية)"
        actions={<Button onClick={() => { save.reset(); setForm({ name: '', description: '' }); setEditing('new') }}>+ تصنيف جديد</Button>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <Table head={['التصنيف', 'الوصف', 'الإجراءات', '']} empty={q.data.length === 0 && <EmptyState>لا توجد تصنيفات.</EmptyState>}>
          {q.data.map((c) => (
            <tr key={c.id} className="hover:bg-slate-50">
              <Td className="font-medium">{c.name}</Td>
              <Td className="text-slate-600">{c.description || '—'}</Td>
              <Td>{c.procedureCount}</Td>
              <Td>
                <div className="flex gap-1">
                  <Button variant="ghost" className="px-2 py-1" onClick={() => { save.reset(); setForm({ name: c.name, description: c.description ?? '' }); setEditing(c) }}>تعديل</Button>
                  <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => confirm(`حذف «${c.name}»؟ ستبقى الإجراءات بلا تصنيف.`) && remove.mutate(c)}>حذف</Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'تصنيف جديد' : 'تعديل تصنيف'}
        footer={<><Button busy={save.isPending} onClick={() => save.mutate()}>حفظ</Button><Button variant="secondary" onClick={() => setEditing(null)}>إلغاء</Button></>}>
        {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
        <Input label="الاسم" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <TextArea label="الوصف" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </Modal>
    </>
  )
}
