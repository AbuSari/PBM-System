import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, errorMessage } from '../lib/api'
import { ALLOWED_ATTACHMENT_EXTENSIONS, ATTACHMENT_KINDS, ATTACHMENT_KIND_LABELS, MAX_ATTACHMENT_BYTES, type AttachmentKind } from '../lib/domain'
import { fmtSize } from '../lib/format'
import type { AttachmentInfo, Step, VersionDetail } from '../lib/types'
import { Alert, Button, Card, Input, PageHeader, PageLoader, Select, TextArea } from '../components/ui'
import { Code } from '../components/badges'

const emptyStep = (): Step => ({ title: '', description: '', responsible: '', duration: '', inputs: '', outputs: '' })

interface Draft {
  title: string
  purpose: string
  scope: string
  definitions: string
  responsibilities: string
  references: string
  changeSummary: string
  effectiveDate: string
  steps: Step[]
}

export default function VersionEditPage() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['version', id], queryFn: () => api<VersionDetail>(`/versions/${id}`), refetchOnMount: 'always' })
  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  if (!q.data.permissions.canEdit) {
    return <Alert kind="warning">لا يمكن تحرير هذا الإصدار في حالته الحالية. <Link className="underline" to={`/versions/${id}`}>عرض الإصدار</Link></Alert>
  }
  return <Editor key={q.data.id} initial={q.data} />
}

