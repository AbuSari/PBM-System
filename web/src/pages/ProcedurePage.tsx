import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, errorMessage } from '../lib/api'
import { fmtDate } from '../lib/format'
import { useCategories, useUserOptions } from '../lib/queries'
import type { ProcedureDetail, VersionDetail } from '../lib/types'
import { Alert, Button, ButtonLink, Card, Input, Modal, PageHeader, PageLoader, Select, Table, Td } from '../components/ui'
import { Code, ProcedureBadge, VersionBadge } from '../components/badges'
import VersionContent from '../components/VersionContent'

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-slate-800">{children}</dd>
    </div>
  )
}

export default function ProcedurePage() {
  const { id } = useParams()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [editOpen, setEditOpen] = useState(false)

  const q = useQuery({ queryKey: ['procedure', id], queryFn: () => api<ProcedureDetail>(`/procedures/${id}`) })
  const current = useQuery({
    queryKey: ['version', q.data?.currentVersionId],
    queryFn: () => api<VersionDetail>(`/versions/${q.data!.currentVersionId}`),
    enabled: !!q.data?.currentVersionId,
  })

  const action = useMutation({
    mutationFn: (path: string) => api<{ versionId?: string }>(`/procedures/${id}/${path}`, { method: 'POST' }),
    onSuccess: async (res, path) => {
      setError('')
      await qc.invalidateQueries({ queryKey: ['procedure', id] })
      qc.invalidateQueries({ queryKey: ['procedures'] })
      if (path === 'drafts' && res?.versionId) navigate(`/versions/${res.versionId}/edit`)
    },
    onError: (e) => setError(errorMessage(e)),
  })

  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  const p = q.data
  const working = p.versions.find((v) => v.id === p.workingVersionId)

  return (
    <>
      <PageHeader
        title={p.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Code>{p.code}</Code><ProcedureBadge status={p.status} /></span>}
        actions={
          <>
            {p.currentVersionId && <ButtonLink to={`/versions/${p.currentVersionId}/print`}>طباعة / PDF</ButtonLink>}
            {p.permissions.canNewDraft && <Button busy={action.isPending && action.variables === 'drafts'} onClick={() => action.mutate('drafts')}>تعديل الإجراء (إصدار جديد)</Button>}
            {p.permissions.canEdit && <Button variant="secondary" onClick={() => setEditOpen(true)}>البيانات الأساسية</Button>}
          </>
        }
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {p.status === 'archived' && <div className="mb-4"><Alert kind="warning">هذا الإجراء مؤرشف ولم يعد سارياً (أُرشف في {fmtDate(p.archivedAt)}).</Alert></div>}
      {working && (
        <div className="mb-4">
          <Alert kind="info">
            يوجد إصدار {working.versionNo} قيد العمل (<VersionBadge status={working.status} />).{' '}
            <Link to={`/versions/${working.id}`} className="font-medium underline">فتح الإصدار</Link>
          </Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {p.currentVersionId ? (
            <Card title={`المحتوى المعتمد — الإصدار ${current.data?.versionNo ?? ''}`}>
              {current.isPending ? <PageLoader /> : current.data ? <VersionContent v={current.data} /> : <Alert>{current.error?.message}</Alert>}
            </Card>
          ) : (
            <Card><p className="text-sm text-slate-600">لم يُنشر هذا الإجراء بعد. {working && <Link className="text-brand-700 underline" to={`/versions/${working.id}`}>افتح المسودة</Link>}</p></Card>
          )}

          <Card title="سجل الإصدارات">
            <Table head={['الإصدار', 'الحالة', 'ملخص التغيير', 'تاريخ السريان', 'أعدّه']}>
              {p.versions.map((v) => (
                <tr key={v.id} className="hover:bg-slate-50">
                  <Td><Link to={`/versions/${v.id}`} className="font-medium text-brand-700 hover:underline">الإصدار {v.versionNo}</Link></Td>
                  <Td><VersionBadge status={v.status} /></Td>
                  <Td className="text-slate-600">{v.changeSummary || (v.versionNo === 1 ? 'الإصدار الأول' : '—')}</Td>
                  <Td className="whitespace-nowrap text-slate-600">{fmtDate(v.effectiveDate)}</Td>
                  <Td className="text-slate-600">{v.createdByName}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="بيانات الإجراء">
            <dl className="grid grid-cols-2 gap-4 lg:grid-cols-1">
              <Meta label="الإدارة المالكة">{p.department.name}</Meta>
              <Meta label="التصنيف">{p.category?.name ?? '—'}</Meta>
              <Meta label="مالك الإجراء">{p.owner.name}</Meta>
              <Meta label="دورة المراجعة">{p.reviewCycleMonths} شهراً</Meta>
              <Meta label="المراجعة الدورية القادمة">{fmtDate(p.nextReviewAt)}</Meta>
              <Meta label="آخر تحديث">{fmtDate(p.updatedAt)}</Meta>
            </dl>
          </Card>
          {(p.permissions.canConfirmReview || p.permissions.canArchive || p.permissions.canRestore) && (
            <Card title="إجراءات">
              <div className="flex flex-col gap-2">
                {p.permissions.canConfirmReview && (
                  <Button variant="secondary" busy={action.isPending && action.variables === 'confirm-review'}
                    onClick={() => confirm('تأكيد أن الإجراء رُوجع ولا يحتاج تعديلاً؟ سيُرحَّل موعد المراجعة القادمة.') && action.mutate('confirm-review')}>
                    تأكيد المراجعة الدورية دون تغيير
                  </Button>
                )}
                {p.permissions.canArchive && (
                  <Button variant="danger" busy={action.isPending && action.variables === 'archive'}
                    onClick={() => confirm('أرشفة الإجراء؟ لن يظهر للموظفين بعد ذلك.') && action.mutate('archive')}>
                    أرشفة الإجراء
                  </Button>
                )}
                {p.permissions.canRestore && <Button variant="secondary" onClick={() => action.mutate('restore')}>استعادة من الأرشيف</Button>}
              </div>
            </Card>
          )}
        </div>
      </div>

      {editOpen && <EditMetaModal p={p} onClose={() => setEditOpen(false)} />}
    </>
  )
}

function EditMetaModal({ p, onClose }: { p: ProcedureDetail; onClose: () => void }) {
  const qc = useQueryClient()
  const categories = useCategories()
  const users = useUserOptions()
  const [form, setForm] = useState({ categoryId: p.category?.id ?? '', ownerId: p.owner.id, reviewCycleMonths: p.reviewCycleMonths })
  const save = useMutation({
    mutationFn: () => api(`/procedures/${p.id}`, { method: 'PUT', body: { ...form, categoryId: form.categoryId || null } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['procedure', p.id] })
      onClose()
    },
  })
  return (
    <Modal open onClose={onClose} title="البيانات الأساسية" footer={<><Button busy={save.isPending} onClick={() => save.mutate()}>حفظ</Button><Button variant="secondary" onClick={onClose}>إلغاء</Button></>}>
      {save.isError && <Alert>{save.error.message}</Alert>}
      <Select label="التصنيف" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
        <option value="">بدون تصنيف</option>
        {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <Select label="مالك الإجراء" value={form.ownerId} onChange={(e) => setForm({ ...form, ownerId: e.target.value })}>
        {users.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </Select>
      <Input label="دورة المراجعة (بالأشهر)" type="number" min={1} max={60} value={form.reviewCycleMonths} onChange={(e) => setForm({ ...form, reviewCycleMonths: Number(e.target.value) })} />
    </Modal>
  )
}
