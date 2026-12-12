import { FORM_EVENT_LABELS } from '../../lib/domain'
import { fmtDate, fmtDateTime } from '../../lib/format'
import type {
  FormEvent,
  FormFieldDef,
  FormRow,
  FormSignoff,
  FormSignoffField,
  FormStageDef,
  FormStatus,
  FormTableColumn,
  FormTableField,
  FormTallyField,
  FormTemplate,
  FormValueField,
  FormValues,
} from '../../lib/types'
import { Alert, Button, Card, Input, Table, Td, TextArea } from '../ui'

// ---------------- أدوات ----------------

export const rowsOf = (data: FormValues, key: string): FormRow[] => {
  const v = data[key]
  return Array.isArray(v) ? v : []
}

export const textOf = (data: FormValues, key: string): string => {
  const v = data[key]
  return typeof v === 'string' ? v : ''
}

export const emptyRow = (table: FormTableField): FormRow => Object.fromEntries(table.columns.map((c) => [c.key, '']))

export const stageOf = (template: FormTemplate, key: string): FormStageDef | undefined =>
  template.stages.find((s) => s.key === key)

const findField = (template: FormTemplate, key: string): FormFieldDef | undefined =>
  template.sections.flatMap((s) => s.fields).find((f) => f.key === key)

/** نص القرار بحسب المرحلة (مثل: اعتماد، قبول، إعادة للاستكمال). */
export function decisionLabel(stage: FormStageDef | undefined, decision: FormSignoff['decision']): string {
  if (decision === 'approved') return stage?.approveLabel ?? 'موافقة'
  if (decision === 'returned') return stage?.returnLabel ?? 'إعادة'
  if (decision === 'submitted') return 'أُرسل للتوقيع'
  return 'لم يصدر بعد'
}

/** نسخة قابلة للتحرير: الجداول المطلوبة الفارغة تبدأ بصف فارغ. */
export function editableData(template: FormTemplate, data: FormValues): FormValues {
  const out: FormValues = { ...data }
  for (const f of template.sections.flatMap((s) => s.fields))
    if (f.type === 'table' && !f.fixedRows && f.required && rowsOf(out, f.key).length === 0) out[f.key] = [emptyRow(f)]
  return out
}

const CHOICE_TONES: Record<string, string> = {
  'ناجح': 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  'مكتمل': 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  'جاهز': 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  'غير ناجح': 'bg-red-50 text-red-700 ring-red-200',
  'غير مكتمل': 'bg-amber-50 text-amber-800 ring-amber-200',
  'إعادة للمعالجة': 'bg-amber-50 text-amber-800 ring-amber-200',
}

