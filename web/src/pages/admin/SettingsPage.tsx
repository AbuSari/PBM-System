import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMe } from '../../auth'
import { api, errorMessage } from '../../lib/api'
import type { AppSettings } from '../../lib/types'
import { Alert, Button, Card, Input, PageHeader } from '../../components/ui'

export default function SettingsPage() {
  const me = useMe()
  const qc = useQueryClient()
  const [form, setForm] = useState<AppSettings>(me.settings)
  const save = useMutation({
    mutationFn: () => api<AppSettings>('/settings', { method: 'PUT', body: form }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  })

  return (
    <div className="max-w-2xl">
      <PageHeader title="الإعدادات" />
      <Card>
        <div className="space-y-5">
          {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
          {save.isSuccess && <Alert kind="success">تم حفظ الإعدادات.</Alert>}
          <Input label="اسم الجهة" hint="يظهر في الواجهة وترويسة الإجراءات المطبوعة" value={form.orgName} onChange={(e) => setForm({ ...form, orgName: e.target.value })} />
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700">مستويات الاعتماد</legend>
            <div className="space-y-2">
              {([
                [1, 'مستوى واحد (الافتراضي)', 'اعتماد واحد ينشر الإجراء: من مدير الإدارة (المراجع) لإجراءات إدارته، أو من المعتمِد أو الجودة.'],
                [2, 'مستويان', 'مراجعة مدير الإدارة أولاً، ثم الاعتماد النهائي من المعتمِد أو الجودة.'],
              ] as const).map(([value, label, desc]) => (
                <label key={value} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${form.approvalLevels === value ? 'border-brand-600 bg-brand-50' : 'border-slate-200'}`}>
                  <input type="radio" name="levels" className="mt-1 accent-brand-700" checked={form.approvalLevels === value} onChange={() => setForm({ ...form, approvalLevels: value })} />
                  <span>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-slate-500">{desc}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">يُطبَّق التغيير على الإصدارات التي تُرسل بعد الحفظ.</p>
          </fieldset>
          <Button busy={save.isPending} onClick={() => save.mutate()}>حفظ</Button>
        </div>
      </Card>
    </div>
  )
}
