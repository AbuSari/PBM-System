import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useAuth, useMe } from '../../auth'
import { api, errorMessage } from '../../lib/api'
import { fmtDate } from '../../lib/format'
import { useDepartments, useFormTemplates, useProducts } from '../../lib/queries'
import type { Paged, ProcedureListItem } from '../../lib/types'
import { Alert, Button, Card, PageHeader, PageLoader, Select } from '../../components/ui'

export default function NewFormPage() {
  const me = useMe()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const templates = useFormTemplates()
  const products = useProducts()
  const departments = useDepartments()
  const procedures = useQuery({
    queryKey: ['procedures', 'published-options'],
    queryFn: () => api<Paged<ProcedureListItem>>('/procedures?status=published&pageSize=100'),
    staleTime: 60_000,
  })
  const [form, setForm] = useState({ productId: '', departmentId: '', procedureId: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (templates.isPending) return <PageLoader />
  if (templates.isError) return <Alert>{templates.error.message}</Alert>
  const selectedKey = params.get('template') ?? ''
  const template = templates.data.find((t) => t.key === selectedKey)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!template) return
    setError('')
    setBusy(true)
    try {
      const res = await api<{ id: string }>('/forms', {
        method: 'POST',
        body: {
          templateKey: template.key,
          productId: form.productId || null,
          departmentId: form.departmentId || null,
          procedureId: form.procedureId || null,
        },
      })
      navigate(`/forms/${res.id}/edit`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const noProducts = products.data !== undefined && products.data.length === 0

  return (
    <div className="max-w-4xl">
      <div className="mb-2 text-sm">
        <Link to="/forms" className="text-brand-700 hover:underline">→ النماذج الإلكترونية</Link>
      </div>
      <PageHeader title="نموذج جديد" subtitle="اختر نوع النموذج والمنتج، ويولّد النظام الرقم المرجعي وتاريخ الإنشاء آلياً." />

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        {templates.data.map((t) => {
          const active = t.key === selectedKey
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setParams({ template: t.key }, { replace: true })}
              aria-pressed={active}
              className={`rounded-xl border bg-white p-4 text-right shadow-xs transition-colors ${active ? 'border-brand-600 ring-2 ring-brand-600/20' : 'border-slate-200 hover:border-slate-400'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">{t.title}</span>
                <span className="ltr font-mono text-xs text-slate-400">{t.prefix}</span>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-slate-500">{t.purpose}</p>
            </button>
          )
        })}
      </div>

      {template && (
        <Card title={template.title}>
          <form onSubmit={submit} className="space-y-5">
            {error && <Alert>{error}</Alert>}
            {noProducts && (
              <Alert kind="warning">
                لا توجد منتجات في سجل المنتجات بعد.{' '}
                {can('quality') ? <Link to="/admin/products" className="font-medium underline">أضف المنتجات</Link> : 'اطلب من مسؤول الجودة أو مدير النظام إضافتها.'}
              </Alert>
            )}

            <dl className="grid gap-3 rounded-lg bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <div><dt className="text-slate-500">الرقم المرجعي</dt><dd className="mt-0.5">يولَّد عند الإنشاء (<span className="ltr font-mono">{template.prefix}-{new Date().getFullYear()}-####</span>)</dd></div>
              <div><dt className="text-slate-500">تاريخ الإنشاء</dt><dd className="mt-0.5">{fmtDate(new Date().toISOString())}</dd></div>
              <div><dt className="text-slate-500">معدّ النموذج</dt><dd className="mt-0.5">{me.name}</dd></div>
              <div><dt className="text-slate-500">إدارة المعدّ</dt><dd className="mt-0.5">{me.departmentName ?? '—'}</dd></div>
              <div className="sm:col-span-2"><dt className="text-slate-500">المرجع المرتبط</dt><dd className="mt-0.5">{template.reference}</dd></div>
            </dl>

            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="المنتج *" hint="من سجل منتجات الجهة" required value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
                <option value="">اختر…</option>
                {products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ''}</option>)}
              </Select>
              <Select label="الإدارة المعنية *" required value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
                <option value="">اختر…</option>
                {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <div className="sm:col-span-2">
                <Select label="الإجراء المرتبط في دليل الإجراءات (اختياري)" value={form.procedureId} onChange={(e) => setForm({ ...form, procedureId: e.target.value })}>
                  <option value="">بدون</option>
                  {procedures.data?.items.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.title}</option>)}
                </Select>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-700">المراجعة والتوثيق</h3>
              <ol className="space-y-1.5 text-sm">
                <li className="flex gap-2"><span className="font-medium text-slate-800">{template.preparer.label}:</span><span className="text-slate-600">{template.preparer.role} (أنت)</span></li>
                {template.stages.map((s) => (
                  <li key={s.key} className="flex gap-2"><span className="font-medium text-slate-800">{s.label}:</span><span className="text-slate-600">{s.role}</span></li>
                ))}
              </ol>
              <p className="mt-2 text-xs text-slate-500">تحدد أسماء المكلّفين بكل مرحلة عند إرسال النموذج للتوقيع.</p>
            </div>

            <Button type="submit" busy={busy} disabled={noProducts}>إنشاء النموذج ومتابعة التعبئة</Button>
          </form>
        </Card>
      )}
    </div>
  )
}
