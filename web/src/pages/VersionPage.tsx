import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMe } from '../auth'
import { api, errorMessage } from '../lib/api'
import { fmtDate, fmtDateTime } from '../lib/format'
import type { VersionDetail } from '../lib/types'
import { Alert, Button, ButtonLink, Card, Modal, PageHeader, PageLoader, TextArea } from '../components/ui'
import { Code, VersionBadge } from '../components/badges'
import VersionContent from '../components/VersionContent'
import ApprovalTimeline from '../components/ApprovalTimeline'

type Dialog = null | { kind: 'submit' | 'withdraw' } | { kind: 'review' | 'approve'; decision: 'approve' | 'reject' }

export default function VersionPage() {
  const { id } = useParams()
  const me = useMe()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [comment, setComment] = useState('')
  const [notice, setNotice] = useState('')

  const q = useQuery({ queryKey: ['version', id], queryFn: () => api<VersionDetail>(`/versions/${id}`) })

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['version', id] })
    qc.invalidateQueries({ queryKey: ['procedure'] })
    qc.invalidateQueries({ queryKey: ['dashboard'] })
    qc.invalidateQueries({ queryKey: ['procedures'] })
  }

  const transition = useMutation({
    mutationFn: async (d: NonNullable<Dialog>) => {
      const v = q.data!
      const body = 'decision' in d ? { decision: d.decision, comment, rowVersion: v.rowVersion } : { comment, rowVersion: v.rowVersion }
      return api<{ status: string }>(`/versions/${id}/${d.kind}`, { method: 'POST', body })
    },
    onSuccess: async (res) => {
      setDialog(null)
      setComment('')
      setNotice(
        res.status === 'published' ? 'تم اعتماد الإصدار ونشره.' :
        res.status === 'draft' ? 'أُعيد الإصدار إلى المسودة.' :
        res.status === 'pending_approval' ? 'أُحيل الإصدار للاعتماد.' : 'أُرسل الإصدار للمراجعة.',
      )
      await refresh()
    },
  })

  const remove = useMutation({
    mutationFn: () => api<{ procedureDeleted: boolean }>(`/versions/${id}`, { method: 'DELETE' }),
    onSuccess: async (res) => {
      qc.invalidateQueries({ queryKey: ['procedures'] })
      navigate(res.procedureDeleted ? '/procedures' : `/procedures/${q.data!.procedureId}`)
    },
  })

  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  const v = q.data
  const p = v.procedure
  const perms = v.permissions
  const isCurrent = p.currentVersionId === v.id

  const openDialog = (d: NonNullable<Dialog>) => {
    transition.reset()
    setComment('')
    setDialog(d)
  }

  const dialogTitle = !dialog ? '' :
    !('decision' in dialog) ? (dialog.kind === 'submit' ? 'إرسال للاعتماد' : 'سحب الإصدار للتعديل') :
    dialog.decision === 'reject' ? 'إعادة للتعديل' :
    dialog.kind === 'review' ? 'الموافقة على المراجعة' : 'اعتماد ونشر الإصدار'

  return (
    <>
      <div className="mb-2 text-sm">
        <Link to={`/procedures/${p.id}`} className="text-brand-700 hover:underline">→ {p.title}</Link>
      </div>
      <PageHeader
        title={v.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Code>{p.code}</Code>
            <span>الإصدار {v.versionNo}</span>
            <VersionBadge status={v.status} />
            {isCurrent && <span className="text-xs text-emerald-700">(الإصدار الساري)</span>}
          </span>
        }
        actions={
          <>
            {perms.canEdit && <ButtonLink to={`/versions/${v.id}/edit`} variant="primary">تحرير</ButtonLink>}
            {perms.canSubmit && <Button variant="secondary" onClick={() => openDialog({ kind: 'submit' })}>إرسال للاعتماد</Button>}
            {perms.canReview && (
              <>
                <Button onClick={() => openDialog({ kind: 'review', decision: 'approve' })}>موافقة وإحالة للاعتماد</Button>
                <Button variant="danger" onClick={() => openDialog({ kind: 'review', decision: 'reject' })}>إعادة للتعديل</Button>
              </>
            )}
            {perms.canApprove && (
              <>
                <Button onClick={() => openDialog({ kind: 'approve', decision: 'approve' })}>اعتماد ونشر</Button>
                <Button variant="danger" onClick={() => openDialog({ kind: 'approve', decision: 'reject' })}>إعادة للتعديل</Button>
              </>
            )}
            {perms.canWithdraw && <Button variant="secondary" onClick={() => openDialog({ kind: 'withdraw' })}>سحب للتعديل</Button>}
            <ButtonLink to={`/versions/${v.id}/print`}>طباعة / PDF</ButtonLink>
            {perms.canDelete && (
              <Button variant="danger" busy={remove.isPending}
                onClick={() => confirm(p.currentVersionId ? 'حذف هذه المسودة؟' : 'حذف المسودة؟ الإجراء لم يُنشر قط وسيُحذف بالكامل.') && remove.mutate()}>
                حذف المسودة
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 space-y-3">
        {notice && <Alert kind="success">{notice}</Alert>}
        {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}
        {v.status === 'superseded' && <Alert kind="warning">هذا إصدار قديم مُستبدَل وليس سارياً. {p.currentVersionId && <Link className="font-medium underline" to={`/versions/${p.currentVersionId}`}>عرض الإصدار الساري</Link>}</Alert>}
        {v.status === 'in_review' && v.createdBy.id === me.id && <Alert kind="info">الإصدار بانتظار مراجعة مدير الإدارة.</Alert>}
        {v.status === 'pending_approval' && v.createdBy.id === me.id && <Alert kind="info">الإصدار بانتظار الاعتماد النهائي.</Alert>}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          {v.changeSummary && (
            <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
              <span className="font-semibold text-amber-900">ملخص التغيير: </span>
              <span className="whitespace-pre-wrap text-amber-900">{v.changeSummary}</span>
            </div>
          )}
          <VersionContent v={v} />
        </Card>
        <div className="space-y-6">
          <Card title="بيانات الإصدار">
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-slate-500">الإدارة</dt><dd>{p.department.name}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">مالك الإجراء</dt><dd>{p.owner.name}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">أعدّه</dt><dd>{v.createdBy.name}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">تاريخ السريان</dt><dd>{fmtDate(v.effectiveDate)}</dd></div>
              {v.approvedBy && <div className="flex justify-between gap-2"><dt className="text-slate-500">اعتمده</dt><dd>{v.approvedBy.name}</dd></div>}
              {v.publishedAt && <div className="flex justify-between gap-2"><dt className="text-slate-500">تاريخ النشر</dt><dd>{fmtDateTime(v.publishedAt)}</dd></div>}
              <div className="flex justify-between gap-2"><dt className="text-slate-500">آخر تعديل</dt><dd>{fmtDateTime(v.updatedAt)}</dd></div>
            </dl>
          </Card>
          {(v.approvals.length > 0 || v.status !== 'published') && (
            <Card title="مسار الاعتماد">
              <ApprovalTimeline items={v.approvals} />
            </Card>
          )}
        </div>
      </div>

      <Modal
        open={!!dialog}
        onClose={() => setDialog(null)}
        title={dialogTitle}
        footer={
          <>
            <Button
              variant={dialog && 'decision' in dialog && dialog.decision === 'reject' ? 'danger' : 'primary'}
              busy={transition.isPending}
              onClick={() => dialog && transition.mutate(dialog)}
            >
              تأكيد
            </Button>
            <Button variant="secondary" onClick={() => setDialog(null)}>إلغاء</Button>
          </>
        }
      >
        {transition.isError && <Alert>{errorMessage(transition.error)}</Alert>}
        {dialog?.kind === 'approve' && dialog.decision === 'approve' && (
          <p className="text-sm text-slate-600">سيصبح هذا الإصدار هو الإصدار الساري{p.currentVersionId ? ' ويُستبدل الإصدار الحالي' : ''}، ويظهر لجميع الموظفين.</p>
        )}
        <TextArea
          label={dialog && 'decision' in dialog && dialog.decision === 'reject' ? 'سبب الإعادة (مطلوب)' : 'ملاحظة (اختيارية)'}
          rows={4}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={2000}
        />
      </Modal>
    </>
  )
}
