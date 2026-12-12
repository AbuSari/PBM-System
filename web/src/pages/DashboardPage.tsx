import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useMe } from '../auth'
import { api } from '../lib/api'
import { fmtDate, relativeTime } from '../lib/format'
import type { Dashboard } from '../lib/types'
import { Alert, Card, EmptyState, PageHeader, PageLoader } from '../components/ui'
import { Code, FormBadge, VersionBadge } from '../components/badges'

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`mt-1 text-3xl font-bold ${tone}`}>{value}</div>
    </div>
  )
}

export default function DashboardPage() {
  const me = useMe()
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard') })
  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  const d = q.data

  return (
    <>
      <PageHeader title={`أهلاً، ${me.name}`} subtitle={me.settings.orgName} />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="مهام بانتظارك" value={d.stats.myTasks} tone={d.stats.myTasks ? 'text-amber-600' : 'text-slate-900'} />
        <Stat label="إجراءات منشورة" value={d.stats.published} tone="text-brand-700" />
        <Stat label="إجراءات قيد العمل" value={d.stats.inProgress} tone="text-slate-900" />
        <Stat label="مراجعة دورية مستحقة" value={d.stats.dueForReview} tone={d.stats.dueForReview ? 'text-red-600' : 'text-slate-900'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="بانتظار إجرائك" className="lg:col-span-2">
          {d.formTasks.length > 0 && (
            <ul className={`divide-y divide-slate-100 ${d.tasks.length > 0 ? 'mb-2 border-b border-slate-100' : ''}`}>
              {d.formTasks.map((t) => (
                <li key={t.id}>
                  <Link to={`/forms/${t.id}`} className="flex flex-wrap items-center gap-3 py-3 hover:bg-slate-50">
                    <span className="rounded-md bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-800">توقيع: {t.stage}</span>
                    <Code>{t.refNo}</Code>
                    <span className="flex-1 font-medium text-slate-800">{t.templateTitle} · {t.productName}</span>
                    <span className="text-xs text-slate-500">{t.createdByName} · {relativeTime(t.updatedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {d.tasks.length === 0 && d.formTasks.length === 0 ? (
            <EmptyState>لا توجد مهام بانتظارك حالياً.</EmptyState>
          ) : d.tasks.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {d.tasks.map((t) => (
                <li key={t.versionId}>
                  <Link to={`/versions/${t.versionId}`} className="flex flex-wrap items-center gap-3 py-3 hover:bg-slate-50">
                    <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${t.action === 'review' ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>
                      {t.action === 'review' ? 'مراجعة' : 'اعتماد'}
                    </span>
                    <Code>{t.code}</Code>
                    <span className="flex-1 font-medium text-slate-800">{t.title}</span>
                    <span className="text-xs text-slate-500">{t.departmentName} · إصدار {t.versionNo}{t.submittedAt && ` · ${relativeTime(t.submittedAt)}`}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="أعمالي قيد التحرير">
          {d.myWork.length === 0 ? (
            <EmptyState>لا توجد مسودات لك.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {d.myWork.map((w) => (
                <li key={w.versionId}>
                  <Link to={`/versions/${w.versionId}`} className="flex items-center gap-3 py-2.5 hover:bg-slate-50">
                    <Code>{w.code}</Code>
                    <span className="flex-1 truncate text-sm">{w.title}</span>
                    <VersionBadge status={w.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {d.myForms.length > 0 && (
          <Card title="نماذجي الجارية" className="lg:col-span-2" actions={<Link to="/forms?scope=mine" className="text-sm text-brand-700 hover:underline">كل نماذجي ←</Link>}>
            <ul className="divide-y divide-slate-100">
              {d.myForms.map((f) => (
                <li key={f.id}>
                  <Link to={`/forms/${f.id}`} className="flex flex-wrap items-center gap-3 py-2.5 hover:bg-slate-50">
                    <Code>{f.refNo}</Code>
                    <span className="flex-1 truncate text-sm">{f.templateTitle} · {f.productName}</span>
                    <FormBadge status={f.status} />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card title="مراجعة دورية خلال 30 يوماً">
          {d.dueForReview.length === 0 ? (
            <EmptyState>لا توجد إجراءات مستحقة المراجعة.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {d.dueForReview.map((p) => (
                <li key={p.procedureId}>
                  <Link to={`/procedures/${p.procedureId}`} className="flex items-center gap-3 py-2.5 hover:bg-slate-50">
                    <Code>{p.code}</Code>
                    <span className="flex-1 truncate text-sm">{p.title}</span>
                    <span className={`text-xs ${p.overdue ? 'font-semibold text-red-600' : 'text-slate-500'}`}>
                      {p.overdue ? 'متأخرة · ' : ''}{fmtDate(p.nextReviewAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="أحدث الإجراءات المنشورة" className="lg:col-span-2" actions={<Link to="/procedures" className="text-sm text-brand-700 hover:underline">دليل الإجراءات ←</Link>}>
          {d.recentlyPublished.length === 0 ? (
            <EmptyState>لم يُنشر أي إجراء بعد.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {d.recentlyPublished.map((p) => (
                <li key={p.versionId}>
                  <Link to={`/procedures/${p.procedureId}`} className="flex flex-wrap items-center gap-3 py-2.5 hover:bg-slate-50">
                    <Code>{p.code}</Code>
                    <span className="flex-1 text-sm font-medium">{p.title}</span>
                    <span className="text-xs text-slate-500">{p.departmentName} · إصدار {p.versionNo} · {fmtDate(p.publishedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  )
}
