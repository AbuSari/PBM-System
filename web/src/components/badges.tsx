import { FORM_STATUS_LABELS, PROCEDURE_STATUS_LABELS, VERSION_STATUS_LABELS, type ProcedureStatus, type VersionStatus } from '../lib/domain'
import type { FormStatus } from '../lib/types'

const versionStyles: Record<VersionStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 ring-slate-200',
  in_review: 'bg-amber-50 text-amber-800 ring-amber-200',
  pending_approval: 'bg-brand-50 text-brand-800 ring-brand-200',
  published: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  superseded: 'bg-zinc-100 text-zinc-500 ring-zinc-200',
}

const procedureStyles: Record<ProcedureStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 ring-slate-200',
  published: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  archived: 'bg-zinc-100 text-zinc-600 ring-zinc-300',
}

const base = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset before:size-1.5 before:rounded-full before:bg-current before:opacity-70'

export function VersionBadge({ status }: { status: VersionStatus }) {
  return <span className={`${base} ${versionStyles[status]}`}>{VERSION_STATUS_LABELS[status]}</span>
}

export function ProcedureBadge({ status }: { status: ProcedureStatus }) {
  return <span className={`${base} ${procedureStyles[status]}`}>{PROCEDURE_STATUS_LABELS[status]}</span>
}

export function Code({ children }: { children: string }) {
  return <span className="ltr rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[0.7rem] font-medium text-ink-700">{children}</span>
}

const formStyles: Record<FormStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 ring-slate-200',
  in_progress: 'bg-brand-50 text-brand-800 ring-brand-200',
  returned: 'bg-amber-50 text-amber-800 ring-amber-200',
  approved: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  cancelled: 'bg-zinc-100 text-zinc-500 ring-zinc-200',
}

export function FormBadge({ status }: { status: FormStatus }) {
  return <span className={`${base} ${formStyles[status]}`}>{FORM_STATUS_LABELS[status]}</span>
}
