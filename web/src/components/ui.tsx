import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { Link } from 'react-router'

type Variant = 'primary' | 'accent' | 'secondary' | 'danger' | 'ghost'

const variants: Record<Variant, string> = {
  primary: 'bg-ink-900 text-white shadow-sm hover:bg-ink-700 disabled:bg-ink-900/40',
  accent: 'bg-volt-400 text-ink-950 shadow-sm hover:bg-volt-300 disabled:bg-volt-200 disabled:text-ink-500',
  secondary: 'bg-white text-ink-800 ring-1 ring-slate-200 ring-inset hover:bg-slate-50 disabled:text-slate-400',
  danger: 'bg-white text-red-700 ring-1 ring-red-200 ring-inset hover:bg-red-50 disabled:text-red-300',
  ghost: 'text-slate-600 hover:bg-slate-200/60 hover:text-ink-900',
}

const buttonBase = 'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed'

export function Button({
  variant = 'primary', busy, className = '', children, ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={`${buttonBase} ${variants[variant]} ${className}`}
    >
      {busy && <Spinner small />}
      {children}
    </button>
  )
}

export function ButtonLink({ to, variant = 'secondary', children, className = '' }: { to: string; variant?: Variant; children: ReactNode; className?: string }) {
  return (
    <Link to={to} className={`${buttonBase} ${variants[variant]} ${className}`}>
      {children}
    </Link>
  )
}

export function Spinner({ small }: { small?: boolean }) {
  return (
    <span
      role="status"
      aria-label="جارٍ التحميل"
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${small ? 'size-4' : 'size-6 text-brand-600'}`}
    />
  )
}

export function PageLoader() {
  return (
    <div className="flex justify-center py-20">
      <Spinner />
    </div>
  )
}

export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: string; error?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-ink-800">{label}</label>
      {children}
      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}

const control = 'block w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-ink-900 placeholder:text-slate-400 transition-colors focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-500/15 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500'

export function Input({ label, hint, error, className = '', ...props }: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string; error?: string }) {
  const id = useId()
  const input = <input id={id} {...props} className={`${control} ${className}`} />
  return label ? <Field label={label} hint={hint} error={error} htmlFor={id}>{input}</Field> : input
}

export function TextArea({ label, hint, className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string }) {
  const id = useId()
  const el = <textarea id={id} rows={4} {...props} className={`${control} leading-7 ${className}`} />
  return label ? <Field label={label} hint={hint} htmlFor={id}>{el}</Field> : el
}

export function Select({ label, hint, className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label?: string; hint?: string }) {
  const id = useId()
  const el = <select id={id} {...props} className={`${control} ${className}`}>{children}</select>
  return label ? <Field label={label} hint={hint} htmlFor={id}>{el}</Field> : el
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-(--radius-card) bg-white shadow-(--shadow-card) ring-1 ring-slate-900/5 ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-1">
          {title && <h2 className="text-base font-semibold text-ink-900">{title}</h2>}
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
      )}
      <div className="px-6 pt-3 pb-5">{children}</div>
    </section>
  )
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'info' | 'success' | 'warning'; children: ReactNode }) {
  const styles = {
    error: 'border-red-200 bg-red-50 text-red-800',
    info: 'border-brand-200 bg-brand-50 text-brand-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
  }[kind]
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-2xl border px-4 py-3 text-sm ${styles}`}>{children}</div>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-slate-500">{children}</p>
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight text-ink-950">{title}</h1>
        {subtitle && <div className="mt-1.5 text-sm text-slate-500">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

/** نافذة حوار مبنية على عنصر dialog الأصلي (إدارة التركيز وزر Esc مدمجان). */
export function Modal({ open, onClose, title, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      className={`m-auto w-[calc(100%-2rem)] rounded-3xl bg-white p-0 text-slate-800 shadow-2xl ring-1 ring-slate-900/5 backdrop:bg-ink-950/50 backdrop:backdrop-blur-sm ${wide ? 'max-w-2xl' : 'max-w-lg'}`}
    >
      {open && (
        <div dir="rtl">
          <header className="flex items-center justify-between px-6 pt-5 pb-2">
            <h2 className="text-lg font-semibold text-ink-950">{title}</h2>
            <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-ink-900" aria-label="إغلاق">✕</button>
          </header>
          <div className="max-h-[70vh] space-y-4 overflow-y-auto px-6 py-3">{children}</div>
          {footer && <footer className="flex flex-wrap justify-start gap-2 px-6 pt-3 pb-5">{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-right text-xs font-medium text-slate-500">
            {head.map((h, i) => <th key={i} className="bg-slate-50 px-3 py-2.5 whitespace-nowrap first:rounded-r-xl last:rounded-l-xl">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
      {empty}
    </div>
  )
}

export function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`px-3 py-3 align-top ${className}`}>{children}</td>
}
