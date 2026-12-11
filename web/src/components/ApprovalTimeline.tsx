import { APPROVAL_DECISION_LABELS, APPROVAL_STAGE_LABELS } from '../lib/domain'
import { fmtDateTime } from '../lib/format'
import type { ApprovalEntry } from '../lib/types'

const dot: Record<string, string> = {
  submitted: 'bg-sky-500',
  approved: 'bg-emerald-500',
  rejected: 'bg-red-500',
  withdrawn: 'bg-slate-400',
}

export default function ApprovalTimeline({ items }: { items: ApprovalEntry[] }) {
  if (items.length === 0) return <p className="text-sm text-slate-400">لم يُرسل للاعتماد بعد.</p>
  return (
    <ol className="relative space-y-4 border-r border-slate-200 pr-4">
      {items.map((a) => (
        <li key={a.id} className="relative">
          <span className={`absolute top-1.5 -right-[21px] size-2.5 rounded-full ring-4 ring-white ${dot[a.decision] ?? 'bg-slate-400'}`} />
          <div className="text-sm">
            <span className="font-medium text-slate-800">{APPROVAL_STAGE_LABELS[a.stage] ?? a.stage}: {APPROVAL_DECISION_LABELS[a.decision] ?? a.decision}</span>
            <span className="text-slate-500"> — {a.userName}</span>
          </div>
          <div className="text-xs text-slate-400">{fmtDateTime(a.createdAt)}</div>
          {a.comment && <p className="mt-1 rounded-md bg-slate-50 px-3 py-2 text-sm whitespace-pre-wrap text-slate-700">{a.comment}</p>}
        </li>
      ))}
    </ol>
  )
}
