import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useMe } from '../auth'
import { api } from '../lib/api'
import { VERSION_STATUS_LABELS } from '../lib/domain'
import { fmtDate, fmtDateTime } from '../lib/format'
import type { VersionDetail } from '../lib/types'
import { Alert, Button, PageLoader } from '../components/ui'
import VersionContent from '../components/VersionContent'

/** نسخة قابلة للطباعة أو الحفظ PDF عبر المتصفح. */
export default function PrintPage() {
  const { id } = useParams()
  const me = useMe()
  const q = useQuery({ queryKey: ['version', id], queryFn: () => api<VersionDetail>(`/versions/${id}`) })

  useEffect(() => {
    if (q.data) document.title = `${q.data.procedure.code} — ${q.data.title}`
    return () => { document.title = 'نظام توثيق الإجراءات' }
  }, [q.data])

  if (q.isPending) return <PageLoader />
  if (q.isError) return <div className="p-8"><Alert>{q.error.message}</Alert></div>
  const v = q.data
  const p = v.procedure
  const official = v.status === 'published'

  const cell = 'border border-slate-300 px-3 py-1.5'
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] items-center justify-between px-2">
        <Link to={`/versions/${v.id}`} className="text-sm text-brand-700 hover:underline">→ العودة</Link>
        <Button onClick={() => window.print()}>طباعة / حفظ PDF</Button>
      </div>
      <article className="mx-auto max-w-[210mm] bg-white p-[14mm] shadow-sm print:max-w-none print:p-0 print:shadow-none">
        {!official && (
          <div className="mb-4 border-2 border-dashed border-red-400 py-2 text-center text-sm font-bold text-red-600">
            نسخة غير معتمدة — {VERSION_STATUS_LABELS[v.status]}
          </div>
        )}
        <header className="mb-6">
          <table className="w-full border-collapse text-sm">
            <tbody>
              <tr>
                <td rowSpan={3} className={`${cell} w-1/3 text-center`}>
                  <div className="text-base font-bold">{me.settings.orgName}</div>
                  <div className="text-xs text-slate-500">{p.department.name}</div>
                </td>
                <td colSpan={2} className={`${cell} text-center text-lg font-bold`}>{v.title}</td>
              </tr>
              <tr>
                <td className={cell}><span className="text-slate-500">رمز الإجراء: </span><span className="ltr font-mono">{p.code}</span></td>
                <td className={cell}><span className="text-slate-500">رقم الإصدار: </span>{v.versionNo}</td>
              </tr>
              <tr>
                <td className={cell}><span className="text-slate-500">تاريخ السريان: </span>{fmtDate(v.effectiveDate)}</td>
                <td className={cell}><span className="text-slate-500">مالك الإجراء: </span>{p.owner.name}</td>
              </tr>
            </tbody>
          </table>
        </header>

        <VersionContent v={v} print />

        <footer className="mt-10 break-inside-avoid">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50">
                <th className={cell}>الإعداد</th>
                <th className={cell}>الاعتماد</th>
                <th className={cell}>تاريخ النشر</th>
              </tr>
            </thead>
            <tbody>
              <tr className="text-center">
                <td className={cell}>{v.createdBy.name}</td>
                <td className={cell}>{v.approvedBy?.name ?? '—'}</td>
                <td className={cell}>{fmtDate(v.publishedAt)}</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-4 text-center text-xs text-slate-500">
            النسخة المعتمدة هي المنشورة في نظام توثيق الإجراءات؛ النسخ المطبوعة للاطلاع فقط. طُبعت في {fmtDateTime(new Date().toISOString())}.
          </p>
        </footer>
      </article>
    </div>
  )
}
