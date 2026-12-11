import type { ReactNode } from 'react'
import { ATTACHMENT_KIND_LABELS } from '../lib/domain'
import { fmtSize } from '../lib/format'
import type { VersionDetail } from '../lib/types'

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="break-inside-avoid-page">
      <h3 className="mb-2 flex items-center gap-2 text-base font-semibold text-slate-900">
        <span className="flex size-6 items-center justify-center rounded-md bg-brand-50 text-xs font-bold text-brand-800 print:border print:border-slate-300">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  )
}

function Text({ value }: { value: string }) {
  return value.trim() ? (
    <p className="text-sm leading-7 whitespace-pre-wrap text-slate-700">{value}</p>
  ) : (
    <p className="text-sm text-slate-400">لا يوجد.</p>
  )
}

/** عرض محتوى الإصدار بالترتيب القياسي لوثيقة الإجراء (يُستخدم في العرض والطباعة). */
export default function VersionContent({ v, print }: { v: VersionDetail; print?: boolean }) {
  let n = 0
  return (
    <div className="space-y-7">
      <Section n={++n} title="الغرض"><Text value={v.purpose} /></Section>
      <Section n={++n} title="النطاق"><Text value={v.scope} /></Section>
      {v.definitions.trim() && <Section n={++n} title="التعريفات"><Text value={v.definitions} /></Section>}
      {v.responsibilities.trim() && <Section n={++n} title="المسؤوليات"><Text value={v.responsibilities} /></Section>}

      <Section n={++n} title="خطوات الإجراء">
        {v.steps.length === 0 ? (
          <p className="text-sm text-slate-400">لا توجد خطوات بعد.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 text-right text-xs font-semibold text-slate-600">
                  <th className="w-10 border border-slate-200 px-2 py-2">#</th>
                  <th className="border border-slate-200 px-3 py-2">الخطوة</th>
                  <th className="border border-slate-200 px-3 py-2">المسؤول</th>
                  <th className="border border-slate-200 px-3 py-2">المدة</th>
                  <th className="border border-slate-200 px-3 py-2">المدخلات / المخرجات</th>
                </tr>
              </thead>
              <tbody>
                {v.steps.map((s, i) => (
                  <tr key={s.id ?? i} className="break-inside-avoid align-top">
                    <td className="border border-slate-200 px-2 py-2 text-center font-semibold text-slate-500">{i + 1}</td>
                    <td className="border border-slate-200 px-3 py-2">
                      <div className="font-medium text-slate-900">{s.title}</div>
                      {s.description && <div className="mt-1 leading-6 whitespace-pre-wrap text-slate-600">{s.description}</div>}
                    </td>
                    <td className="border border-slate-200 px-3 py-2 text-slate-700">{s.responsible || '—'}</td>
                    <td className="border border-slate-200 px-3 py-2 whitespace-nowrap text-slate-700">{s.duration || '—'}</td>
                    <td className="border border-slate-200 px-3 py-2 text-xs leading-6 text-slate-600">
                      {s.inputs && <div><span className="font-semibold">مدخلات:</span> {s.inputs}</div>}
                      {s.outputs && <div><span className="font-semibold">مخرجات:</span> {s.outputs}</div>}
                      {!s.inputs && !s.outputs && '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {v.references.trim() && <Section n={++n} title="المراجع"><Text value={v.references} /></Section>}

      <Section n={++n} title="النماذج والمرفقات">
        {v.attachments.length === 0 ? (
          <p className="text-sm text-slate-400">لا توجد مرفقات.</p>
        ) : (
          <ul className="space-y-1.5">
            {v.attachments.map((a) => (
              <li key={a.id} className="flex items-center gap-2 text-sm">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{ATTACHMENT_KIND_LABELS[a.kind]}</span>
                {print ? (
                  <span>{a.fileName}</span>
                ) : (
                  <a href={`/api/attachments/${a.id}`} className="text-brand-700 hover:underline">{a.fileName}</a>
                )}
                <span className="text-xs text-slate-400">({fmtSize(a.size)})</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}
