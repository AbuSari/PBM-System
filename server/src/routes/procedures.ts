import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { currentUser, readJson, type AppEnv } from '../context'
import { db, Params, tx, type Db } from '../db'
import { badRequest, conflict, forbidden, notFound } from '../errors'
import { requireAuth } from '../guards'
import {
  AppUser,
  canArchive,
  canCreateIn,
  canEdit,
  canViewDrafts,
  canViewProcedure,
  ProcedureStatus,
  Roles,
  WORKING_STATUSES,
} from '../auth/permissions'
import { audit } from '../services/audit'
import * as v from '../validate'

export interface ProcedureRow {
  id: string
  code: string
  title: string
  status: string
  departmentId: string
  departmentName: string
  categoryId: string | null
  categoryName: string | null
  ownerId: string
  ownerName: string
  currentVersionId: string | null
  reviewCycleMonths: number
  nextReviewAt: string | null
  createdAt: Date
  updatedAt: Date
  archivedAt: Date | null
}

export const PROCEDURE_SELECT = `
  SELECT p.id, p.code, p.title, p.status, p.department_id, d.name AS department_name,
         p.category_id, c.name AS category_name, p.owner_id, o.name AS owner_name,
         p.current_version_id, p.review_cycle_months, p.next_review_at::text AS next_review_at,
         p.created_at, p.updated_at, p.archived_at
  FROM procedures p
  JOIN departments d ON d.id = p.department_id
  LEFT JOIN categories c ON c.id = p.category_id
  JOIN users o ON o.id = p.owner_id`

/** يحمّل إجراءً يحق للمستخدم رؤيته، وإلا 404. forUpdate يقفل الصف داخل المعاملة. */
export async function loadVisible(q: Db, id: string, me: AppUser, forUpdate = false): Promise<ProcedureRow> {
  const p = await q.one<ProcedureRow>(`${PROCEDURE_SELECT} WHERE p.id = $1${forUpdate ? ' FOR UPDATE OF p' : ''}`, [id])
  if (!p || !canViewProcedure(me, p)) throw notFound('الإجراء غير موجود')
  return p
}

/** شرط SQL للإجراءات التي يحق للمستخدم رؤيتها (المنشور للجميع، والمسودات حسب الدور والإدارة). */
export function visibleCondition(me: AppUser, p: Params, alias = 'p'): string {
  if (me.seesAll) return 'TRUE'
  const deptScoped = me.departmentId !== null && (me.has(Roles.Author) || me.has(Roles.Reviewer))
  const parts = [`${alias}.status = 'published'`, `${alias}.owner_id = ${p.add(me.id)}`]
  if (deptScoped) parts.push(`${alias}.department_id = ${p.add(me.departmentId)}`)
  return `(${parts.join(' OR ')})`
}

const ref = (id: unknown, name: unknown) => ({ id, name })
const WORKING_SQL = `('draft', 'in_review', 'pending_approval')`

export const procedureRoutes = new Hono<AppEnv>({ strict: false })
procedureRoutes.use('*', requireAuth)

const escapeLike = (s: string) => s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')

