import { useEffect, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useMe } from '../../auth'
import { api } from '../../lib/api'
import { FORM_STATUS_LABELS } from '../../lib/domain'
import { fmtDate, fmtDateTime } from '../../lib/format'
import type { FormDetail, FormFieldDef } from '../../lib/types'
import { Alert, Button, PageLoader } from '../../components/ui'
import { decisionLabel, rowsOf, stageOf, tally, textOf } from '../../components/forms/FormParts'

const cell = 'border border-slate-400 px-2.5 py-1.5 align-top'
const head = `${cell} bg-slate-100 font-semibold`

/** نسخة النموذج للطباعة أو الحفظ PDF، بتخطيط النموذج الورقي. */
export default function FormPrintPage() {
  const { id } = useParams()
  const me = useMe()
  const q = useQuery({ queryKey: ['form', id], queryFn: () => api<FormDetail>(`/forms/${id}`) })

  useEffect(() => {
    if (q.data) document.title = `${q.data.refNo} — ${q.data.template.title}`
    return () => { document.title = 'نظام توثيق الإجراءات' }
  }, [q.data])

  if (q.isPending) return <PageLoader />
  if (q.isError) return <div className="p-8"><Alert>{q.error.message}</Alert></div>
  const f = q.data
  const t = f.template
  const text = (v: string) => v ? <span className="whitespace-pre-wrap">{v}</span> : <span className="text-slate-400">—</span>

  function fieldRow(field: FormFieldDef): ReactNode {
    if (field.type === 'signoff') {
      const stage = stageOf(t, field.stage)
      const s = f.signoffs.find((x) => x.stageKey === field.stage)
      const decided = s?.decision === 'approved' || s?.decision === 'returned'
      return (
        <tr key={field.key}>
          <td className={`${head} w-[32%]`}>{field.label}</td>
          <td className={cell}>
            {decided ? (
              <>
                <div className="font-semibold">{decisionLabel(stage, s!.decision)}</div>
                {s!.comment && <div className="whitespace-pre-wrap">{s!.comment}</div>}
                <div className="text-xs text-slate-600">{s!.signerName} · {fmtDate(s!.decidedAt)} · <span className="ltr whitespace-nowrap font-mono">{s!.approvalRef}</span></div>
              </>
            ) : <span className="text-slate-400">{stage ? `${stage.approveLabel} / ${stage.returnLabel}: لم يصدر بعد` : '—'}</span>}
          </td>
        </tr>
      )
    }
    if (field.type === 'tally') {
      const { total, counts } = tally(t, f.data, field)
      return (
        <tr key={field.key}>
          <td className={`${head} w-[32%]`}>{field.label}</td>
          <td className={cell}>إجمالي الحالات: {total}{counts.map((c) => `   ${c.option}: ${c.count}`).join('')}</td>
        </tr>
      )
    }
    if (field.type === 'table') return null
    const v = textOf(f.data, field.key)
    return (
      <tr key={field.key}>
        <td className={`${head} w-[32%]`}>{field.label}</td>
        <td className={cell}>{field.type === 'date' ? (v ? fmtDate(v) : text('')) : text(v)}</td>
      </tr>
    )
  }

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] items-center justify-between px-2">
        <Link to={`/forms/${f.id}`} className="text-sm text-brand-700 hover:underline">→ العودة</Link>
        <Button onClick={() => window.print()}>طباعة / حفظ PDF</Button>
      </div>
      <article className="mx-auto max-w-[210mm] bg-white p-[14mm] text-[13px] leading-6 shadow-sm print:max-w-none print:p-0 print:shadow-none">
        {f.status !== 'approved' && (
          <div className="mb-4 border-2 border-dashed border-red-400 py-2 text-center text-sm font-bold text-red-600">
            نسخة غير معتمدة — {FORM_STATUS_LABELS[f.status]}
          </div>
        )}
        <header className="mb-4 flex items-start justify-between gap-4 border-b-2 border-slate-800 pb-3">
          <div>
            <div className="text-base font-bold">{me.settings.orgName}</div>
            <div className="text-xs text-slate-600">{t.owner}</div>
          </div>
          <h1 className="text-lg font-bold">{t.title}</h1>
        </header>

        <table className="mb-2 w-full border-collapse">
          <tbody>
            <tr>
              <td className={`${head} w-[32%]`}>اسم المنتج ورقم المرجع والتاريخ</td>
              <td className={cell}>{f.product.name} · <span className="ltr whitespace-nowrap font-mono">{f.refNo}</span> · {fmtDate(f.createdAt)}</td>
            </tr>
            <tr>
              <td className={head}>الإدارة المعنية ومعدّ النموذج</td>
              <td className={cell}>{f.department.name} · {f.createdBy.name}{f.creatorDepartment && ` (${f.creatorDepartment.name})`}</td>
            </tr>
          </tbody>
        </table>
        <p className="mb-4 text-sm"><span className="font-semibold">المرجع المرتبط: </span>{t.reference}{f.procedure && ` (${f.procedure.code})`}</p>

        {t.sections.map((section) => (
          <section key={section.key} className="mb-5 break-inside-avoid-page">
            <h2 className="mb-1.5 text-sm font-bold">{section.title}</h2>
            {section.fields.some((x) => x.type !== 'table') && (
              <table className="mb-2 w-full border-collapse">
                <tbody>{section.fields.map(fieldRow)}</tbody>
              </table>
            )}
            {section.fields.map((field) => {
              if (field.type !== 'table') return null
              const rows = rowsOf(f.data, field.key)
              return (
                <div key={field.key} className="mb-2">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className={`${head} w-8`}>{field.fixedRows ? field.rowHeader : 'م'}</th>
                        {field.columns.map((c) => <th key={c.key} className={head}>{c.label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 && (
                        <tr><td className={`${cell} text-center text-slate-400`} colSpan={field.columns.length + 1}>لا توجد صفوف</td></tr>
                      )}
                      {rows.map((r, i) => (
                        <tr key={i} className="break-inside-avoid">
                          <td className={field.fixedRows ? head : cell}>{field.fixedRows ? field.fixedRows[i] : i + 1}</td>
                          {field.columns.map((c) => (
                            <td key={c.key} className={cell}>{c.type === 'date' && r[c.key] ? fmtDate(r[c.key]) : text(r[c.key] ?? '')}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {field.note && <p className="mt-1 text-xs text-slate-600">{field.note}</p>}
                </div>
              )
            })}
            {section.warning && <p className="text-xs font-semibold text-slate-700">{section.warning}</p>}
          </section>
        ))}

        <section className="break-inside-avoid">
          <h2 className="mb-1.5 text-sm font-bold">المراجعة والتوثيق</h2>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={head}>الدور</th>
                <th className={head}>الاسم</th>
                <th className={head}>تاريخ القرار ومرجع الموافقة الإلكترونية</th>
              </tr>
            </thead>
            <tbody>
              {[{ seq: 0, label: t.preparer.label, role: t.preparer.role, stage: undefined }, ...t.stages.map((s, i) => ({ seq: i + 1, label: s.label, role: s.role, stage: s }))].map((r) => {
                const s = f.signoffs.find((x) => x.seq === r.seq)
                return (
                  <tr key={r.seq}>
                    <td className={cell}>{r.label}: {r.role}</td>
                    <td className={`${cell} whitespace-nowrap`}>{s?.signerName ?? s?.assignee.name ?? (r.seq === 0 ? f.createdBy.name : '')}</td>
                    <td className={cell}>
                      {s?.decidedAt ? (
                        <>
                          <div>{decisionLabel(r.stage, s.decision)} · {fmtDate(s.decidedAt)}</div>
                          <div className="ltr whitespace-nowrap font-mono text-xs">{s.approvalRef}</div>
                        </>
                      ) : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-600">تُسجل الموافقات إلكترونياً بهوية صاحب الصلاحية وتاريخ القرار وتعليقه، مع حفظ سجل العمليات.</p>
          <p className="mt-3 text-center text-xs text-slate-500">
            النسخة المعتمدة هي المحفوظة في النظام؛ طُبعت في {fmtDateTime(new Date().toISOString())}.
          </p>
        </section>
      </article>
    </div>
  )
}
