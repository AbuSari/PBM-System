import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useAuth } from '../auth'
import { api } from '../lib/api'
import { fmtDate } from '../lib/format'
import { useCategories, useDepartments } from '../lib/queries'
import type { Paged, ProcedureListItem } from '../lib/types'
import { Alert, Button, ButtonLink, Card, EmptyState, Input, PageHeader, Select, Spinner, Table, Td } from '../components/ui'
import { Code, ProcedureBadge, VersionBadge } from '../components/badges'

export default function ProceduresPage() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const [term, setTerm] = useState(params.get('q') ?? '')
  const departments = useDepartments()
  const categories = useCategories()

  const page = Number(params.get('page') ?? '1') || 1
  const queryString = new URLSearchParams(params)
  queryString.set('page', String(page))
  queryString.set('pageSize', '20')

  const list = useQuery({
    queryKey: ['procedures', queryString.toString()],
    queryFn: () => api<Paged<ProcedureListItem>>(`/procedures?${queryString}`),
    placeholderData: keepPreviousData,
  })

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    next.delete('page')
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
        title="دليل الإجراءات"
        subtitle="ابحث في الإجراءات المعتمدة بالعنوان أو الرمز أو المحتوى"
        actions={can('quality', 'author') && <ButtonLink to="/procedures/new" variant="primary">+ إجراء جديد</ButtonLink>}
      />
      <Card>
        <form onSubmit={search} className="mb-4 flex gap-2">
          <Input type="search" placeholder="ابحث… مثال: صرف، توظيف، HR-PR-001" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="بحث" />
          <Button type="submit">بحث</Button>
        </form>
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <Select aria-label="الإدارة" value={params.get('departmentId') ?? ''} onChange={(e) => update('departmentId', e.target.value)}>
            <option value="">كل الإدارات</option>
            {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          <Select aria-label="التصنيف" value={params.get('categoryId') ?? ''} onChange={(e) => update('categoryId', e.target.value)}>
            <option value="">كل التصنيفات</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select aria-label="الحالة" value={params.get('status') ?? ''} onChange={(e) => update('status', e.target.value)}>
            <option value="">الكل (عدا المؤرشف)</option>
            <option value="published">منشور</option>
            <option value="draft">لم يُنشر بعد</option>
            <option value="archived">مؤرشف</option>
          </Select>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="size-4 accent-brand-700" checked={params.get('mine') === 'true'} onChange={(e) => update('mine', e.target.checked ? 'true' : '')} />
            إجراءاتي فقط
          </label>
        </div>

        {list.isError && <Alert>{list.error.message}</Alert>}
        {list.isPending ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : (
          <Table
            head={['الرمز', 'العنوان', 'الإدارة', 'الحالة', 'الإصدار', 'المراجعة القادمة']}
            empty={list.data?.items.length === 0 && <EmptyState>لا توجد نتائج مطابقة.</EmptyState>}
          >
            {list.data?.items.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50">
                <Td><Code>{p.code}</Code></Td>
                <Td>
                  <Link to={`/procedures/${p.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{p.title}</Link>
                  {p.categoryName && <div className="text-xs text-slate-500">{p.categoryName}</div>}
                </Td>
                <Td className="text-slate-600">{p.departmentName}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    <ProcedureBadge status={p.status} />
                    {p.workingStatus && p.status === 'published' && <VersionBadge status={p.workingStatus} />}
                  </div>
                </Td>
                <Td className="text-slate-600">{p.currentVersionNo ?? '—'}</Td>
                <Td className="whitespace-nowrap text-slate-600">{fmtDate(p.nextReviewAt)}</Td>
              </tr>
            ))}
          </Table>
        )}

        {list.data && list.data.total > list.data.pageSize && (
          <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
            <span>{list.data.total} إجراء</span>
            <div className="flex gap-2">
              <Button variant="secondary" disabled={page <= 1} onClick={() => { const n = new URLSearchParams(params); n.set('page', String(page - 1)); setParams(n) }}>السابق</Button>
              <span className="self-center">صفحة {page} من {totalPages}</span>
              <Button variant="secondary" disabled={page >= totalPages} onClick={() => { const n = new URLSearchParams(params); n.set('page', String(page + 1)); setParams(n) }}>التالي</Button>
            </div>
          </div>
        )}
      </Card>
    </>
  )
}
