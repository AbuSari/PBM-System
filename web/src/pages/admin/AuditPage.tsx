import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../lib/api'
import { fmtDateTime } from '../../lib/format'
import type { AuditEntry, Paged } from '../../lib/types'
import { Alert, Button, Card, EmptyState, PageHeader, PageLoader, Select, Table, Td } from '../../components/ui'

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'تسجيل دخول',
  'auth.login_failed': 'محاولة دخول فاشلة',
  'auth.password_changed': 'تغيير كلمة المرور',
  'user.locked': 'قفل حساب',
  'user.created': 'إنشاء مستخدم',
  'user.updated': 'تعديل مستخدم',
  'user.password_reset': 'إعادة تعيين كلمة مرور',
  'user.recovered': 'استعادة حساب مدير النظام',
  'system.setup': 'تهيئة النظام',
  'department.created': 'إنشاء إدارة',
  'department.updated': 'تعديل إدارة',
  'department.deleted': 'حذف إدارة',
  'category.created': 'إنشاء تصنيف',
  'category.updated': 'تعديل تصنيف',
  'category.deleted': 'حذف تصنيف',
  'settings.updated': 'تعديل الإعدادات',
  'procedure.created': 'إنشاء إجراء',
  'procedure.updated': 'تعديل بيانات إجراء',
  'procedure.deleted': 'حذف إجراء',
  'procedure.archived': 'أرشفة إجراء',
  'procedure.restored': 'استعادة إجراء',
  'procedure.review_confirmed': 'تأكيد مراجعة دورية',
  'version.created': 'بدء إصدار جديد',
  'version.deleted': 'حذف مسودة',
  'version.submitted': 'إرسال للاعتماد',
  'version.reviewed': 'موافقة المراجعة',
  'version.review_rejected': 'إعادة من المراجعة',
  'version.approval_rejected': 'إعادة من الاعتماد',
  'version.published': 'اعتماد ونشر',
  'version.withdrawn': 'سحب للتعديل',
  'attachment.added': 'إضافة مرفق',
  'attachment.deleted': 'حذف مرفق',
}

export default function AuditPage() {
  const [page, setPage] = useState(1)
  const [action, setAction] = useState('')
  const q = useQuery({
    queryKey: ['audit', page, action],
    queryFn: () => api<Paged<AuditEntry>>(`/audit?page=${page}&pageSize=50${action ? `&action=${encodeURIComponent(action)}` : ''}`),
    placeholderData: keepPreviousData,
  })
  if (q.isPending) return <PageLoader />
  if (q.isError) return <Alert>{q.error.message}</Alert>
  const pages = Math.max(1, Math.ceil(q.data.total / q.data.pageSize))

  return (
    <>
      <PageHeader title="سجل التدقيق" subtitle="كل العمليات المهمة في النظام: من، ماذا، متى، ومن أي عنوان." />
      <Card>
        <div className="mb-4 w-64">
          <Select aria-label="نوع العملية" value={action} onChange={(e) => { setAction(e.target.value); setPage(1) }}>
            <option value="">كل العمليات</option>
            <option value="auth.">الدخول والحسابات</option>
            <option value="user.">المستخدمون</option>
            <option value="procedure.">الإجراءات</option>
            <option value="version.">الإصدارات والاعتماد</option>
            <option value="attachment.">المرفقات</option>
          </Select>
        </div>
        <Table head={['الوقت', 'المستخدم', 'العملية', 'التفاصيل', 'العنوان']} empty={q.data.items.length === 0 && <EmptyState>لا توجد سجلات.</EmptyState>}>
          {q.data.items.map((a) => (
            <tr key={a.id}>
              <Td className="text-xs whitespace-nowrap text-slate-500">{fmtDateTime(a.createdAt)}</Td>
              <Td>{a.actorName ?? '—'}</Td>
              <Td>{ACTION_LABELS[a.action] ?? a.action}</Td>
              <Td>{a.details ? <pre className="ltr max-w-md overflow-x-auto text-left text-[11px] leading-5 whitespace-pre-wrap text-slate-500">{a.details}</pre> : '—'}</Td>
              <Td><span className="ltr text-xs text-slate-500">{a.ip ?? '—'}</span></Td>
            </tr>
          ))}
        </Table>
        {pages > 1 && (
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</Button>
            <span className="self-center text-sm text-slate-600">صفحة {page} من {pages}</span>
            <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>التالي</Button>
          </div>
        )}
      </Card>
    </>
  )
}
