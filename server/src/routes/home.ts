import { Hono } from 'hono'
import { currentUser, type AppEnv } from '../context'
import { db, Params } from '../db'
import { requireAuth } from '../guards'
import { Roles } from '../auth/permissions'
import { templateOf } from '../forms/templates'
import { getSettings } from '../services/settings'
import * as v from '../validate'
import { visibleCondition } from './procedures'

/** لوحة المعلومات والتنبيهات وفحص الصحة. */
export const homeRoutes = new Hono<AppEnv>({ strict: false })

homeRoutes.get('/health', async (c) => {
  try {
    await db.one(`SELECT 1`)
    return c.json({ status: 'ok' })
  } catch {
    return c.json({ status: 'db_unavailable' }, 503)
  }
})

interface TaskItem {
  versionId: string
  procedureId: string
  code: string
  title: string
  versionNo: number
  status: string
  departmentName: string
  submittedAt: Date | null
  action: 'review' | 'approve'
}

const TASK_SELECT = `
  SELECT v.id AS version_id, v.procedure_id, p.code, v.title, v.version_no, v.status, d.name AS department_name,
         v.submitted_at
  FROM procedure_versions v
  JOIN procedures p ON p.id = v.procedure_id
  JOIN departments d ON d.id = p.department_id
  WHERE p.status <> 'archived'`

