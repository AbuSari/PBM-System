import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, errorMessage } from '../../lib/api'
import { ALLOWED_ATTACHMENT_EXTENSIONS, MAX_ATTACHMENT_BYTES } from '../../lib/domain'
import { fmtDate, fmtSize } from '../../lib/format'
import { useDepartments, useProducts } from '../../lib/queries'
import type { FormAttachment, FormDetail, FormValues, Paged, ProcedureListItem } from '../../lib/types'
import { Alert, Button, Card, PageHeader, PageLoader, Select } from '../../components/ui'
import { Code, FormBadge } from '../../components/badges'
import { editableData, FormSections } from '../../components/forms/FormParts'

export default function FormEditPage() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['form', id], queryFn: () => api<FormDetail>(`/forms/${id}`), refetchOnMount: 'always' })
  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  if (!q.data.permissions.canEdit) {
    return <Alert kind="warning">لا يمكن تعديل هذا النموذج في حالته الحالية. <Link className="underline" to={`/forms/${id}`}>عرض النموذج</Link></Alert>
  }
  return <Editor key={q.data.id} initial={q.data} />
}

function Editor({ initial }: { initial: FormDetail }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const products = useProducts()
  const departments = useDepartments()
  const procedures = useQuery({
    queryKey: ['procedures', 'published-options'],
    queryFn: () => api<Paged<ProcedureListItem>>('/procedures?status=published&pageSize=100'),
    staleTime: 60_000,
  })
  const t = initial.template
  const [header, setHeader] = useState({
    productId: initial.product.id,
    departmentId: initial.department.id,
    procedureId: initial.procedure?.id ?? '',
  })
  const [data, setData] = useState<FormValues>(() => editableData(t, initial.data))
  const [rowVersion, setRowVersion] = useState(initial.rowVersion)
  const [attachments, setAttachments] = useState<FormAttachment[]>(initial.attachments)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // المنتج الحالي يبقى ظاهراً في القائمة ولو عُطّل بعد إنشاء النموذج.
  const productOptions = [
    ...(products.data ?? []),
    ...(products.data && !products.data.some((p) => p.id === initial.product.id)
      ? [{ id: initial.product.id, name: `${initial.product.name} (معطّل)`, code: initial.product.code }]
      : []),
  ]

  async function save(thenView = false) {
    setSaving(true)
    setMessage(null)
    try {
      const res = await api<{ rowVersion: number }>(`/forms/${initial.id}`, {
        method: 'PUT',
        body: { ...header, procedureId: header.procedureId || null, data, rowVersion },
      })
      setRowVersion(res.rowVersion)
      setDirty(false)
      await qc.invalidateQueries({ queryKey: ['form', initial.id] })
      qc.invalidateQueries({ queryKey: ['forms'] })
      if (thenView) navigate(`/forms/${initial.id}`)
      else setMessage({ kind: 'success', text: 'تم الحفظ.' })
    } catch (e) {
      const text = e instanceof ApiError && e.code === 'concurrency'
        ? 'عُدّل هذا النموذج بعد فتحك له. انسخ تعديلاتك ثم حدّث الصفحة.'
        : errorMessage(e)
      setMessage({ kind: 'error', text })
    } finally {
      setSaving(false)
    }
  }

  const actions = (
    <>
      <Button busy={saving} onClick={() => void save()}>حفظ</Button>
      <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>حفظ وعرض</Button>
    </>
  )

  return (
    <>
      <div className="mb-2 text-sm">
        <Link to={`/forms/${initial.id}`} className="text-brand-700 hover:underline">→ العودة للنموذج</Link>
      </div>
      <PageHeader
        title={t.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Code>{initial.refNo}</Code><FormBadge status={initial.status} /><span>تعبئة النموذج</span></span>}
        actions={actions}
      />
      {message && <div className="mb-4"><Alert kind={message.kind}>{message.text}</Alert></div>}
      {initial.status === 'returned' && initial.lastReturn && (
        <div className="mb-4"><Alert kind="warning"><span className="font-semibold">سبب الإعادة: </span><span className="whitespace-pre-wrap">{initial.lastReturn.comment}</span></Alert></div>
      )}
      {dirty && !message && <p className="mb-4 text-xs text-amber-700">لديك تعديلات غير محفوظة.</p>}

      <div className="space-y-6">
        <Card title="بيانات النموذج">
          <dl className="mb-4 grid gap-3 rounded-lg bg-slate-50 p-4 text-sm sm:grid-cols-3">
            <div><dt className="text-slate-500">الرقم المرجعي</dt><dd className="mt-0.5"><Code>{initial.refNo}</Code></dd></div>
            <div><dt className="text-slate-500">تاريخ الإنشاء</dt><dd className="mt-0.5">{fmtDate(initial.createdAt)}</dd></div>
            <div><dt className="text-slate-500">معدّ النموذج وإدارته</dt><dd className="mt-0.5">{initial.createdBy.name}{initial.creatorDepartment && ` — ${initial.creatorDepartment.name}`}</dd></div>
            <div className="sm:col-span-3"><dt className="text-slate-500">المرجع المرتبط</dt><dd className="mt-0.5">{t.reference}</dd></div>
          </dl>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="المنتج *" value={header.productId} onChange={(e) => { setHeader({ ...header, productId: e.target.value }); setDirty(true) }}>
              {productOptions.map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ''}</option>)}
            </Select>
            <Select label="الإدارة المعنية *" value={header.departmentId} onChange={(e) => { setHeader({ ...header, departmentId: e.target.value }); setDirty(true) }}>
              {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
            <div className="sm:col-span-2">
              <Select label="الإجراء المرتبط في دليل الإجراءات (اختياري)" value={header.procedureId} onChange={(e) => { setHeader({ ...header, procedureId: e.target.value }); setDirty(true) }}>
                <option value="">بدون</option>
                {initial.procedure && !procedures.data?.items.some((p) => p.id === initial.procedure!.id) && (
                  <option value={initial.procedure.id}>{initial.procedure.code} — {initial.procedure.title}</option>
                )}
                {procedures.data?.items.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.title}</option>)}
              </Select>
            </div>
          </div>
        </Card>

        <FormSections template={t} data={data} signoffs={[]} onChange={(d) => { setData(d); setDirty(true) }} />

        <Attachments
          formId={initial.id}
          items={attachments}
          onChange={(items, rv) => { setAttachments(items); setRowVersion(rv) }}
        />

        <p className="text-xs text-slate-500">الحقول المعلّمة بـ * مطلوبة قبل الإرسال للتوقيع، ويمكن الحفظ مسودة في أي وقت.</p>
        <div className="flex gap-2">{actions}</div>
      </div>
    </>
  )
}