procedureRoutes.get('/', async (c) => {
  const me = currentUser(c)
  const page = Math.max(1, v.intQuery(c.req.query('page'), 1))
  const pageSize = v.clamp(v.intQuery(c.req.query('pageSize'), 20), 1, 100)
  const departmentId = v.queryUuid(c.req.query('departmentId'))
  const categoryId = v.queryUuid(c.req.query('categoryId'))
  const status = c.req.query('status')
  const mine = c.req.query('mine')?.toLowerCase() === 'true'

  const p = new Params()
  const where = [visibleCondition(me, p)]
  if (status === 'archived' || status === 'published' || status === 'draft') where.push(`p.status = ${p.add(status)}`)
  else where.push(`p.status <> 'archived'`)
  if (departmentId) where.push(`p.department_id = ${p.add(departmentId)}`)
  if (categoryId) where.push(`p.category_id = ${p.add(categoryId)}`)
  if (mine) where.push(`p.owner_id = ${p.add(me.id)}`)

  const term = (c.req.query('q') ?? '').trim().slice(0, 200)
  if (term.length > 0) {
    const like = p.add(`%${escapeLike(term)}%`)
    const ts = p.add(term)
    where.push(`(
      p.title ILIKE ${like} ESCAPE '\\' OR p.code ILIKE ${like} ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM procedure_versions sv WHERE sv.id = p.current_version_id AND (
          sv.search_vector @@ plainto_tsquery('simple', ${ts})
          OR EXISTS (SELECT 1 FROM procedure_steps ss WHERE ss.version_id = sv.id
                     AND (ss.title ILIKE ${like} ESCAPE '\\' OR ss.description ILIKE ${like} ESCAPE '\\'))
        )))`)
  }
  const cond = where.join(' AND ')

  const total = (await db.one<{ total: number }>(`SELECT count(*)::int AS total FROM procedures p WHERE ${cond}`, p.values))!
    .total
  const rows = await db.many<Record<string, unknown> & { ownerId: string; departmentId: string; status: string }>(
    `SELECT p.id, p.code, p.title, p.status, p.department_id, d.name AS department_name,
            p.category_id, c.name AS category_name, p.owner_id, o.name AS owner_name,
            cv.version_no AS current_version_no,
            (SELECT w.status FROM procedure_versions w WHERE w.procedure_id = p.id AND w.status IN ${WORKING_SQL} LIMIT 1)
              AS working_status,
            p.next_review_at::text AS next_review_at, p.updated_at
     FROM procedures p
     JOIN departments d ON d.id = p.department_id
     LEFT JOIN categories c ON c.id = p.category_id
     JOIN users o ON o.id = p.owner_id
     LEFT JOIN procedure_versions cv ON cv.id = p.current_version_id
     WHERE ${cond}
     ORDER BY p.code
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    p.values,
  )

  const items = rows.map(({ ownerId, workingStatus, ...r }) => ({
    ...r,
    // حالة المسودة الجارية لا تظهر إلا لمن يرى المسودات.
    workingStatus: canViewDrafts(me, { ownerId, departmentId: r.departmentId, status: r.status }) ? workingStatus : null,
  }))
  return c.json({ items, total, page, pageSize })
})

async function nextCode(q: Db, prefix: string): Promise<string> {
  const stem = `${prefix}-PR-`
  const rows = await q.many<{ code: string }>(`SELECT code FROM procedures WHERE code LIKE $1`, [`${stem}%`])
  const max = rows.reduce((m, r) => {
    const n = Number.parseInt(r.code.slice(stem.length), 10)
    return Number.isInteger(n) && String(n).length <= 9 ? Math.max(m, n) : m
  }, 0)
  return `${stem}${String(max + 1).padStart(3, '0')}`
}

const isCodeConflict = (err: unknown) =>
  (err as { code?: string; constraint?: string })?.code === '23505' &&
  (err as { constraint?: string }).constraint === 'procedures_code_key'

procedureRoutes.post('/', async (c) => {
  const me = currentUser(c)
  const body = await readJson(c)
  const title = v.required(body.title, 'عنوان الإجراء', 200)
  const departmentId = v.uuidOrNull(body.departmentId)
  const dept = departmentId
    ? await db.one<{ id: string; codePrefix: string }>(`SELECT id, code_prefix FROM departments WHERE id = $1`, [departmentId])
    : undefined
  if (!dept) throw badRequest('اختر الإدارة', 'validation')
  if (!canCreateIn(me, dept.id)) throw forbidden('لا تملك صلاحية إنشاء إجراء في هذه الإدارة')
  const categoryId = v.uuidOrNull(body.categoryId)
  if (categoryId && !(await db.one(`SELECT 1 FROM categories WHERE id = $1`, [categoryId])))
    throw badRequest('التصنيف غير موجود', 'validation')
  const ownerId = v.uuidOrNull(body.ownerId) ?? me.id
  if (!(await db.one(`SELECT 1 FROM users WHERE id = $1 AND is_active`, [ownerId])))
    throw badRequest('مالك الإجراء غير موجود أو غير نشط', 'validation')
  const cycle = v.range(v.int(body.reviewCycleMonths) ?? 12, 'دورة المراجعة بالأشهر', 1, 60)

  // إعادة المحاولة إن سبق مستخدم آخر لنفس الرمز.
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await tx(async (t) => {
        const id = randomUUID()
        const versionId = randomUUID()
        const code = await nextCode(t, dept.codePrefix)
        await t.exec(
          `INSERT INTO procedures (id, code, title, department_id, category_id, owner_id, review_cycle_months)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, code, title, dept.id, categoryId, ownerId, cycle],
        )
        await t.exec(
          `INSERT INTO procedure_versions (id, procedure_id, version_no, title, created_by_id) VALUES ($1, $2, 1, $3, $4)`,
          [versionId, id, title, me.id],
        )
        await audit(t, c, 'procedure.created', 'procedure', id, { code, title })
        return { id, code, versionId }
      })
      return c.json(result)
    } catch (err) {
      if (attempt < 5 && isCodeConflict(err)) continue
      throw err
    }
  }
})

