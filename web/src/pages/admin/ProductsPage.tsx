import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, errorMessage } from '../../lib/api'
import { useDepartments, useProducts } from '../../lib/queries'
import type { Product } from '../../lib/types'
import { Alert, Button, Card, EmptyState, Input, Modal, PageHeader, PageLoader, Select, Table, Td, TextArea } from '../../components/ui'

const emptyForm = { name: '', code: '', description: '', departmentId: '', isActive: true }

/** سجل منتجات الجهة: يُختار منه المنتج في النماذج الإلكترونية. */
export default function ProductsPage() {
  const qc = useQueryClient()
  const q = useProducts(true)
  const departments = useDepartments()
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState('')

  const refresh = () => qc.invalidateQueries({ queryKey: ['products'] })
  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, departmentId: form.departmentId || null }
      return editing === 'new'
        ? api('/products', { method: 'POST', body })
        : api(`/products/${(editing as Product).id}`, { method: 'PUT', body })
    },
    onSuccess: async () => { setEditing(null); await refresh() },
  })
  const remove = useMutation({
    mutationFn: (p: Product) => api(`/products/${p.id}`, { method: 'DELETE' }),
    onSuccess: () => { setError(''); return refresh() },
    onError: (e) => setError(errorMessage(e)),
  })

  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>

  const openEdit = (p: Product | 'new') => {
    save.reset()
    setForm(p === 'new' ? emptyForm : {
      name: p.name, code: p.code ?? '', description: p.description, departmentId: p.departmentId ?? '', isActive: p.isActive,
    })
    setEditing(p)
  }

  return (
    <>
      <PageHeader
        title="سجل المنتجات"
        subtitle="منتجات الجهة التي تُختار في النماذج الإلكترونية (تحليل المتطلبات، اعتماد التصميم، الاختبار والقبول، التسليم)"
        actions={<Button onClick={() => openEdit('new')}>+ منتج جديد</Button>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <Table head={['المنتج', 'الرمز', 'الإدارة المالكة', 'النماذج', 'الحالة', '']} empty={q.data.length === 0 && <EmptyState>لا توجد منتجات بعد.</EmptyState>}>
          {q.data.map((p) => (
            <tr key={p.id} className="hover:bg-slate-50">
              <Td>
                <div className="font-medium">{p.name}</div>
                {p.description && <div className="text-xs text-slate-500">{p.description}</div>}
              </Td>
              <Td>{p.code ? <span className="ltr font-mono text-xs">{p.code}</span> : '—'}</Td>
              <Td className="text-slate-600">{p.departmentName ?? '—'}</Td>
              <Td>{p.recordCount}</Td>
              <Td>{p.isActive ? <span className="text-emerald-700">نشط</span> : <span className="text-slate-400">معطّل</span>}</Td>
              <Td>
                <div className="flex gap-1">
                  <Button variant="ghost" className="px-2 py-1" onClick={() => openEdit(p)}>تعديل</Button>
                  {p.recordCount === 0 && (
                    <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => confirm(`حذف «${p.name}»؟`) && remove.mutate(p)}>حذف</Button>
                  )}
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'منتج جديد' : 'تعديل منتج'}
        footer={<><Button busy={save.isPending} onClick={() => save.mutate()}>حفظ</Button><Button variant="secondary" onClick={() => setEditing(null)}>إلغاء</Button></>}
      >
        {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
        <Input label="اسم المنتج" required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Input label="رمز المنتج (اختياري)" hint="حروف إنجليزية وأرقام وشرطات، مثل HR-PORTAL" dir="ltr" maxLength={30} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        <Select label="الإدارة المالكة (اختياري)" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
          <option value="">بدون</option>
          {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
        <TextArea label="الوصف" rows={3} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="size-4 accent-brand-700" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
          نشط (يظهر عند إنشاء النماذج)
        </label>
      </Modal>
    </>
  )
}