export function ChoiceValue({ value }: { value: string }) {
  if (!value) return <span className="text-slate-400">—</span>
  const tone = CHOICE_TONES[value] ?? 'bg-slate-100 text-slate-700 ring-slate-200'
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${tone}`}>{value}</span>
}

function CellValue({ type, value }: { type: FormTableColumn['type']; value: string }) {
  if (type === 'choice') return <ChoiceValue value={value} />
  if (!value) return <span className="text-slate-400">—</span>
  return <span className="whitespace-pre-wrap">{type === 'date' ? fmtDate(value) : value}</span>
}

// ---------------- مدخلات ----------------

function ChoiceInput({ label, options, value, onChange, required }: {
  label: string; options: string[]; value: string; onChange: (v: string) => void; required?: boolean
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-slate-700">{label}{required && <span className="text-red-600"> *</span>}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o}
            className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm transition-colors focus-within:ring-2 focus-within:ring-brand-600/30 ${
              value === o ? 'border-brand-600 bg-brand-50 font-medium text-brand-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <input type="radio" className="sr-only" checked={value === o} onChange={() => onChange(o)} />
            {o}
          </label>
        ))}
        {value && (
          <button type="button" className="px-2 text-xs text-slate-500 hover:text-slate-800" onClick={() => onChange('')}>مسح</button>
        )}
      </div>
    </fieldset>
  )
}

function ValueInput({ type, label, value, onChange, required, options, hint }: {
  type: FormValueField['type']; label: string; value: string; onChange: (v: string) => void
  required?: boolean; options?: string[]; hint?: string
}) {
  const shown = required ? `${label} *` : label
  if (type === 'choice') return <ChoiceInput label={label} options={options ?? []} value={value} onChange={onChange} required={required} />
  if (type === 'textarea')
    return <TextArea label={shown} hint={hint} rows={3} maxLength={10000} value={value} onChange={(e) => onChange(e.target.value)} />
  if (type === 'date') return <Input label={shown} hint={hint} type="date" value={value} onChange={(e) => onChange(e.target.value)} />
  return <Input label={shown} hint={hint} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
}

// ---------------- الحقول ----------------

function ValueView({ field, value }: { field: FormValueField; value: string }) {
  return (
    <div>
      <div className="text-sm font-medium text-slate-500">{field.label}</div>
      <div className="mt-1 text-sm text-slate-800">
        {field.type === 'choice' ? <ChoiceValue value={value} /> : value ? (
          <span className="whitespace-pre-wrap">{field.type === 'date' ? fmtDate(value) : value}</span>
        ) : <span className="text-slate-400">—</span>}
      </div>
    </div>
  )
}

function TableView({ field, rows, showLabel }: { field: FormTableField; rows: FormRow[]; showLabel: boolean }) {
  const fixed = field.fixedRows
  return (
    <div>
      {showLabel && <div className="mb-2 text-sm font-medium text-slate-500">{field.label}</div>}
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-sm text-slate-400">لا توجد صفوف.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-right text-xs font-semibold text-slate-600">
                <th className="w-px px-3 py-2 whitespace-nowrap">{fixed ? field.rowHeader ?? '' : 'م'}</th>
                {field.columns.map((c) => <th key={c.key} className="px-3 py-2">{c.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={i} className="align-top">
                  <td className={`px-3 py-2 ${fixed ? 'min-w-40 font-medium text-slate-700' : 'text-slate-400'}`}>{fixed ? fixed[i] : i + 1}</td>
                  {field.columns.map((c) => <td key={c.key} className="px-3 py-2"><CellValue type={c.type} value={r[c.key] ?? ''} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {field.note && <p className="mt-2 text-xs text-slate-500">{field.note}</p>}
    </div>
  )
}

function TableEditor({ field, rows, onChange, showLabel }: {
  field: FormTableField; rows: FormRow[]; onChange: (rows: FormRow[]) => void; showLabel: boolean
}) {
  const fixed = field.fixedRows
  const setCell = (i: number, key: string, value: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)))
  const move = (i: number, delta: number) => {
    const next = [...rows]
    const [r] = next.splice(i, 1)
    next.splice(i + delta, 0, r)
    onChange(next)
  }
  return (
    <div>
      {showLabel && <div className="mb-2 text-sm font-medium text-slate-700">{field.label}</div>}
      {field.note && <p className="mb-3 text-xs text-slate-500">{field.note}</p>}
      <div className="space-y-3">
        {rows.map((row, i) => (
          <div key={i} className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-700">{fixed ? fixed[i] : `الصف ${i + 1}`}</span>
              {!fixed && (
                <div className="flex gap-1">
                  <Button variant="ghost" className="px-2 py-1" disabled={i === 0} onClick={() => move(i, -1)} aria-label="نقل للأعلى">↑</Button>
                  <Button variant="ghost" className="px-2 py-1" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="نقل للأسفل">↓</Button>
                  <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="حذف الصف">✕</Button>
                </div>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {field.columns.map((c) => (
                <div key={c.key} className={c.type === 'textarea' || c.type === 'choice' ? 'sm:col-span-2' : ''}>
                  <ValueInput
                    type={c.type}
                    label={c.label}
                    required={c.required}
                    options={c.options}
                    hint={c.requiredWhen ? `مطلوب عند اختيار «${c.requiredWhen.value}»` : undefined}
                    value={row[c.key] ?? ''}
                    onChange={(v) => setCell(i, c.key, v)}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
        {!fixed && (
          <Button variant="secondary" onClick={() => onChange([...rows, emptyRow(field)])}>+ إضافة صف</Button>
        )}
      </div>
    </div>
  )
}

function SignoffView({ field, template, signoffs }: { field: FormSignoffField; template: FormTemplate; signoffs: FormSignoff[] }) {
  const stage = stageOf(template, field.stage)
  const s = signoffs.find((x) => x.stageKey === field.stage)
  const decided = s?.decision === 'approved' || s?.decision === 'returned'
  return (
    <div>
      <div className="text-sm font-medium text-slate-500">{field.label}</div>
      {decided ? (
        <div className={`mt-1 rounded-lg border px-3 py-2 text-sm ${s!.decision === 'approved' ? 'border-emerald-200 bg-emerald-50/70' : 'border-amber-200 bg-amber-50/70'}`}>
          <div className="font-semibold text-slate-800">{decisionLabel(stage, s!.decision)}</div>
          {s!.comment && <p className="mt-1 whitespace-pre-wrap text-slate-700">{s!.comment}</p>}
          <div className="mt-1.5 text-xs text-slate-500">
            {s!.signerName} · {fmtDateTime(s!.decidedAt)} · مرجع الموافقة: <span className="ltr whitespace-nowrap font-mono">{s!.approvalRef}</span>
          </div>
        </div>
      ) : (
        <p className="mt-1 text-sm text-slate-400">
          يُسجَّل تلقائياً عند قرار «{stage?.label}»{s ? ` من ${s.assignee.name}` : ''}.
        </p>
      )}
    </div>
  )
}

export function tally(template: FormTemplate, data: FormValues, field: FormTallyField) {
  const table = findField(template, field.table)
  const column = table?.type === 'table' ? table.columns.find((c) => c.key === field.column) : undefined
  const rows = rowsOf(data, field.table)
  return {
    total: rows.length,
    counts: (column?.options ?? []).map((o) => ({ option: o, count: rows.filter((r) => r[field.column] === o).length })),
  }
}

function TallyView({ field, template, data }: { field: FormTallyField; template: FormTemplate; data: FormValues }) {
  const { total, counts } = tally(template, data, field)
  return (
    <div>
      <div className="text-sm font-medium text-slate-500">{field.label}</div>
      <div className="mt-1.5 flex flex-wrap gap-2 text-sm">
        <span className="rounded-lg bg-slate-100 px-3 py-1">إجمالي الحالات: <b>{total}</b></span>
        {counts.map((c) => (
          <span key={c.option} className="rounded-lg bg-slate-50 px-3 py-1 ring-1 ring-slate-200">{c.option}: <b>{c.count}</b></span>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-400">يُحسب آلياً من جدول حالات الاختبار.</p>
    </div>
  )
}

// ---------------- الأقسام ----------------

/** يعرض أقسام النموذج كما في قالبه؛ مع onChange تصبح الحقول قابلة للتحرير (عدا القرارات والملخصات المحسوبة). */
export function FormSections({ template, data, signoffs, onChange }: {
  template: FormTemplate; data: FormValues; signoffs: FormSignoff[]; onChange?: (data: FormValues) => void
}) {
  const set = (key: string, value: string | FormRow[]) => onChange?.({ ...data, [key]: value })
  return (
    <div className="space-y-6">
      {template.sections.map((section) => (
        <Card key={section.key} title={section.title}>
          {section.warning && <div className="mb-4"><Alert kind="warning">{section.warning}</Alert></div>}
          {section.note && <p className="mb-4 text-xs text-slate-500">{section.note}</p>}
          <div className="grid gap-5 sm:grid-cols-2">
            {section.fields.map((field) => {
              const wide = !(field.type !== 'table' && field.type !== 'signoff' && field.type !== 'tally' && field.half)
              let content
              if (field.type === 'table') {
                const showLabel = field.label !== section.title
                content = onChange
                  ? <TableEditor field={field} rows={rowsOf(data, field.key)} onChange={(rows) => set(field.key, rows)} showLabel={showLabel} />
                  : <TableView field={field} rows={rowsOf(data, field.key)} showLabel={showLabel} />
              } else if (field.type === 'signoff') {
                content = <SignoffView field={field} template={template} signoffs={signoffs} />
              } else if (field.type === 'tally') {
                content = <TallyView field={field} template={template} data={data} />
              } else {
                content = onChange
                  ? <ValueInput type={field.type} label={field.label} required={field.required} options={field.options} hint={field.hint} value={textOf(data, field.key)} onChange={(v) => set(field.key, v)} />
                  : <ValueView field={field} value={textOf(data, field.key)} />
              }
              return <div key={field.key} className={wide ? 'sm:col-span-2' : ''}>{content}</div>
            })}
          </div>
        </Card>
      ))}
    </div>
  )
}

// ---------------- المراجعة والتوثيق ----------------

const decisionTone: Record<string, string> = {
  submitted: 'text-sky-700',
  approved: 'text-emerald-700',
  returned: 'text-amber-700',
}

/** جدول «المراجعة والتوثيق»: الدور، والاسم، والقرار، وتاريخه ومرجع الموافقة الإلكترونية. */
export function SignoffTable({ template, signoffs, currentSeq, status, preparerName }: {
  template: FormTemplate; signoffs: FormSignoff[]; currentSeq: number | null; status: FormStatus; preparerName: string
}) {
  const rows = [
    { seq: 0, label: template.preparer.label, role: template.preparer.role, stage: undefined as FormStageDef | undefined },
    ...template.stages.map((s, i) => ({ seq: i + 1, label: s.label, role: s.role, stage: s })),
  ]
  return (
    <Table head={['الدور', 'الاسم', 'القرار', 'تاريخ القرار ومرجع الموافقة الإلكترونية']}>
      {rows.map((r) => {
        const s = signoffs.find((x) => x.seq === r.seq)
        const waiting = status === 'in_progress' && currentSeq === r.seq
        const name = s?.signerName ?? s?.assignee.name ?? (r.seq === 0 ? preparerName : null)
        return (
          <tr key={r.seq} className={waiting ? 'bg-sky-50/70' : ''}>
            <Td>
              <div className="font-medium text-slate-800">{r.label}</div>
              <div className="text-xs text-slate-500">{r.role}</div>
            </Td>
            <Td>
              {name ?? <span className="text-slate-400">يُحدد عند الإرسال</span>}
              {s && !s.assignee.isActive && !s.decision && <div className="text-xs text-red-600">حساب غير نشط</div>}
            </Td>
            <Td>
              {s?.decision ? (
                <span className={`font-medium ${decisionTone[s.decision] ?? ''}`}>{decisionLabel(r.stage, s.decision)}</span>
              ) : waiting ? (
                <span className="font-medium text-sky-700">بانتظار التوقيع</span>
              ) : (
                <span className="text-slate-400">—</span>
              )}
            </Td>
            <Td>
              {s?.decidedAt ? (
                <>
                  <div>{fmtDateTime(s.decidedAt)}</div>
                  <div className="ltr font-mono text-xs text-slate-500">{s.approvalRef}</div>
                </>
              ) : <span className="text-slate-400">—</span>}
            </Td>
          </tr>
        )
      })}
    </Table>
  )
}

// ---------------- سجل العمليات ----------------

const eventDot: Record<string, string> = {
  submitted: 'bg-sky-500',
  approved: 'bg-emerald-500',
  completed: 'bg-emerald-600',
  returned: 'bg-amber-500',
  withdrawn: 'bg-slate-400',
  cancelled: 'bg-red-500',
}

export function eventLabel(e: FormEvent, template: FormTemplate): string {
  const stage = e.stageKey ? stageOf(template, e.stageKey) : undefined
  const withStage = (decision: string) => (stage && decision !== stage.label ? `${decision} — ${stage.label}` : decision)
  if (e.action === 'approved' && stage) return withStage(stage.approveLabel)
  if (e.action === 'returned' && stage) return withStage(stage.returnLabel)
  return FORM_EVENT_LABELS[e.action] ?? e.action
}

export function FormEventLog({ events, template }: { events: FormEvent[]; template: FormTemplate }) {
  return (
    <ol className="relative space-y-3.5 border-r border-slate-200 pr-4">
      {[...events].reverse().map((e) => {
        const inline = e.action === 'attachment_added' || e.action === 'attachment_deleted'
        return (
          <li key={e.id} className="relative">
            <span className={`absolute top-1.5 -right-[21px] size-2.5 rounded-full ring-4 ring-white ${eventDot[e.action] ?? 'bg-slate-300'}`} />
            <div className="text-sm">
              <span className="font-medium text-slate-800">{eventLabel(e, template)}</span>
              {inline && e.comment && <span className="text-slate-600">: {e.comment}</span>}
              <span className="text-slate-500"> — {e.userName}</span>
            </div>
            <div className="text-xs text-slate-400">
              {fmtDateTime(e.createdAt)}
              {e.approvalRef && <> · <span className="ltr whitespace-nowrap font-mono">{e.approvalRef}</span></>}
            </div>
            {!inline && e.comment && <p className="mt-1 rounded-md bg-slate-50 px-3 py-2 text-sm whitespace-pre-wrap text-slate-700">{e.comment}</p>}
          </li>
        )
      })}
    </ol>
  )
}