procedureRoutes.get('/:id', async (c) => {
  const me = currentUser(c)
  const p = await loadVisible(db, v.routeId(c.req.param('id')), me)
  const seeDrafts = canViewDrafts(me, p)
  const versions = await db.many<{ id: string; status: string }>(
    `SELECT v.id, v.version_no, v.status, v.title, v.change_summary, v.effective_date::text AS effective_date,
            v.published_at, u.name AS created_by_name, v.created_at
     FROM procedure_versions v JOIN users u ON u.id = v.created_by_id
     WHERE v.procedure_id = $1 AND ($2 OR v.status IN ('published', 'superseded'))
     ORDER BY v.version_no DESC`,
    [p.id, seeDrafts],
  )
  const working = versions.find((x) => WORKING_STATUSES.includes(x.status))
  const editable = canEdit(me, p)

  return c.json({
    id: p.id,
    code: p.code,
    title: p.title,
    status: p.status,
    department: ref(p.departmentId, p.departmentName),
    category: p.categoryId ? ref(p.categoryId, p.categoryName) : null,
    owner: ref(p.ownerId, p.ownerName),
    reviewCycleMonths: p.reviewCycleMonths,
    nextReviewAt: p.nextReviewAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    archivedAt: p.archivedAt,
    currentVersionId: p.currentVersionId,
    workingVersionId: working?.id ?? null,
    versions,
    permissions: {
      canEdit: editable,
      canNewDraft: editable && p.status === ProcedureStatus.Published && !working,
      canArchive: canArchive(me) && p.status !== ProcedureStatus.Archived,
      canRestore: canArchive(me) && p.status === ProcedureStatus.Archived,
      canConfirmReview: (editable || me.isQuality) && p.status === ProcedureStatus.Published,
    },
  })
})

procedureRoutes.put('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  await tx(async (t) => {
    const p = await loadVisible(t, id, me, true)
    if (!canEdit(me, p)) throw forbidden()
    const categoryId = v.uuidOrNull(body.categoryId)
    if (categoryId && !(await t.one(`SELECT 1 FROM categories WHERE id = $1`, [categoryId])))
      throw badRequest('التصنيف غير موجود', 'validation')
    const ownerId = v.uuidOrNull(body.ownerId)
    if (!ownerId || !(await t.one(`SELECT 1 FROM users WHERE id = $1 AND is_active`, [ownerId])))
      throw badRequest('مالك الإجراء غير موجود أو غير نشط', 'validation')
    const cycle = v.range(v.int(body.reviewCycleMonths) ?? 0, 'دورة المراجعة بالأشهر', 1, 60)

    await audit(t, c, 'procedure.updated', 'procedure', p.id, {
      before: { categoryId: p.categoryId, ownerId: p.ownerId, reviewCycleMonths: p.reviewCycleMonths },
      after: { categoryId, ownerId, reviewCycleMonths: cycle },
    })
    // تغيير الدورة يعيد حساب موعد المراجعة من تاريخ نفاذ الإصدار الحالي.
    await t.exec(
      `UPDATE procedures p SET category_id = $2, owner_id = $3, review_cycle_months = $4, updated_at = now(),
              next_review_at = CASE
                WHEN $4 <> p.review_cycle_months AND cv.effective_date IS NOT NULL
                  THEN (cv.effective_date + make_interval(months => $4))::date
                ELSE p.next_review_at END
       FROM (SELECT (SELECT effective_date FROM procedure_versions WHERE id = $5) AS effective_date) cv
       WHERE p.id = $1`,
      [p.id, categoryId, ownerId, cycle, p.currentVersionId],
    )
  })
  return c.body(null, 204)
})

