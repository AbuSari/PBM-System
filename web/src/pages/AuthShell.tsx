import type { ReactNode } from 'react'

const FEATURES = [
  'دليل إجراءات موحّد بإصدارات واعتمادات موثّقة',
  'نماذج إلكترونية بتواقيع وأرقام اعتماد',
  'تنبيهات بالمهام وسجل تدقيق لكل عملية',
]

/** إطار صفحات الدخول والتهيئة: لوحة هوية داكنة بجانب النموذج. */
export default function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen bg-canvas p-3 lg:gap-3">
      <aside className="glow-surface relative hidden w-[44%] max-w-xl flex-col justify-between overflow-hidden rounded-[2rem] p-10 text-white lg:flex">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="size-11 rounded-xl ring-1 ring-white/10" />
          <span className="text-lg font-semibold">توثيق الإجراءات</span>
        </div>
        <div>
          <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs text-volt-300 ring-1 ring-white/10">
            <span className="size-1.5 rounded-full bg-volt-400" aria-hidden />
            منصة الإجراءات والنماذج
          </p>
          <h2 className="text-[2.6rem] leading-[1.25] font-semibold tracking-tight">
            إجراءات واضحة،
            <br />
            <span className="text-volt-400">قرارات أسرع.</span>
          </h2>
          <ul className="mt-8 space-y-3 text-sm text-slate-300">
            {FEATURES.map((f) => (
              <li key={f} className="flex items-center gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-volt-400/15 text-volt-300" aria-hidden>✓</span>
                {f}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-ink-500">نظام توثيق الإجراءات</p>
      </aside>

      <main className="flex flex-1 items-center justify-center px-2 py-10">
        <div className="w-full max-w-md">
          <div className="mb-7 flex flex-col items-center text-center lg:items-start lg:text-right">
            <img src="/favicon.svg" alt="" className="mb-4 size-12 rounded-xl lg:hidden" />
            <h1 className="text-2xl font-semibold tracking-tight text-ink-950">{title}</h1>
            {subtitle && <p className="mt-1.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <div className="rounded-[1.5rem] bg-white p-7 shadow-(--shadow-card) ring-1 ring-slate-900/5">{children}</div>
        </div>
      </main>
    </div>
  )
}
