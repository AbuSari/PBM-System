import { useState, type ReactNode } from 'react'
import { NavLink, Outlet, Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useAuth, useMe } from '../auth'
import { api } from '../lib/api'
import { ROLE_LABELS } from '../lib/domain'

function todayLabel() {
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0" aria-hidden>
      <path d={d} />
    </svg>
  )
}

const icons = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  plus: 'M12 5v14M5 12h14',
  bell: 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
  users: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8M23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8',
  building: 'M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8zM7 7h.01',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  log: 'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
  form: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2M9 12h6M9 16h6',
  box: 'M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16zM3.3 7L12 12l8.7-5M12 22V12',
}

function NavItem({ to, icon, children, badge, end }: { to: string; icon: string; children: ReactNode; badge?: number; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-full px-3.5 py-2.5 text-sm font-medium transition-colors ${
          isActive ? 'bg-volt-400 text-ink-950' : 'text-slate-400 hover:bg-white/5 hover:text-white'
        }`
      }
    >
      <Icon d={icon} />
      <span className="flex-1">{children}</span>
      {!!badge && <span className="min-w-6 rounded-full bg-brand-500 px-2 py-0.5 text-center text-xs font-semibold text-white">{badge}</span>}
    </NavLink>
  )
}

export default function Layout() {
  const me = useMe()
  const { logout, can } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const notifications = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ unreadCount: number }>('/notifications'),
    refetchInterval: 60_000,
    enabled: !me.mustChangePassword,
  })
  const canCreate = can('quality', 'author')
  const isAdmin = me.roles.includes('admin')

  const nav = (
    <nav className="flex flex-col gap-1" onClick={() => setMenuOpen(false)}>
      <NavItem to="/" icon={icons.home} end>لوحة المعلومات</NavItem>
      <NavItem to="/procedures" icon={icons.list} end>دليل الإجراءات</NavItem>
      {canCreate && <NavItem to="/procedures/new" icon={icons.plus}>إجراء جديد</NavItem>}
      <NavItem to="/forms" icon={icons.form}>النماذج الإلكترونية</NavItem>
      <NavItem to="/notifications" icon={icons.bell} badge={notifications.data?.unreadCount}>التنبيهات</NavItem>
      {can('quality') && (
        <>
          <p className="mt-6 mb-1.5 px-3.5 text-[0.7rem] font-medium tracking-wide text-ink-500">الإدارة</p>
          {isAdmin && <NavItem to="/admin/users" icon={icons.users}>المستخدمون</NavItem>}
          {isAdmin && <NavItem to="/admin/departments" icon={icons.building}>الإدارات</NavItem>}
          <NavItem to="/admin/categories" icon={icons.tag}>التصنيفات</NavItem>
          <NavItem to="/admin/products" icon={icons.box}>سجل المنتجات</NavItem>
          {isAdmin && <NavItem to="/admin/settings" icon={icons.settings}>الإعدادات</NavItem>}
          <NavItem to="/admin/audit" icon={icons.log}>سجل التدقيق</NavItem>
        </>
      )}
    </nav>
  )

  return (
    <div className="min-h-screen lg:flex">
      <aside className={`no-print z-30 w-68 shrink-0 flex-col overflow-y-auto bg-ink-950 p-4 text-white max-lg:fixed max-lg:inset-y-0 max-lg:right-0 lg:sticky lg:top-3 lg:m-3 lg:ml-0 lg:flex lg:h-[calc(100vh-1.5rem)] lg:rounded-[1.75rem] ${menuOpen ? 'flex' : 'hidden'}`}>
        <Link to="/" className="mb-7 flex items-center gap-3 px-2 pt-1">
          <img src="/favicon.svg" alt="" className="size-10 rounded-xl ring-1 ring-white/10" />
          <div className="leading-tight">
            <div className="text-[0.95rem] font-semibold text-white">توثيق الإجراءات</div>
            <div className="mt-0.5 text-xs text-ink-500">{me.settings.orgName}</div>
          </div>
        </Link>
        {nav}
        <div className="mt-auto pt-6">
          <div className="rounded-2xl bg-white/5 p-3 ring-1 ring-white/10">
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-volt-400 text-sm font-semibold text-ink-950" aria-hidden>
                {me.name.trim().charAt(0)}
              </span>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-sm font-medium text-white">{me.name}</div>
                <div className="truncate text-xs text-ink-500">{me.roles.map((r) => ROLE_LABELS[r]).join('، ')}</div>
              </div>
            </div>
            <div className="mt-3 flex gap-1">
              <Link to="/account/password" className="rounded-full px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10 hover:text-white">تغيير كلمة المرور</Link>
              <button type="button" onClick={() => void logout()} className="rounded-full px-2.5 py-1 text-xs text-red-300 hover:bg-red-500/15 hover:text-red-200">تسجيل الخروج</button>
            </div>
          </div>
        </div>
      </aside>
      {menuOpen && <div className="no-print fixed inset-0 z-20 bg-ink-950/50 backdrop-blur-sm lg:hidden" onClick={() => setMenuOpen(false)} />}

      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-10 flex items-center justify-between bg-ink-950 px-4 py-3 text-white lg:hidden">
          <button type="button" onClick={() => setMenuOpen(true)} className="rounded-full p-2 text-slate-300 hover:bg-white/10" aria-label="القائمة">
            <Icon d="M3 6h18M3 12h18M3 18h18" />
          </button>
          <span className="flex items-center gap-2 text-sm font-semibold">
            <img src="/favicon.svg" alt="" className="size-7 rounded-lg" />
            توثيق الإجراءات
          </span>
          <Link to="/notifications" className="relative rounded-full p-2 text-slate-300 hover:bg-white/10" aria-label="التنبيهات">
            <Icon d={icons.bell} />
            {!!notifications.data?.unreadCount && <span className="absolute top-1 left-1 size-2.5 rounded-full bg-volt-400 ring-2 ring-ink-950" />}
          </Link>
        </header>
        <div className="no-print mx-auto hidden max-w-6xl items-center justify-between px-6 pt-7 lg:flex">
          <span className="text-sm text-slate-500">{todayLabel()}</span>
          <Link to="/notifications" className="relative grid size-10 place-items-center rounded-full bg-white text-ink-800 shadow-(--shadow-card) ring-1 ring-slate-900/5 hover:text-brand-700" aria-label="التنبيهات">
            <Icon d={icons.bell} />
            {!!notifications.data?.unreadCount && <span className="absolute top-2 left-2 size-2.5 rounded-full bg-volt-400 ring-2 ring-white" />}
          </Link>
        </div>
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:pt-4 lg:pb-10">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
