import { config } from '../config'
import { requestOrigin, runAfterResponse, type Ctx } from '../context'
import type { Db } from '../db'

/** شروط اختيار المستلمين على جدول users (الاسم المستعار u) مع معاملاتها. */
export interface Recipients {
  where: string
  params: unknown[]
}

const hasRole = (roles: string[]) =>
  `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role IN (${roles.map((r) => `'${r}'`).join(', ')}))`

export const recipients = {
  reviewers: (departmentId: string): Recipients => ({
    where: `u.department_id = $1 AND ${hasRole(['reviewer'])}`,
    params: [departmentId],
  }),
  quality: (): Recipients => ({ where: hasRole(['quality']), params: [] }),
  approvers: (): Recipients => ({ where: hasRole(['approver', 'quality']), params: [] }),
  /** في وضع المستوى الواحد: المعتمِدون والجودة، ومدير الإدارة صاحبة الإجراء. */
  singleLevelApprovers: (departmentId: string): Recipients => ({
    where: `(${hasRole(['approver', 'quality'])} OR (u.department_id = $1 AND ${hasRole(['reviewer'])}))`,
    params: [departmentId],
  }),
  authorSide: (createdById: string, ownerId: string): Recipients => ({
    where: `u.id IN ($1, $2)`,
    params: [createdById, ownerId],
  }),
  users: (ids: string[]): Recipients => ({ where: `u.id = ANY($1::uuid[])`, params: [ids] }),
}

interface EmailMessage {
  to: string
  subject: string
  html: string
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

/**
 * تنبيهات داخل النظام (+ بريد عبر Resend إن ضُبط). التنبيه يُكتب في نفس المعاملة،
 * والبريد لا يُرسل إلا بعد نجاحها عبر dispatch().
 */
export class Notifier {
  private readonly pending: EmailMessage[] = []

  constructor(private readonly c: Ctx) {}

  get mailEnabled() {
    return Boolean(config.resendApiKey && config.mailFrom)
  }

  /** المستلمون النشطون عدا من نفّذ الإجراء. */
  async notify(q: Db, to: Recipients, exceptUserId: string | null, title: string, body: string, link: string) {
    const exceptParam = `$${to.params.length + 1}`
    const users = await q.many<{ id: string; email: string; name: string }>(
      `SELECT DISTINCT u.id, u.email, u.name FROM users u
       WHERE u.is_active AND (${exceptParam}::uuid IS NULL OR u.id <> ${exceptParam}::uuid) AND (${to.where})`,
      [...to.params, exceptUserId],
    )
    if (users.length === 0) return
    await q.exec(
      `INSERT INTO notifications (user_id, title, body, link) SELECT unnest($1::uuid[]), $2, $3, $4`,
      [users.map((u) => u.id), title, body, link],
    )
    if (this.mailEnabled)
      for (const u of users) this.pending.push({ to: u.email, subject: title, html: this.render(u.name, title, body, link) })
  }

  /** يُستدعى بعد نجاح الحفظ: يرسل البريد بعد الرد، وفشله لا يُفشل العملية. */
  dispatch() {
    const messages = this.pending.splice(0)
    if (messages.length > 0) runAfterResponse(this.c, Promise.allSettled(messages.map(sendEmail)))
  }

  private render(name: string, title: string, body: string, link: string) {
    const base = config.publicUrl || requestOrigin(this.c)
    const url = base + link
    return `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.8;color:#1f2937">
  <p>مرحباً ${escapeHtml(name)}،</p>
  <p><strong>${escapeHtml(title)}</strong></p>
  <p>${escapeHtml(body)}</p>
  <p><a href="${escapeHtml(url)}">فتح في نظام توثيق الإجراءات</a></p>
</div>`
  }
}

async function sendEmail(m: EmailMessage): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.mailFrom, to: [m.to], subject: m.subject, html: m.html }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) console.warn(`email send failed: ${res.status}`)
}
