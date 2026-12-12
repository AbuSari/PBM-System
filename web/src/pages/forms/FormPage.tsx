import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMe } from '../../auth'
import { api, errorMessage } from '../../lib/api'
import { fmtDate, fmtDateTime, fmtSize } from '../../lib/format'
import { useAssignees } from '../../lib/queries'
import type { FormDetail } from '../../lib/types'
import { Alert, Button, ButtonLink, Card, Modal, PageHeader, PageLoader, Select, TextArea } from '../../components/ui'
import { Code, FormBadge } from '../../components/badges'
import { FormEventLog, FormSections, SignoffTable, stageOf } from '../../components/forms/FormParts'

type Dialog = null | { kind: 'submit' } | { kind: 'withdraw' } | { kind: 'cancel' } | { kind: 'decide'; decision: 'approve' | 'return' }

export default function FormPage() {
  const { id } = useParams()
  const me = useMe()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [comment, setComment] = useState('')
  const [assignees, setAssignees] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState('')

  const q = useQuery({ queryKey: ['form', id], queryFn: () => api<FormDetail>(`/forms/${id}`) })
  const users = useAssignees(dialog?.kind === 'submit')

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['form', id] })
    qc.invalidateQueries({ queryKey: ['forms'] })
    qc.invalidateQueries({ queryKey: ['dashboard'] })
    qc.invalidateQueries({ queryKey: ['notifications'] })
  }

  const act = useMutation({
    mutationFn: async (d: NonNullable<Dialog>) => {
      const f = q.data!
      const body: Record<string, unknown> = { rowVersion: f.rowVersion, comment }
      if (d.kind === 'submit') body.assignees = assignees
      if (d.kind === 'decide') body.decision = d.decision
      return api<{ status: string; approvalRef?: string }>(`/forms/${id}/${d.kind}`, { method: 'POST', body })
    },
    onSuccess: async (res, d) => {
      setDialog(null)
      setComment('')
      const ref = res.approvalRef ? ` مرجع الموافقة الإلكترونية: ${res.approvalRef}` : ''
      setNotice(
        d.kind === 'submit' ? `أُرسل النموذج للتوقيع.${ref}` :
        d.kind === 'withdraw' ? 'سُحب النموذج وعاد مسودة.' :
        d.kind === 'cancel' ? 'أُلغي النموذج.' :
        res.status === 'approved' ? `اكتمل اعتماد النموذج.${ref}` :
        res.status === 'returned' ? `أُعيد النموذج إلى معدّه.${ref}` : `سُجّل قرارك وأُحيل النموذج للمرحلة التالية.${ref}`,
      )
      await refresh()
    },
  })

  const remove = useMutation({
    mutationFn: () => api(`/forms/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['forms'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      navigate('/forms')
    },
  })

  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  const f = q.data
  const t = f.template
  const perms = f.permissions
  const current = f.signoffs.find((s) => s.seq === f.currentSeq)
  const currentStage = current ? stageOf(t, current.stageKey) : undefined
  const lastCancel = f.status === 'cancelled' ? [...f.events].reverse().find((e) => e.action === 'cancelled') : undefined

  const open = (d: NonNullable<Dialog>) => {
    act.reset()
    setComment('')
    if (d.kind === 'submit')
      setAssignees(Object.fromEntries(f.signoffs.filter((s) => s.seq > 0).map((s) => [s.stageKey, s.assignee.id])))
    setDialog(d)
  }

  const dialogTitle =
    !dialog ? '' :
    dialog.kind === 'submit' ? 'إرسال النموذج للتوقيع' :
    dialog.kind === 'withdraw' ? 'سحب النموذج للتعديل' :
    dialog.kind === 'cancel' ? 'إلغاء النموذج' :
    `${dialog.decision === 'approve' ? currentStage?.approveLabel : currentStage?.returnLabel} — ${currentStage?.label}`

  const commentLabel =
    !dialog ? '' :
    dialog.kind === 'cancel' ? 'سبب الإلغاء (مطلوب)' :
    dialog.kind === 'decide' ? `${currentStage?.commentLabel ?? 'التعليق'}${dialog.decision === 'return' ? ' (مطلوب)' : ' (اختياري)'}` :
    'ملاحظة (اختيارية)'

  const candidates = (users.data ?? []).filter((u) => u.id !== me.id || me.roles.includes('admin'))

  return (
    <>
      <div className="mb-2 text-sm">
        <Link to="/forms" className="text-brand-700 hover:underline">→ النماذج الإلكترونية</Link>
      </div>
      <PageHeader
        title={t.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Code>{f.refNo}</Code>
            <FormBadge status={f.status} />
            <span>{f.product.name}</span>
          </span>
        }
        actions={
          <>
            {perms.canEdit && <ButtonLink to={`/forms/${f.id}/edit`} variant="primary">تعبئة / تعديل</ButtonLink>}
            {perms.canSubmit && <Button variant="secondary" onClick={() => open({ kind: 'submit' })}>إرسال للتوقيع</Button>}
            {perms.canDecide && currentStage && (
              <>
                <Button onClick={() => open({ kind: 'decide', decision: 'approve' })}>{currentStage.approveLabel}</Button>
                <Button variant="danger" onClick={() => open({ kind: 'decide', decision: 'return' })}>{currentStage.returnLabel}</Button>
              </>
            )}
            {perms.canWithdraw && <Button variant="secondary" onClick={() => open({ kind: 'withdraw' })}>سحب للتعديل</Button>}
            <ButtonLink to={`/forms/${f.id}/print`}>طباعة / PDF</ButtonLink>
            {perms.canCancel && <Button variant="danger" onClick={() => open({ kind: 'cancel' })}>إلغاء النموذج</Button>}
            {perms.canDelete && (
              <Button variant="danger" busy={remove.isPending} onClick={() => confirm('حذف هذه المسودة نهائياً؟') && remove.mutate()}>حذف المسودة</Button>
            )}
          </>
        }
      />

      <div className="mb-4 space-y-3">
        {notice && <Alert kind="success">{notice}</Alert>}
        {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}
        {f.status === 'returned' && f.lastReturn && (
          <Alert kind="warning">
            <span className="font-semibold">أُعيد النموذج ({stageOf(t, f.lastReturn.stageKey ?? '')?.returnLabel ?? 'إعادة'}) من {f.lastReturn.userName}: </span>
            <span className="whitespace-pre-wrap">{f.lastReturn.comment}</span>
          </Alert>
        )}
        {perms.canDecide && currentStage && (
          <Alert kind="info">النموذج بانتظار قرارك بصفتك «{currentStage.label}» ({currentStage.role}). راجع المحتوى ثم اختر القرار.</Alert>
        )}
        {f.status === 'in_progress' && !perms.canDecide && current && currentStage && (
          <Alert kind="info">بانتظار توقيع {current.assignee.name} في مرحلة «{currentStage.label}».</Alert>
        )}
        {f.status === 'in_progress' && current && !current.assignee.isActive && (
          <Alert kind="warning">حساب المكلّف بالمرحلة الحالية غير نشط؛ يمكن للمعدّ سحب النموذج وإعادة إرساله مع مكلّف آخر.</Alert>
        )}
        {lastCancel && <Alert kind="warning">أُلغي النموذج بواسطة {lastCancel.userName}: {lastCancel.comment}</Alert>}
        {!f.product.isActive && f.status !== 'approved' && f.status !== 'cancelled' && <Alert kind="warning">المنتج معطّل في سجل المنتجات.</Alert>}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <FormSections template={t} data={f.data} signoffs={f.signoffs} />
          <Card title="المرفقات">
            {f.attachments.length === 0 ? (
              <p className="text-sm text-slate-400">لا توجد مرفقات.</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {f.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <a href={`/api/forms/attachments/${a.id}`} className="flex-1 truncate text-brand-700 hover:underline">{a.fileName}</a>
                    <span className="text-xs text-slate-400">{fmtSize(a.size)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="المراجعة والتوثيق">
            <SignoffTable template={t} signoffs={f.signoffs} currentSeq={f.currentSeq} status={f.status} preparerName={f.createdBy.name} />
            <p className="mt-3 text-xs text-slate-500">تُسجل الموافقات إلكترونياً بهوية صاحب الصلاحية وتاريخ القرار وتعليقه، مع حفظ سجل العمليات.</p>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="بيانات النموذج">
            <dl className="space-y-3 text-sm">
              <Row label="الرقم المرجعي"><Code>{f.refNo}</Code></Row>
              <Row label="تاريخ الإنشاء">{fmtDate(f.createdAt)}</Row>
              <Row label="المنتج">{f.product.name}{f.product.code && <span className="ltr mr-1 font-mono text-xs text-slate-500">{f.product.code}</span>}</Row>
              <Row label="الإدارة المعنية">{f.department.name}</Row>
              <Row label="معدّ النموذج">{f.createdBy.name}</Row>
              <Row label="إدارة المعدّ">{f.creatorDepartment?.name ?? '—'}</Row>
              {f.submittedAt && <Row label="تاريخ الإرسال">{fmtDateTime(f.submittedAt)}</Row>}
              {f.completedAt && <Row label="تاريخ اكتمال الاعتماد">{fmtDateTime(f.completedAt)}</Row>}
              <Row label="آخر تحديث">{fmtDateTime(f.updatedAt)}</Row>
            </dl>
            <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
              <div className="text-slate-500">المرجع المرتبط</div>
              <div className="mt-1 text-slate-800">{t.reference}</div>
              {f.procedure && (
                <Link to={`/procedures/${f.procedure.id}`} className="mt-1 inline-block text-brand-700 hover:underline">{f.procedure.code} — {f.procedure.title}</Link>
              )}
            </div>
          </Card>
          <Card title="سجل العمليات">
            <FormEventLog events={f.events} template={t} />
          </Card>
        </div>
      </div>

      <Modal
        open={!!dialog}
        onClose={() => setDialog(null)}
        title={dialogTitle}
        wide={dialog?.kind === 'submit'}
        footer={
          <>
            <Button
              variant={dialog?.kind === 'cancel' || (dialog?.kind === 'decide' && dialog.decision === 'return') ? 'danger' : 'primary'}
              busy={act.isPending}
              onClick={() => dialog && act.mutate(dialog)}
            >
              تأكيد
            </Button>
            <Button variant="secondary" onClick={() => setDialog(null)}>تراجع</Button>
          </>
        }
      >
        {act.isError && <Alert>{errorMessage(act.error)}</Alert>}
        {dialog?.kind === 'submit' && (
          <>
            <p className="text-sm text-slate-600">
              يُسجَّل إرسالك توقيعاً إلكترونياً بصفتك «{t.preparer.label}»، ثم ينتقل النموذج للمكلّفين بالترتيب. لا يمكن التعديل أثناء التوقيع إلا بسحب النموذج.
            </p>
            {users.isPending ? <PageLoader /> : t.stages.map((s, i) => (
              <Select
                key={s.key}
                label={`${i + 1}. ${s.label}`}
                hint={s.role}
                value={assignees[s.key] ?? ''}
                onChange={(e) => setAssignees({ ...assignees, [s.key]: e.target.value })}
              >
                <option value="">اختر المكلّف…</option>
                {candidates.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}{u.jobTitle ? ` — ${u.jobTitle}` : ''}{u.departmentName ? ` (${u.departmentName})` : ''}</option>
                ))}
              </Select>
            ))}
          </>
        )}
        {dialog?.kind === 'decide' && dialog.decision === 'approve' && f.currentSeq === t.stages.length && (
          <p className="text-sm text-slate-600">هذه آخر مرحلة؛ بقرارك يكتمل اعتماد النموذج ويُقفل للتعديل.</p>
        )}
        {dialog?.kind === 'decide' && dialog.decision === 'return' && (
          <p className="text-sm text-slate-600">سيعود النموذج إلى معدّه لاستكماله ثم إعادة إرساله.</p>
        )}
        <TextArea label={commentLabel} rows={4} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
      </Modal>
    </>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="text-left">{children}</dd>
    </div>
  )
}