function Editor({ initial }: { initial: VersionDetail }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<Draft>({
    title: initial.title,
    purpose: initial.purpose,
    scope: initial.scope,
    definitions: initial.definitions,
    responsibilities: initial.responsibilities,
    references: initial.references,
    changeSummary: initial.changeSummary,
    effectiveDate: initial.effectiveDate ?? '',
    steps: initial.steps.length ? initial.steps : [emptyStep()],
  })
  const [rowVersion, setRowVersion] = useState(initial.rowVersion)
  const [attachments, setAttachments] = useState<AttachmentInfo[]>(initial.attachments)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }))
    setDirty(true)
  }
  const setStep = (i: number, patch: Partial<Step>) => set('steps', draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const moveStep = (i: number, delta: number) => {
    const steps = [...draft.steps]
    const [s] = steps.splice(i, 1)
    steps.splice(i + delta, 0, s)
    set('steps', steps)
  }

  async function save(thenView = false) {
    setSaving(true)
    setMessage(null)
    try {
      const steps = draft.steps.filter((s) => s.title.trim() || s.description.trim())
      const res = await api<{ rowVersion: number }>(`/versions/${initial.id}`, {
        method: 'PUT',
        body: { ...draft, effectiveDate: draft.effectiveDate || null, steps, rowVersion },
      })
      setRowVersion(res.rowVersion)
      setDirty(false)
      await qc.invalidateQueries({ queryKey: ['version', initial.id] })
      qc.invalidateQueries({ queryKey: ['procedure', initial.procedureId] })
      if (thenView) navigate(`/versions/${initial.id}`)
      else setMessage({ kind: 'success', text: 'تم الحفظ.' })
    } catch (e) {
      const text = e instanceof ApiError && e.code === 'concurrency'
        ? 'عدّل شخص آخر هذه المسودة بعد فتحك لها. انسخ تعديلاتك ثم حدّث الصفحة.'
        : errorMessage(e)
      setMessage({ kind: 'error', text })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="mb-2 text-sm">
        <Link to={`/versions/${initial.id}`} className="text-brand-700 hover:underline">→ العودة للإصدار</Link>
      </div>
      <PageHeader
        title="تحرير الإجراء"
        subtitle={<span className="flex items-center gap-2"><Code>{initial.procedure.code}</Code> الإصدار {initial.versionNo} · مسودة</span>}
        actions={
          <>
            <Button busy={saving} onClick={() => void save()}>حفظ</Button>
            <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>حفظ وعرض</Button>
          </>
        }
      />
      {message && <div className="mb-4"><Alert kind={message.kind}>{message.text}</Alert></div>}
      {dirty && !message && <p className="mb-4 text-xs text-amber-700">لديك تعديلات غير محفوظة.</p>}

      <div className="space-y-6">
        <Card title="المعلومات العامة">
          <div className="space-y-4">
            <Input label="عنوان الإجراء" required maxLength={200} value={draft.title} onChange={(e) => set('title', e.target.value)} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="تاريخ السريان" hint="يُضبط تلقائياً بتاريخ الاعتماد إن تُرك فارغاً" type="date" value={draft.effectiveDate} onChange={(e) => set('effectiveDate', e.target.value)} />
              {initial.versionNo > 1 && (
                <Input label="ملخص التغيير (مطلوب للإرسال)" maxLength={2000} value={draft.changeSummary} onChange={(e) => set('changeSummary', e.target.value)} placeholder="ما الذي تغيّر عن الإصدار السابق؟" />
              )}
            </div>
            <TextArea label="الغرض (مطلوب)" hint="لماذا وُضع هذا الإجراء وما الذي يحققه" value={draft.purpose} onChange={(e) => set('purpose', e.target.value)} />
            <TextArea label="النطاق (مطلوب)" hint="على من ومتى يُطبَّق، وما المستثنى منه" value={draft.scope} onChange={(e) => set('scope', e.target.value)} />
            <TextArea label="التعريفات" hint="المصطلحات والاختصارات المستخدمة" value={draft.definitions} onChange={(e) => set('definitions', e.target.value)} />
            <TextArea label="المسؤوليات" hint="الأدوار ومسؤولية كل منها" value={draft.responsibilities} onChange={(e) => set('responsibilities', e.target.value)} />
          </div>
        </Card>

        <Card title={`خطوات الإجراء (${draft.steps.length})`} actions={<Button variant="secondary" onClick={() => set('steps', [...draft.steps, emptyStep()])}>+ إضافة خطوة</Button>}>
          <ol className="space-y-4">
            {draft.steps.map((s, i) => (
              <li key={i} className="rounded-lg border border-slate-200 bg-slate-50/50 p-4">
                <div className="mb-3 flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-full bg-brand-700 text-sm font-bold text-white">{i + 1}</span>
                  <Input aria-label={`عنوان الخطوة ${i + 1}`} placeholder="عنوان الخطوة" value={s.title} onChange={(e) => setStep(i, { title: e.target.value })} maxLength={300} />
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" className="px-2" disabled={i === 0} onClick={() => moveStep(i, -1)} aria-label="نقل للأعلى">↑</Button>
                    <Button variant="ghost" className="px-2" disabled={i === draft.steps.length - 1} onClick={() => moveStep(i, 1)} aria-label="نقل للأسفل">↓</Button>
                    <Button variant="ghost" className="px-2 text-red-600" onClick={() => set('steps', draft.steps.filter((_, j) => j !== i))} aria-label="حذف الخطوة">✕</Button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <TextArea aria-label="وصف الخطوة" placeholder="وصف تفصيلي لما يتم في هذه الخطوة" rows={2} value={s.description} onChange={(e) => setStep(i, { description: e.target.value })} />
                  </div>
                  <Input aria-label="المسؤول" placeholder="المسؤول (وظيفة أو جهة)" value={s.responsible} onChange={(e) => setStep(i, { responsible: e.target.value })} />
                  <Input aria-label="المدة" placeholder="المدة الزمنية، مثال: يومان" value={s.duration} onChange={(e) => setStep(i, { duration: e.target.value })} />
                  <Input aria-label="المدخلات" placeholder="المدخلات" value={s.inputs} onChange={(e) => setStep(i, { inputs: e.target.value })} />
                  <Input aria-label="المخرجات" placeholder="المخرجات" value={s.outputs} onChange={(e) => setStep(i, { outputs: e.target.value })} />
                </div>
              </li>
            ))}
          </ol>
        </Card>

        <Card title="المراجع">
          <TextArea aria-label="المراجع" hint="الأنظمة واللوائح والسياسات ذات العلاقة" value={draft.references} onChange={(e) => set('references', e.target.value)} />
        </Card>

        <Attachments
          versionId={initial.id}
          items={attachments}
          onChange={(items, rv) => { setAttachments(items); setRowVersion(rv) }}
        />

        <div className="flex gap-2">
          <Button busy={saving} onClick={() => void save()}>حفظ</Button>
          <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>حفظ وعرض</Button>
        </div>
      </div>
    </>
  )
}

function Attachments({ versionId, items, onChange }: {
  versionId: string; items: AttachmentInfo[]; onChange: (items: AttachmentInfo[], rowVersion: number) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [kind, setKind] = useState<AttachmentKind>('form')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function upload(file: File) {
    setError('')
    if (file.size > MAX_ATTACHMENT_BYTES) return setError(`حجم الملف يتجاوز ${MAX_ATTACHMENT_BYTES / 1024 / 1024} ميجابايت`)
    const form = new FormData()
    form.append('file', file)
    form.append('kind', kind)
    setBusy(true)
    try {
      const res = await api<AttachmentInfo & { rowVersion: number }>(`/versions/${versionId}/attachments`, { method: 'POST', form })
      const { rowVersion, ...info } = res
      onChange([...items, info], rowVersion)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function remove(a: AttachmentInfo) {
    if (!confirm(`حذف المرفق «${a.fileName}»؟`)) return
    setError('')
    try {
      const res = await api<{ rowVersion: number }>(`/attachments/${a.id}`, { method: 'DELETE' })
      onChange(items.filter((x) => x.id !== a.id), res.rowVersion)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <Card title="النماذج والمرفقات">
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {items.length > 0 && (
        <ul className="mb-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{ATTACHMENT_KIND_LABELS[a.kind]}</span>
              <a href={`/api/attachments/${a.id}`} className="flex-1 truncate text-brand-700 hover:underline">{a.fileName}</a>
              <span className="text-xs text-slate-400">{fmtSize(a.size)}</span>
              <Button variant="ghost" className="px-2 text-red-600" onClick={() => void remove(a)} aria-label="حذف">✕</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <Select label="نوع المرفق" value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)}>
            {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{ATTACHMENT_KIND_LABELS[k]}</option>)}
          </Select>
        </div>
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          accept={ALLOWED_ATTACHMENT_EXTENSIONS.map((e) => `.${e}`).join(',')}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }}
        />
        <Button variant="secondary" busy={busy} onClick={() => fileRef.current?.click()}>رفع ملف…</Button>
        <p className="text-xs text-slate-500">PDF أو Word أو Excel أو PowerPoint أو صور، حتى {MAX_ATTACHMENT_BYTES / 1024 / 1024} ميجابايت. يُحفظ المرفق فوراً.</p>
      </div>
    </Card>
  )
}
