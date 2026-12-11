import { useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { relativeTime } from '../lib/format'
import type { NotificationItem } from '../lib/types'
import { Alert, Button, Card, EmptyState, PageHeader, PageLoader } from '../components/ui'

export default function NotificationsPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: NotificationItem[]; unreadCount: number }>('/notifications') })
  const readAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  })

  async function open(n: NotificationItem) {
    if (!n.readAt) {
      await api(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => undefined)
      qc.invalidateQueries({ queryKey: ['notifications'] })
    }
    if (n.link?.startsWith('/')) navigate(n.link)
  }

  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>

  return (
    <>
      <PageHeader
        title="التنبيهات"
        actions={q.data.unreadCount > 0 && <Button variant="secondary" busy={readAll.isPending} onClick={() => readAll.mutate()}>تعليم الكل كمقروء</Button>}
      />
      <Card>
        {q.data.items.length === 0 ? (
          <EmptyState>لا توجد تنبيهات.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {q.data.items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => void open(n)} className="flex w-full items-start gap-3 px-2 py-3 text-right hover:bg-slate-50">
                  <span className={`mt-2 size-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-brand-600'}`} />
                  <span className="flex-1">
                    <span className={`block text-sm ${n.readAt ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</span>
                    {n.body && <span className="mt-0.5 block text-sm text-slate-500">{n.body}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-slate-400">{relativeTime(n.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}