/** بدء مسودة تعديل من الإصدار المنشور (تُنسخ المحتويات والخطوات والمرفقات). */
procedureRoutes.post('/:id/drafts', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const versionId = await tx(async (t) => {
    const p = await loadVisible(t, id, me, true)
    if (!canEdit(me, p)) throw forbidden()
    if (p.status !== ProcedureStatus.Published || !p.currentVersionId)
      throw conflict('لا يوجد إصدار منشور لبدء تعديل منه', 'not_published')
    if (await t.one(`SELECT 1 FROM procedure_versions WHERE procedure_id = $1 AND status IN ${WORKING_SQL}`, [id]))
      throw conflict('يوجد إصدار قيد العمل لهذا الإجراء بالفعل', 'working_exists')

    const newId = randomUUID()
    const created = await t.one<{ versionNo: number }>(
      `INSERT INTO procedure_versions (id, procedure_id, version_no, title, purpose, scope, definitions, responsibilities,
                                       "references", created_by_id)
       SELECT $1, s.procedure_id, (SELECT max(version_no) + 1 FROM procedure_versions WHERE procedure_id = s.procedure_id),
              s.title, s.purpose, s.scope, s.definitions, s.responsibilities, s."references", $3
       FROM procedure_versions s WHERE s.id = $2
       RETURNING version_no`,
      [newId, p.currentVersionId, me.id],
    )
    await t.exec(
      `INSERT INTO procedure_steps (version_id, seq, title, description, responsible, duration, inputs, outputs)
       SELECT $1, seq, title, description, responsible, duration, inputs, outputs
       FROM procedure_steps WHERE version_id = $2 ORDER BY seq`,
      [newId, p.currentVersionId],
    )
    await t.exec(
      `INSERT INTO attachments (version_id, kind, file_name, content_type, size, content_id, uploaded_by_id, created_at)
       SELECT $1, kind, file_name, content_type, size, content_id, uploaded_by_id, created_at
       FROM attachments WHERE version_id = $2`,
      [newId, p.currentVersionId],
    )
    await t.exec(`UPDATE procedures SET updated_at = now() WHERE id = $1`, [id])
    await audit(t, c, 'version.created', 'procedure', id, { versionId: newId, versionNo: created!.versionNo })
    return newId
  })
  return c.json({ versionId })
})

procedureRoutes.post('/:id/archive', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  await tx(async (t) => {
    const p = await loadVisible(t, id, me, true)
    if (!canArchive(me)) throw forbidden()
    if (p.status === ProcedureStatus.Archived) throw conflict('الإجراء مؤرشف بالفعل', 'invalid_state')
    await t.exec(`UPDATE procedures SET status = 'archived', archived_at = now(), updated_at = now() WHERE id = $1`, [id])
    await audit(t, c, 'procedure.archived', 'procedure', id, { code: p.code })
  })
  return c.body(null, 204)
})

procedureRoutes.post('/:id/restore', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  await tx(async (t) => {
    const p = await loadVisible(t, id, me, true)
    if (!canArchive(me)) throw forbidden()
    if (p.status !== ProcedureStatus.Archived) throw conflict('الإجراء غير مؤرشف', 'invalid_state')
    const status = p.currentVersionId ? ProcedureStatus.Published : ProcedureStatus.Draft
    await t.exec(`UPDATE procedures SET status = $2, archived_at = NULL, updated_at = now() WHERE id = $1`, [id, status])
    await audit(t, c, 'procedure.restored', 'procedure', id, { code: p.code })
  })
  return c.body(null, 204)
})

/** تأكيد المراجعة الدورية دون تغيير: يُرحَّل موعد المراجعة القادم. */
procedureRoutes.post('/:id/confirm-review', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const nextReviewAt = await tx(async (t) => {
    const p = await loadVisible(t, id, me, true)
    if (!(canEdit(me, p) || me.isQuality)) throw forbidden()
    if (p.status !== ProcedureStatus.Published) throw conflict('الإجراء غير منشور', 'invalid_state')
    const row = await t.one<{ nextReviewAt: string }>(
      `UPDATE procedures
       SET next_review_at = ((now() AT TIME ZONE 'UTC')::date + make_interval(months => review_cycle_months))::date,
           updated_at = now()
       WHERE id = $1 RETURNING next_review_at::text AS next_review_at`,
      [id],
    )
    await audit(t, c, 'procedure.review_confirmed', 'procedure', id, { nextReviewAt: row!.nextReviewAt })
    return row!.nextReviewAt
  })
  return c.json({ nextReviewAt })
})
