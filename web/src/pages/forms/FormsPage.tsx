import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { FORM_STATUSES, FORM_STATUS_LABELS } from '../../lib/domain'
import { relativeTime } from '../../lib/format'
import { useDepartments, useFormTemplates, useProducts } from '../../lib/queries'
import type { FormListItem, Paged } from '../../lib/types'
import { Alert, Button, ButtonLink, Card, EmptyState, Input, PageHeader, Select, Spinner, Table, Td } from '../../components/ui'
import { Code, FormBadge } from '../../components/badges'

const SCOPES = [
  { value: '', label: 'كل النماذج المتاحة لي' },
  { value: 'tasks', label: 'بانتظار توقيعي' },
  { value: 'mine', label: 'أعددتها' },
]

export default function FormsPage() {
  const [params, setParams] = useSearchParams()
  const [term, setTerm] = useState(params.get('q') ?? '')
  const templates = useFormTemplates()
  const products = useProducts()
  const departments = useDepartments()

  const page = Number(params.get('page') ?? '1') || 1
  const queryString = new URLSearchParams(params)
  queryString.set('page', String(page))
  queryString.set('pageSize', '20')

  const list = useQuery({
    queryKey: ['forms', queryString.toString()],
    queryFn: () => api<Paged<FormListItem>>(`/forms?${queryString}`),
    placeholderData: keepPreviousData,
  })

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setParams(next)
  }
  const goTo = (n: number) => {
    const next = new URLSearchParams(params)
    next.set('page', String(n))
    setParams(next)
  }
  const search = (e: FormEvent) => {
    e.preventDefault()
    update('q', term.trim())
  }
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1

  return (
    <>
      <PageHeader
        title="النماذج الإلكترونية"
        subtitle="نماذج هندسة وتطوير المنتجات بتوقيعات إلكترونية وسجل عمليات"
        actions={<ButtonLink to="/forms/new" variant="primary">+ نموذج جديد</ButtonLink>}
      />

      {templates.data && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {templates.data.map((t) => (
            <Link key={t.key} to={`/forms/new?template=${t.key}`}
              className="group rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition-colors hover:border-brand-600">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-800 group-hover:text-brand-800">{t.title}</span>
                <span className="ltr font-mono text-xs text-slate-400">{t.prefix}</span>
              </div>
              <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-slate-500">{t.purpose}</p>
            </Link>
          ))}
        </div>
      )}

      <Card>
        <form onSubmit={search} className="mb-4 flex gap-2">
          <Input type="search" placeholder="ابحث بالرقم المرجعي أو المنتج أو مرجع الموافقة الإلكترونية" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="بحث" />
          <Button type="submit">بحث</Button>
        </form>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Select aria-label="النطاق" value={params.get('scope') ?? ''} onChange={(e) => update('scope', e.target.value)}>
            {SCOPES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
          <Select aria-label="نوع النموذج" value={params.get('template') ?? ''} onChange={(e) => update('template', e.target.value)}>
            <option value="">كل الأنواع</option>
            {templates.data?.map((t) => <option key={t.key} value={t.key}>{t.title}</option>)}
          </Select>
          <Select aria-label="الحالة" value={params.get('status') ?? ''} onChange={(e) => update('status', e.target.value)}>
            <option value="">كل الحالات</option>
            {FORM_STATUSES.map((s) => <option key={s} value={s}>{FORM_STATUS_LABELS[s]}</option>)}
          </Select>
          <Select aria-label="المنتج" value={params.get('productId') ?? ''} onChange={(e) => update('productId', e.target.value)}>
            <option value="">كل المنتجات</option>
            {products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <Select aria-label="الإدارة المعنية" value={params.get('departmentId') ?? ''} onChange={(e) => update('departmentId', e.target.value)}>
            <option value="">كل الإدارات</option>
            {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </div>

        {list.isError && <Alert>{list.error.message}</Alert>}
        {list.isPending ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : list.data && (
          <>
            <Table
              head={['الرقم المرجعي', 'النموذج', 'المنتج', 'الإدارة المعنية', 'المعدّ', 'الحالة', 'آخر تحديث']}
              empty={list.data.items.length === 0 && <EmptyState>لا توجد نماذج مطابقة.</EmptyState>}
            >
              {list.data.items.map((f) => (
                <tr key={f.id} className="hover:bg-slate-50">
                  <Td><Link to={`/forms/${f.id}`} className="hover:underline"><Code>{f.refNo}</Code></Link></Td>
                  <Td><Link to={`/forms/${f.id}`} className="font-medium text-slate-800 hover:text-brand-700">{f.templateTitle}</Link></Td>
                  <Td>{f.productName}</Td>
                  <Td className="text-slate-600">{f.departmentName}</Td>
                  <Td className="text-slate-600">{f.createdByName}</Td>
                  <Td>
                    <FormBadge status={f.status} />
                    {f.status === 'in_progress' && f.currentStage && (
                      <div className="mt-1 text-xs text-slate-500">{f.currentStage}{f.currentAssigneeName && `: ${f.currentAssigneeName}`}</div>
                    )}
                  </Td>
                  <Td className="text-xs whitespace-nowrap text-slate-500">{relativeTime(f.updatedAt)}</Td>
                </tr>
              ))}
            </Table>
            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
                <span>{list.data.total} نموذجاً</span>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" disabled={page <= 1} onClick={() => goTo(page - 1)}>السابق</Button>
                  <span>صفحة {page} من {totalPages}</span>
                  <Button variant="secondary" disabled={page >= totalPages} onClick={() => goTo(page + 1)}>التالي</Button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  )
}