function Attachments({ formId, items, onChange }: {
  formId: string; items: FormAttachment[]; onChange: (items: FormAttachment[], rowVersion: number) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function upload(file: File) {
    setError('')
    if (file.size > MAX_ATTACHMENT_BYTES) return setError(`حجم الملف يتجاوز ${MAX_ATTACHMENT_BYTES / 1024 / 1024} ميجابايت`)
    const form = new FormData()
    form.append('file', file)
    setBusy(true)
    try {
      const { rowVersion, ...info } = await api<FormAttachment & { rowVersion: number }>(`/forms/${formId}/attachments`, { method: 'POST', form })
      onChange([...items, info], rowVersion)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function remove(a: FormAttachment) {
    if (!confirm(`حذف المرفق «${a.fileName}»؟`)) return
    setError('')
    try {
      const res = await api<{ rowVersion: number }>(`/forms/attachments/${a.id}`, { method: 'DELETE' })
      onChange(items.filter((x) => x.id !== a.id), res.rowVersion)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <Card title="المرفقات والأدلة">
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {items.length > 0 && (
        <ul className="mb-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <a href={`/api/forms/attachments/${a.id}`} className="flex-1 truncate text-brand-700 hover:underline">{a.fileName}</a>
              <span className="text-xs text-slate-400">{fmtSize(a.size)}</span>
              <Button variant="ghost" className="px-2 text-red-600" onClick={() => void remove(a)} aria-label="حذف">✕</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          accept={ALLOWED_ATTACHMENT_EXTENSIONS.map((e) => `.${e}`).join(',')}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }}
        />
        <Button variant="secondary" busy={busy} onClick={() => fileRef.current?.click()}>رفع ملف…</Button>
        <p className="text-xs text-slate-500">وثائق داعمة أو أدلة اختبار (PDF وOffice والصور) حتى {MAX_ATTACHMENT_BYTES / 1024 / 1024} ميجابايت. يُحفظ المرفق فوراً. لا تُرفق بيانات دخول أو أسراراً.</p>
      </div>
    </Card>
  )
}