homeRoutes.get('/dashboard', requireAuth, async (c) => {
  const me = currentUser(c)
  const settings = await getSettings(db)

  // مهامي: ما ينتظر مراجعتي أو اعتمادي (لا يشمل ما أعددته بنفسي).
  async function tasksFor(status: string, scope: string | null, scopeParams: unknown[], action: TaskItem['action']) {
    if (scope === null) return [] as TaskItem[]
    const p = new Params()
    p.add(status)
    scopeParams.forEach((x) => p.add(x))
    const notMine = me.isAdmin ? '' : ` AND v.created_by_id <> ${p.add(me.id)}`
    const rows = await db.many<Omit<TaskItem, 'action'>>(
      `${TASK_SELECT} AND v.status = $1 AND ${scope}${notMine} ORDER BY v.submitted_at LIMIT 50`,
      p.values,
    )
    return rows.map((r) => ({ ...r, action }))
  }

  const reviewScope =
    me.isAdmin || me.isQuality ? 'TRUE' : me.has(Roles.Reviewer) && me.departmentId ? 'p.department_id = $2' : null
  const approveScope =
    me.isAdmin || me.isQuality || me.has(Roles.Approver)
      ? 'TRUE'
      : // في وضع المستوى الواحد يعتمد مدير الإدارة إجراءات إدارته.
        settings.approvalLevels === 1 && me.has(Roles.Reviewer) && me.departmentId
        ? 'p.department_id = $2'
        : null
  const deptParam = (scope: string | null) => (scope === 'p.department_id = $2' ? [me.departmentId] : [])

  const [review, approve] = await Promise.all([
    tasksFor('in_review', reviewScope, deptParam(reviewScope), 'review'),
    tasksFor('pending_approval', approveScope, deptParam(approveScope), 'approve'),
  ])
  const time = (d: Date | null) => (d ? d.getTime() : -Infinity)
  const tasks = [...review, ...approve].sort((a, b) => time(a.submittedAt) - time(b.submittedAt))

  // مسوداتي: الإصدارات قيد العمل التي أعددتها أو لإجراءات أملكها.
  const myWork = db.many(
    `SELECT v.id AS version_id, v.procedure_id, p.code, v.title, v.version_no, v.status, v.updated_at
     FROM procedure_versions v JOIN procedures p ON p.id = v.procedure_id
     WHERE p.status <> 'archived' AND v.status IN ('draft', 'in_review', 'pending_approval')
       AND (v.created_by_id = $1 OR p.owner_id = $1)
     ORDER BY v.updated_at DESC LIMIT 20`,
    [me.id],
  )

  // المراجعة الدورية المستحقة خلال 30 يوماً: لمن يملك الإجراء أو يديره.
  const dp = new Params()
  const visible = visibleCondition(me, dp)
  let dueCond = `${visible} AND p.status = 'published' AND p.next_review_at IS NOT NULL
    AND p.next_review_at <= (now() AT TIME ZONE 'UTC')::date + 30`
  if (!(me.isAdmin || me.isQuality)) {
    const mine = [`p.owner_id = ${dp.add(me.id)}`]
    if (me.has(Roles.Author) && me.departmentId) mine.push(`p.department_id = ${dp.add(me.departmentId)}`)
    dueCond += ` AND (${mine.join(' OR ')})`
  }
  const dueForReview = db.many(
    `SELECT p.id AS procedure_id, p.code, p.title, p.next_review_at::text AS next_review_at, o.name AS owner_name,
            p.next_review_at < (now() AT TIME ZONE 'UTC')::date AS overdue
     FROM procedures p JOIN users o ON o.id = p.owner_id
     WHERE ${dueCond}
     ORDER BY p.next_review_at LIMIT 20`,
    dp.values,
  )
  const dueCount = db.one<{ n: number }>(`SELECT count(*)::int AS n FROM procedures p WHERE ${dueCond}`, dp.values)

  const recentlyPublished = db.many(
    `SELECT v.id AS version_id, v.procedure_id, p.code, v.title, v.version_no, v.published_at, d.name AS department_name
     FROM procedure_versions v
     JOIN procedures p ON p.id = v.procedure_id
     JOIN departments d ON d.id = p.department_id
     WHERE v.status = 'published' AND p.status = 'published'
     ORDER BY v.published_at DESC LIMIT 8`,
  )

  const sp = new Params()
  const sv = visibleCondition(me, sp)
  const counts = db.one<{ published: number; inProgress: number }>(
    `SELECT count(*) FILTER (WHERE p.status = 'published')::int AS published,
            count(*) FILTER (WHERE p.status <> 'archived' AND EXISTS (
              SELECT 1 FROM procedure_versions w WHERE w.procedure_id = p.id
                AND w.status IN ('draft', 'in_review', 'pending_approval')))::int AS in_progress
     FROM procedures p WHERE ${sv}`,
    sp.values,
  )

  // النماذج الإلكترونية: ما ينتظر توقيعي، ونماذجي الجارية.
  type FormRow = { id: string; templateKey: string; templateVersion: number; stageKey?: string | null } & Record<string, unknown>
  const formTasks = db.many<FormRow>(
    `SELECT r.id, r.ref_no, r.template_key, r.template_version, cs.stage_key, pr.name AS product_name,
            d.name AS department_name, u.name AS created_by_name, r.updated_at
     FROM form_records r
     JOIN form_signoffs cs ON cs.record_id = r.id AND cs.seq = r.current_seq
     JOIN products pr ON pr.id = r.product_id
     JOIN departments d ON d.id = r.department_id
     JOIN users u ON u.id = r.created_by_id
     WHERE r.status = 'in_progress' AND cs.assignee_id = $1
     ORDER BY r.updated_at LIMIT 50`,
    [me.id],
  )
  const myForms = db.many<FormRow>(
    `SELECT r.id, r.ref_no, r.template_key, r.template_version, r.status, pr.name AS product_name, r.updated_at
     FROM form_records r JOIN products pr ON pr.id = r.product_id
     WHERE r.created_by_id = $1 AND r.status IN ('draft', 'returned', 'in_progress')
     ORDER BY r.updated_at DESC LIMIT 20`,
    [me.id],
  )
  const describe = ({ templateKey, templateVersion, stageKey, ...r }: FormRow) => {
    const t = templateOf(templateKey, templateVersion)
    return {
      ...r,
      templateKey,
      templateTitle: t?.title ?? templateKey,
      ...(stageKey !== undefined ? { stage: t?.stages.find((s) => s.key === stageKey)?.label ?? stageKey } : {}),
    }
  }

  const [work, due, dueN, recent, stat, fTasks, fMine] = await Promise.all([
    myWork,
    dueForReview,
    dueCount,
    recentlyPublished,
    counts,
    formTasks,
    myForms,
  ])
  return c.json({
    stats: {
      published: stat?.published ?? 0,
      inProgress: stat?.inProgress ?? 0,
      dueForReview: dueN?.n ?? 0,
      myTasks: tasks.length + fTasks.length,
    },
    tasks,
    formTasks: fTasks.map(describe),
    myForms: fMine.map(describe),
    myWork: work,
    dueForReview: due,
    recentlyPublished: recent,
  })
})

homeRoutes.get('/notifications', requireAuth, async (c) => {
  const me = currentUser(c)
  const [items, unread] = await Promise.all([
    db.many(
      `SELECT id, title, body, link, read_at, created_at FROM notifications
       WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [me.id],
    ),
    db.one<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [me.id]),
  ])
  return c.json({ items, unreadCount: unread?.n ?? 0 })
})

homeRoutes.post('/notifications/read-all', requireAuth, async (c) => {
  const me = currentUser(c)
  await db.exec(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [me.id])
  return c.body(null, 204)
})

homeRoutes.post('/notifications/:id/read', requireAuth, async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  await db.exec(`UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL`, [id, me.id])
  return c.body(null, 204)
})
