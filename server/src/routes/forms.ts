import { createHash, randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { config } from '../config'
import { currentUser, readJson, type AppEnv, type Ctx } from '../context'
import { db, Params, toRowVersion, tx, type Db } from '../db'
import { badRequest, concurrency, conflict, forbidden, notFound } from '../errors'
import { requireAuth } from '../guards'
import type { AppUser } from '../auth/permissions'
import { emptyData, missingFields, sanitizeData, type FormValues } from '../forms/data'
import { latestTemplate, latestTemplates, templateOf, type FormTemplate } from '../forms/templates'
import { audit } from '../services/audit'
import { contentDisposition, readUpload } from '../services/files'
import { Notifier, recipients } from '../services/notifications'
import * as v from '../validate'

/**
 * النماذج الإلكترونية: سجل لكل نموذج برقم مرجعي آلي، يعدّه صاحبه ثم يرسله لمراحل التوقيع المعرّفة في قالبه
 * بالترتيب. كل قرار يُسجَّل بهوية صاحبه وتاريخه وتعليقه ومرجع موافقة إلكترونية، مع سجل عمليات لكل نموذج.
 */

export const FormStatus = {
  Draft: 'draft',
  InProgress: 'in_progress',
  Returned: 'returned',
  Approved: 'approved',
  Cancelled: 'cancelled',
} as const
const STATUSES: string[] = Object.values(FormStatus)
const EDITABLE: string[] = [FormStatus.Draft, FormStatus.Returned]
const CANCELLABLE: string[] = [FormStatus.Draft, FormStatus.Returned, FormStatus.InProgress]
const MAX_ATTACHMENTS = 20

interface RecordRow {
  id: string
  templateKey: string
  templateVersion: number
  refNo: string
  status: string
  currentSeq: number | null
  productId: string
  departmentId: string
  procedureId: string | null
  createdById: string
  data: FormValues
  submittedAt: Date | null
  rowVersion: string
}

/**
 * من يرى النموذج: مدير النظام والجودة والمعتمِد، ومعدّه، والمكلّفون بتوقيعه ومن تعامل معه سابقاً،
 * ومنسوبو الإدارة المعنية أو إدارة المعدّ.
 */
function visibleCondition(me: AppUser, p: Params, alias = 'r'): string {
  if (me.seesAll) return 'TRUE'
  const meId = p.add(me.id)
  const parts = [
    `${alias}.created_by_id = ${meId}`,
    `EXISTS (SELECT 1 FROM form_signoffs vs WHERE vs.record_id = ${alias}.id AND vs.assignee_id = ${meId})`,
    `EXISTS (SELECT 1 FROM form_events ve WHERE ve.record_id = ${alias}.id AND ve.user_id = ${meId})`,
  ]
  if (me.departmentId) {
    const dept = p.add(me.departmentId)
    parts.push(`${alias}.department_id = ${dept}`, `${alias}.creator_department_id = ${dept}`)
  }
  return `(${parts.join(' OR ')})`
}

/** يحمّل نموذجاً يحق للمستخدم رؤيته، وإلا 404. forUpdate يقفل الصف داخل المعاملة. */
async function loadRecord(q: Db, id: string, me: AppUser, forUpdate = false): Promise<RecordRow> {
  const p = new Params()
  const idParam = p.add(id)
  const row = await q.one<RecordRow>(
    `SELECT r.id, r.template_key, r.template_version, r.ref_no, r.status, r.current_seq, r.product_id, r.department_id,
            r.procedure_id, r.created_by_id, r.data, r.submitted_at, r.xmin::text AS row_version
     FROM form_records r WHERE r.id = ${idParam} AND ${visibleCondition(me, p)}${forUpdate ? ' FOR UPDATE' : ''}`,
    p.values,
  )
  if (!row) throw notFound('النموذج غير موجود')
  return row
}

function templateFor(row: { templateKey: string; templateVersion: number }): FormTemplate {
  const t = templateOf(row.templateKey, row.templateVersion)
  if (!t) throw new Error(`unknown form template ${row.templateKey}@${row.templateVersion}`)
  return t
}

const isCreator = (me: AppUser, row: RecordRow) => row.createdById === me.id

function ensureCreator(me: AppUser, row: RecordRow) {
  if (!isCreator(me, row)) throw forbidden('هذا الإجراء لمعدّ النموذج فقط')
}

function ensureStatus(row: RecordRow, ...statuses: string[]) {
  if (!statuses.includes(row.status))
    throw conflict('لا يمكن تنفيذ هذا الإجراء في حالة النموذج الحالية؛ حدّث الصفحة', 'invalid_state')
}

/** يطابق رمز التزامن الذي رآه المستخدم؛ إن تغيّر النموذج منذ ذلك الحين ← 409. */
function expectRowVersion(row: RecordRow, rowVersion: unknown, required: boolean) {
  if (rowVersion === undefined || rowVersion === null) {
    if (required) throw badRequest('رمز الإصدار مطلوب', 'validation')
    return
  }
  if (typeof rowVersion !== 'number' || String(rowVersion) !== row.rowVersion) throw concurrency()
}

// مرجع الموافقة الإلكترونية: EA- ثم 10 محارف Crockford Base32 عشوائية (50 بت).
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
function newApprovalRef(): string {
  let s = ''
  for (const b of randomBytes(10)) s += CROCKFORD[b & 31]
  return `EA-${s}`
}

/** الرقم المرجعي التالي لنوع النموذج في السنة الحالية (عدّاد ذري)، مثل REQ-2026-0001. */
async function nextRefNo(q: Db, prefix: string): Promise<string> {
  const row = await q.one<{ year: number; lastNo: number }>(
    `INSERT INTO form_counters (prefix, year, last_no)
     VALUES ($1, EXTRACT(YEAR FROM (now() AT TIME ZONE 'UTC'))::int, 1)
     ON CONFLICT (prefix, year) DO UPDATE SET last_no = form_counters.last_no + 1
     RETURNING year, last_no`,
    [prefix],
  )
  return `${prefix}-${row!.year}-${String(row!.lastNo).padStart(4, '0')}`
}

interface EventExtra {
  stageKey?: string | null
  comment?: string | null
  approvalRef?: string | null
}

async function addEvent(q: Db, recordId: string, me: AppUser, action: string, extra: EventExtra = {}) {
  await q.exec(
    `INSERT INTO form_events (record_id, action, stage_key, comment, approval_ref, user_id, user_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [recordId, action, extra.stageKey ?? null, extra.comment ?? null, extra.approvalRef ?? null, me.id, me.name],
  )
}

/** يحدّث وقت التعديل (ويغيّر رمز التزامن) ويعيد الرمز الجديد. */
async function touch(q: Db, id: string): Promise<number> {
  const row = await q.one<{ rowVersion: string }>(
    `UPDATE form_records SET updated_at = now() WHERE id = $1 RETURNING xmin::text AS row_version`,
    [id],
  )
  return toRowVersion(row!.rowVersion)
}

const jobTitle = async (q: Db, userId: string) =>
  (await q.one<{ jobTitle: string | null }>(`SELECT job_title FROM users WHERE id = $1`, [userId]))?.jobTitle ?? null

const link = (id: string) => `/forms/${id}`

async function transition<T>(c: Ctx, work: (t: Db, n: Notifier) => Promise<T>): Promise<T> {
  const notifier = new Notifier(c)
  const result = await tx((t) => work(t, notifier))
  notifier.dispatch()
  return result
}

async function validateProduct(q: Db, productId: string | null, currentId?: string) {
  if (!productId) throw badRequest('اختر المنتج من سجل المنتجات', 'validation')
  const p = await q.one<{ isActive: boolean }>(`SELECT is_active FROM products WHERE id = $1`, [productId])
  // منتج عُطّل بعد إنشاء النموذج يبقى مقبولاً للنموذج نفسه.
  if (!p || (!p.isActive && productId !== currentId)) throw badRequest('المنتج غير موجود أو غير نشط', 'validation')
}

async function validateDepartment(q: Db, departmentId: string | null) {
  if (!departmentId || !(await q.one(`SELECT 1 FROM departments WHERE id = $1`, [departmentId])))
    throw badRequest('اختر الإدارة المعنية', 'validation')
}

async function validateProcedure(q: Db, procedureId: string | null) {
  if (procedureId && !(await q.one(`SELECT 1 FROM procedures WHERE id = $1 AND status = 'published'`, [procedureId])))
    throw badRequest('الإجراء المرتبط غير موجود أو غير منشور', 'validation')
}

export const formRoutes = new Hono<AppEnv>({ strict: false })
formRoutes.use('*', requireAuth)

// ---------------- القوالب والمكلّفون ----------------

formRoutes.get('/templates', (c) => c.json(latestTemplates()))

/** المستخدمون النشطون لاختيار المكلّفين بالتوقيع (بلا بريد إلكتروني). */
formRoutes.get('/assignees', async (c) =>
  c.json(
    await db.many(
      `SELECT u.id, u.name, u.job_title, d.name AS department_name
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
       WHERE u.is_active ORDER BY u.name`,
    ),
  ),
)

// ---------------- القائمة والإنشاء ----------------

const escapeLike = (s: string) => s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')

formRoutes.get('/', async (c) => {
  const me = currentUser(c)
  const page = Math.max(1, v.intQuery(c.req.query('page'), 1))
  const pageSize = v.clamp(v.intQuery(c.req.query('pageSize'), 20), 1, 100)
  const templateKey = c.req.query('template')
  const status = c.req.query('status')
  const productId = v.queryUuid(c.req.query('productId'))
  const departmentId = v.queryUuid(c.req.query('departmentId'))
  const scope = c.req.query('scope')

  const p = new Params()
  const where = [visibleCondition(me, p)]
  if (templateKey) where.push(`r.template_key = ${p.add(templateKey)}`)
  if (status && STATUSES.includes(status)) where.push(`r.status = ${p.add(status)}`)
  if (productId) where.push(`r.product_id = ${p.add(productId)}`)
  if (departmentId) where.push(`r.department_id = ${p.add(departmentId)}`)
  if (scope === 'mine') where.push(`r.created_by_id = ${p.add(me.id)}`)
  if (scope === 'tasks') where.push(`r.status = 'in_progress' AND cs.assignee_id = ${p.add(me.id)}`)

  const term = (c.req.query('q') ?? '').trim().slice(0, 100)
  if (term.length > 0) {
    const like = p.add(`%${escapeLike(term)}%`)
    const exact = p.add(term.toUpperCase())
    where.push(`(
      r.ref_no ILIKE ${like} ESCAPE '\\' OR pr.name ILIKE ${like} ESCAPE '\\' OR pr.code ILIKE ${like} ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM form_events se WHERE se.record_id = r.id AND se.approval_ref = ${exact}))`)
  }
  const from = `
    FROM form_records r
    JOIN products pr ON pr.id = r.product_id
    JOIN departments d ON d.id = r.department_id
    JOIN users u ON u.id = r.created_by_id
    LEFT JOIN form_signoffs cs ON cs.record_id = r.id AND cs.seq = r.current_seq
    LEFT JOIN users ca ON ca.id = cs.assignee_id
    WHERE ${where.join(' AND ')}`

  const total = (await db.one<{ total: number }>(`SELECT count(*)::int AS total ${from}`, p.values))!.total
  const rows = await db.many<Record<string, unknown> & { templateKey: string; templateVersion: number; currentStageKey: string | null }>(
    `SELECT r.id, r.ref_no, r.template_key, r.template_version, r.status, pr.name AS product_name, d.name AS department_name,
            u.name AS created_by_name, cs.stage_key AS current_stage_key, ca.name AS current_assignee_name,
            r.created_at, r.updated_at, r.submitted_at, r.completed_at
     ${from}
     ORDER BY r.updated_at DESC, r.id
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    p.values,
  )
  const items = rows.map(({ templateVersion, currentStageKey, ...r }) => {
    const t = templateOf(r.templateKey, templateVersion)
    return {
      ...r,
      templateTitle: t?.title ?? r.templateKey,
      currentStage: currentStageKey ? (t?.stages.find((s) => s.key === currentStageKey)?.label ?? currentStageKey) : null,
    }
  })
  return c.json({ items, total, page, pageSize })
})

formRoutes.post('/', async (c) => {
  const me = currentUser(c)
  const body = await readJson(c)
  const template = latestTemplate(v.str(body.templateKey) ?? '')
  if (!template) throw badRequest('نوع النموذج غير معروف', 'validation')
  const productId = v.uuidOrNull(body.productId)
  const departmentId = v.uuidOrNull(body.departmentId)
  const procedureId = v.uuidOrNull(body.procedureId)

  const result = await tx(async (t) => {
    await validateProduct(t, productId)
    await validateDepartment(t, departmentId)
    await validateProcedure(t, procedureId)
    const refNo = await nextRefNo(t, template.prefix)
    const row = await t.one<{ id: string }>(
      `INSERT INTO form_records (template_key, template_version, ref_no, product_id, department_id, procedure_id,
                                 created_by_id, creator_department_id, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT department_id FROM users WHERE id = $7), $8::jsonb)
       RETURNING id`,
      [template.key, template.version, refNo, productId, departmentId, procedureId, me.id, JSON.stringify(emptyData(template))],
    )
    await addEvent(t, row!.id, me, 'created')
    await audit(t, c, 'form.created', 'form', row!.id, { refNo, template: template.key })
    return { id: row!.id, refNo }
  })
  return c.json(result)
})

// ---------------- العرض ----------------

interface SignoffRow {
  seq: number
  stageKey: string
  assigneeId: string
  assigneeName: string
  assigneeTitle: string | null
  assigneeActive: boolean
  decision: string | null
  comment: string | null
  approvalRef: string | null
  signerName: string | null
  signerTitle: string | null
  decidedAt: Date | null
}

formRoutes.get('/:id', async (c) => {
  const me = currentUser(c)
  const row = await loadRecord(db, v.routeId(c.req.param('id')), me)
  const template = templateFor(row)

  const [info, signoffs, events, attachments] = await Promise.all([
    db.one<Record<string, unknown>>(
      `SELECT r.created_at, r.updated_at, r.submitted_at, r.completed_at,
              pr.id AS product_id, pr.code AS product_code, pr.name AS product_name, pr.is_active AS product_active,
              d.name AS department_name, u.name AS created_by_name,
              r.creator_department_id, cd.name AS creator_department_name,
              pc.id AS procedure_id, pc.code AS procedure_code, pc.title AS procedure_title
       FROM form_records r
       JOIN products pr ON pr.id = r.product_id
       JOIN departments d ON d.id = r.department_id
       JOIN users u ON u.id = r.created_by_id
       LEFT JOIN departments cd ON cd.id = r.creator_department_id
       LEFT JOIN procedures pc ON pc.id = r.procedure_id
       WHERE r.id = $1`,
      [row.id],
    ),
    db.many<SignoffRow>(
      `SELECT s.seq, s.stage_key, s.assignee_id, a.name AS assignee_name, a.job_title AS assignee_title,
              a.is_active AS assignee_active, s.decision, s.comment, s.approval_ref, s.signer_name, s.signer_title, s.decided_at
       FROM form_signoffs s JOIN users a ON a.id = s.assignee_id
       WHERE s.record_id = $1 ORDER BY s.seq`,
      [row.id],
    ),
    db.many(
      `SELECT id::text AS id, action, stage_key, comment, approval_ref, user_name, created_at
       FROM form_events WHERE record_id = $1 ORDER BY id`,
      [row.id],
    ),
    db.many(
      `SELECT id, file_name, content_type, size::int AS size, created_at
       FROM form_attachments WHERE record_id = $1 ORDER BY created_at, id`,
      [row.id],
    ),
  ])

  const creator = isCreator(me, row)
  const editable = EDITABLE.includes(row.status)
  const current = signoffs.find((s) => s.seq === row.currentSeq)
  const lastReturn =
    row.status === FormStatus.Returned
      ? [...(events as { action: string }[])].reverse().find((e) => e.action === 'returned') ?? null
      : null

  return c.json({
    id: row.id,
    refNo: row.refNo,
    status: row.status,
    currentSeq: row.currentSeq,
    template,
    product: { id: info!.productId, code: info!.productCode, name: info!.productName, isActive: info!.productActive },
    department: { id: row.departmentId, name: info!.departmentName },
    procedure: info!.procedureId ? { id: info!.procedureId, code: info!.procedureCode, title: info!.procedureTitle } : null,
    createdBy: { id: row.createdById, name: info!.createdByName },
    creatorDepartment: info!.creatorDepartmentId
      ? { id: info!.creatorDepartmentId, name: info!.creatorDepartmentName }
      : null,
    data: row.data,
    createdAt: info!.createdAt,
    updatedAt: info!.updatedAt,
    submittedAt: info!.submittedAt,
    completedAt: info!.completedAt,
    rowVersion: toRowVersion(row.rowVersion),
    signoffs: signoffs.map((s) => ({
      seq: s.seq,
      stageKey: s.stageKey,
      assignee: { id: s.assigneeId, name: s.assigneeName, jobTitle: s.assigneeTitle, isActive: s.assigneeActive },
      decision: s.decision,
      comment: s.comment,
      approvalRef: s.approvalRef,
      signerName: s.signerName,
      signerTitle: s.signerTitle,
      decidedAt: s.decidedAt,
    })),
    events,
    attachments,
    lastReturn,
    permissions: {
      canEdit: creator && editable,
      canSubmit: creator && editable,
      canWithdraw: creator && row.status === FormStatus.InProgress,
      canDecide: row.status === FormStatus.InProgress && current?.assigneeId === me.id,
      canCancel: (creator || me.isAdmin) && CANCELLABLE.includes(row.status),
      canDelete: (creator || me.isAdmin) && row.status === FormStatus.Draft && !row.submittedAt,
    },
  })
})

// ---------------- الحفظ ----------------

formRoutes.put('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const result = await tx(async (t) => {
    const row = await loadRecord(t, id, me, true)
    ensureCreator(me, row)
    ensureStatus(row, ...EDITABLE)
    expectRowVersion(row, body.rowVersion, true)

    const template = templateFor(row)
    const productId = v.uuidOrNull(body.productId)
    const departmentId = v.uuidOrNull(body.departmentId)
    const procedureId = v.uuidOrNull(body.procedureId)
    await validateProduct(t, productId, row.productId)
    await validateDepartment(t, departmentId)
    if (procedureId !== row.procedureId) await validateProcedure(t, procedureId)
    const data = sanitizeData(template, body.data)

    const unchanged =
      productId === row.productId &&
      departmentId === row.departmentId &&
      procedureId === row.procedureId &&
      JSON.stringify(data) === JSON.stringify(sanitizeData(template, row.data))
    if (unchanged) return { rowVersion: toRowVersion(row.rowVersion) }

    const updated = await t.one<{ rowVersion: string }>(
      `UPDATE form_records SET product_id = $2, department_id = $3, procedure_id = $4, data = $5::jsonb, updated_at = now()
       WHERE id = $1 RETURNING xmin::text AS row_version`,
      [id, productId, departmentId, procedureId, JSON.stringify(data)],
    )
    await addEvent(t, id, me, 'updated')
    return { rowVersion: toRowVersion(updated!.rowVersion) }
  })
  return c.json(result)
})

// ---------------- دورة التوقيع ----------------

formRoutes.post('/:id/submit', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const result = await transition(c, async (t, n) => {
    const row = await loadRecord(t, id, me, true)
    ensureCreator(me, row)
    ensureStatus(row, ...EDITABLE)
    expectRowVersion(row, body.rowVersion, true)
    const template = templateFor(row)

    const missing = missingFields(template, row.data)
    if (missing.length > 0) throw badRequest('أكمل قبل الإرسال: ' + missing.join('، '), 'incomplete')

    const raw = body.assignees
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw badRequest('حدد المكلّفين بالتوقيع', 'validation')
    const assignees: string[] = []
    for (const stage of template.stages) {
      const userId = v.uuidOrNull((raw as v.Body)[stage.key])
      if (!userId) throw badRequest(`حدد المكلّف بمرحلة «${stage.label}»`, 'validation')
      if (!(await t.one(`SELECT 1 FROM users WHERE id = $1 AND is_active`, [userId])))
        throw badRequest(`المكلّف بمرحلة «${stage.label}» غير موجود أو غير نشط`, 'validation')
      // لا يوقّع المعدّ على نموذجه (عدا مدير النظام).
      if (userId === me.id && !me.isAdmin)
        throw badRequest(`لا يمكنك تكليف نفسك بمرحلة «${stage.label}» في نموذج أعددته`, 'validation')
      assignees.push(userId)
    }
    const comment = v.optional(body.comment, 'الملاحظة', 2000) || null

    const ref = newApprovalRef()
    await t.exec(`DELETE FROM form_signoffs WHERE record_id = $1`, [id])
    await t.exec(
      `INSERT INTO form_signoffs (record_id, seq, stage_key, assignee_id, decision, comment, approval_ref, signer_name,
                                  signer_title, decided_at)
       VALUES ($1, 0, 'prepare', $2, 'submitted', $3, $4, $5, $6, now())`,
      [id, me.id, comment, ref, me.name, await jobTitle(t, me.id)],
    )
    await t.exec(
      `INSERT INTO form_signoffs (record_id, seq, stage_key, assignee_id)
       SELECT $1, s.seq, s.stage_key, s.assignee_id
       FROM unnest($2::int[], $3::text[], $4::uuid[]) AS s(seq, stage_key, assignee_id)`,
      [id, template.stages.map((_, i) => i + 1), template.stages.map((s) => s.key), assignees],
    )
    await t.exec(
      `UPDATE form_records SET status = 'in_progress', current_seq = 1, submitted_at = now(), completed_at = NULL,
              updated_at = now()
       WHERE id = $1`,
      [id],
    )
    await addEvent(t, id, me, 'submitted', { stageKey: 'prepare', comment, approvalRef: ref })
    await audit(t, c, 'form.submitted', 'form', id, { refNo: row.refNo, approvalRef: ref })

    const first = template.stages[0]
    await n.notify(t, recipients.users([assignees[0]]), me.id, `نموذج بانتظار توقيعك: ${row.refNo}`,
      `أرسل ${me.name} «${template.title}» لمرحلة «${first.label}».`, link(id))
    return { status: FormStatus.InProgress, approvalRef: ref }
  })
  return c.json(result)
})

formRoutes.post('/:id/decide', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const result = await transition(c, async (t, n) => {
    const row = await loadRecord(t, id, me, true)
    ensureStatus(row, FormStatus.InProgress)
    const template = templateFor(row)
    const seq = row.currentSeq!
    const current = await t.one<{ assigneeId: string; stageKey: string }>(
      `SELECT assignee_id, stage_key FROM form_signoffs WHERE record_id = $1 AND seq = $2`,
      [id, seq],
    )
    if (!current || current.assigneeId !== me.id) throw forbidden('ليس دورك في التوقيع على هذا النموذج')
    expectRowVersion(row, body.rowVersion, true)

    const decision = v.str(body.decision)
    if (decision !== 'approve' && decision !== 'return') throw badRequest('القرار غير معروف', 'validation')
    const comment = v.optional(body.comment, 'التعليق', 2000)
    if (decision === 'return' && comment.length === 0)
      throw badRequest('اكتب سبب الإعادة ليعرف معدّ النموذج ما يلزم استكماله', 'comment_required')

    const stage = template.stages[seq - 1]
    const ref = newApprovalRef()
    await t.exec(
      `UPDATE form_signoffs
       SET decision = $3, comment = $4, approval_ref = $5, signer_name = $6, signer_title = $7, decided_at = now()
       WHERE record_id = $1 AND seq = $2`,
      [id, seq, decision === 'approve' ? 'approved' : 'returned', comment || null, ref, me.name, await jobTitle(t, me.id)],
    )
    const creator = recipients.users([row.createdById])

    if (decision === 'return') {
      await t.exec(`UPDATE form_records SET status = 'returned', current_seq = NULL, updated_at = now() WHERE id = $1`, [id])
      await addEvent(t, id, me, 'returned', { stageKey: stage.key, comment, approvalRef: ref })
      await audit(t, c, 'form.returned', 'form', id, { refNo: row.refNo, stage: stage.key, approvalRef: ref })
      await n.notify(t, creator, me.id, `أُعيد النموذج: ${row.refNo}`,
        `أعاد ${me.name} «${template.title}» (${stage.returnLabel}): ${comment}`, link(id))
      return { status: FormStatus.Returned, approvalRef: ref }
    }

    await addEvent(t, id, me, 'approved', { stageKey: stage.key, comment: comment || null, approvalRef: ref })
    await audit(t, c, 'form.approved', 'form', id, { refNo: row.refNo, stage: stage.key, approvalRef: ref })
    if (seq < template.stages.length) {
      const next = template.stages[seq]
      const nextSignoff = await t.one<{ assigneeId: string }>(
        `SELECT assignee_id FROM form_signoffs WHERE record_id = $1 AND seq = $2`,
        [id, seq + 1],
      )
      await t.exec(`UPDATE form_records SET current_seq = $2, updated_at = now() WHERE id = $1`, [id, seq + 1])
      await n.notify(t, recipients.users([nextSignoff!.assigneeId]), me.id, `نموذج بانتظار توقيعك: ${row.refNo}`,
        `وقّع ${me.name} على «${template.title}» (${stage.label}) وأحاله لمرحلة «${next.label}».`, link(id))
      return { status: FormStatus.InProgress, approvalRef: ref }
    }

    await t.exec(
      `UPDATE form_records SET status = 'approved', current_seq = NULL, completed_at = now(), updated_at = now() WHERE id = $1`,
      [id],
    )
    await addEvent(t, id, me, 'completed')
    await n.notify(t, creator, me.id, `اكتمل اعتماد النموذج: ${row.refNo}`,
      `اكتملت توقيعات «${template.title}» وآخرها ${stage.approveLabel} من ${me.name}.`, link(id))
    return { status: FormStatus.Approved, approvalRef: ref }
  })
  return c.json(result)
})

/** إعادة قرارات الجولة الحالية مع إبقاء المكلّفين لتعبئتهم تلقائياً عند إعادة الإرسال. */
const resetSignoffs = (q: Db, id: string) =>
  q.exec(
    `UPDATE form_signoffs
     SET decision = NULL, comment = NULL, approval_ref = NULL, signer_name = NULL, signer_title = NULL, decided_at = NULL
     WHERE record_id = $1`,
    [id],
  )

async function currentAssignee(q: Db, row: RecordRow): Promise<string | null> {
  if (row.status !== FormStatus.InProgress || row.currentSeq === null) return null
  const s = await q.one<{ assigneeId: string }>(`SELECT assignee_id FROM form_signoffs WHERE record_id = $1 AND seq = $2`, [
    row.id,
    row.currentSeq,
  ])
  return s?.assigneeId ?? null
}

formRoutes.post('/:id/withdraw', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const result = await transition(c, async (t, n) => {
    const row = await loadRecord(t, id, me, true)
    ensureCreator(me, row)
    ensureStatus(row, FormStatus.InProgress)
    expectRowVersion(row, body.rowVersion, false)
    const comment = v.optional(body.comment, 'الملاحظة', 2000) || null
    const assignee = await currentAssignee(t, row)

    await resetSignoffs(t, id)
    await t.exec(`UPDATE form_records SET status = 'draft', current_seq = NULL, updated_at = now() WHERE id = $1`, [id])
    await addEvent(t, id, me, 'withdrawn', { comment })
    await audit(t, c, 'form.withdrawn', 'form', id, { refNo: row.refNo })
    if (assignee)
      await n.notify(t, recipients.users([assignee]), me.id, `سُحب النموذج: ${row.refNo}`,
        `سحب ${me.name} «${templateFor(row).title}» للتعديل؛ لم يعد بانتظار توقيعك.`, link(id))
    return { status: FormStatus.Draft }
  })
  return c.json(result)
})

formRoutes.post('/:id/cancel', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const result = await transition(c, async (t, n) => {
    const row = await loadRecord(t, id, me, true)
    if (!(isCreator(me, row) || me.isAdmin)) throw forbidden()
    ensureStatus(row, ...CANCELLABLE)
    expectRowVersion(row, body.rowVersion, false)
    const comment = v.optional(body.comment, 'سبب الإلغاء', 2000)
    if (comment.length === 0) throw badRequest('اكتب سبب الإلغاء', 'comment_required')
    const assignee = await currentAssignee(t, row)

    await t.exec(`UPDATE form_records SET status = 'cancelled', current_seq = NULL, updated_at = now() WHERE id = $1`, [id])
    await addEvent(t, id, me, 'cancelled', { comment })
    await audit(t, c, 'form.cancelled', 'form', id, { refNo: row.refNo })
    const notifyIds = [assignee, row.createdById].filter((x): x is string => !!x)
    await n.notify(t, recipients.users(notifyIds), me.id, `أُلغي النموذج: ${row.refNo}`,
      `ألغى ${me.name} «${templateFor(row).title}»: ${comment}`, link(id))
    return { status: FormStatus.Cancelled }
  })
  return c.json(result)
})

async function deleteOrphanContents(q: Db, contentIds: string[]) {
  if (contentIds.length === 0) return
  await q.exec(
    `DELETE FROM attachment_contents ac
     WHERE ac.id = ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.content_id = ac.id)
       AND NOT EXISTS (SELECT 1 FROM form_attachments fa WHERE fa.content_id = ac.id)`,
    [contentIds],
  )
}

/** حذف مسودة لم تُرسل قط (ما أُرسل يُلغى ولا يُحذف حفاظاً على سجل العمليات). */
formRoutes.delete('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  await tx(async (t) => {
    const row = await loadRecord(t, id, me, true)
    if (!(isCreator(me, row) || me.isAdmin)) throw forbidden()
    if (row.status !== FormStatus.Draft || row.submittedAt)
      throw conflict('لا يُحذف إلا مسودة لم تُرسل قط؛ استخدم الإلغاء بدلاً من ذلك', 'invalid_state')
    const contents = await t.many<{ contentId: string }>(
      `SELECT DISTINCT content_id FROM form_attachments WHERE record_id = $1`,
      [id],
    )
    await t.exec(`DELETE FROM form_records WHERE id = $1`, [id])
    await deleteOrphanContents(
      t,
      contents.map((x) => x.contentId),
    )
    await audit(t, c, 'form.deleted', 'form', id, { refNo: row.refNo, template: row.templateKey })
  })
  return c.body(null, 204)
})

// ---------------- المرفقات ----------------

formRoutes.post('/:id/attachments', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const max = config.maxAttachmentBytes
  const result = await tx(async (t) => {
    const row = await loadRecord(t, id, me, true)
    ensureCreator(me, row)
    ensureStatus(row, ...EDITABLE)
    const count = await t.one<{ n: number }>(`SELECT count(*)::int AS n FROM form_attachments WHERE record_id = $1`, [id])
    if ((count?.n ?? 0) >= MAX_ATTACHMENTS) throw badRequest(`الحد الأقصى ${MAX_ATTACHMENTS} مرفقاً للنموذج`, 'validation')

    const { fileName, contentType, data } = await readUpload(c, max)
    const content = await t.one<{ id: string }>(
      `INSERT INTO attachment_contents (data, sha256) VALUES ($1, $2) RETURNING id`,
      [Buffer.from(data), createHash('sha256').update(data).digest('hex')],
    )
    const att = await t.one<Record<string, unknown> & { id: string }>(
      `INSERT INTO form_attachments (record_id, file_name, content_type, size, content_id, uploaded_by_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, file_name, content_type, size::int AS size, created_at`,
      [id, fileName, contentType, data.length, content!.id, me.id],
    )
    await addEvent(t, id, me, 'attachment_added', { comment: fileName })
    await audit(t, c, 'form.attachment_added', 'form', id, { attachmentId: att!.id, fileName, size: data.length })
    return { ...att!, rowVersion: await touch(t, id) }
  })
  return c.json(result)
})

formRoutes.get('/attachments/:attachmentId', async (c) => {
  const me = currentUser(c)
  const attachmentId = v.routeId(c.req.param('attachmentId'))
  const a = await db.one<{ recordId: string; fileName: string; contentType: string; contentId: string }>(
    `SELECT record_id, file_name, content_type, content_id FROM form_attachments WHERE id = $1`,
    [attachmentId],
  )
  if (!a) throw notFound('المرفق غير موجود')
  try {
    await loadRecord(db, a.recordId, me)
  } catch {
    throw notFound('المرفق غير موجود')
  }
  const content = await db.one<{ data: Buffer }>(`SELECT data FROM attachment_contents WHERE id = $1`, [a.contentId])
  if (!content) throw notFound('المرفق غير موجود')
  return new Response(new Uint8Array(content.data), {
    status: 200,
    headers: {
      'Content-Type': a.contentType,
      'Content-Disposition': contentDisposition(a.fileName),
      'Cache-Control': 'private, no-store',
    },
  })
})

formRoutes.delete('/attachments/:attachmentId', async (c) => {
  const me = currentUser(c)
  const attachmentId = v.routeId(c.req.param('attachmentId'))
  const result = await tx(async (t) => {
    const a = await t.one<{ recordId: string; contentId: string; fileName: string }>(
      `SELECT record_id, content_id, file_name FROM form_attachments WHERE id = $1`,
      [attachmentId],
    )
    if (!a) throw notFound('المرفق غير موجود')
    const row = await loadRecord(t, a.recordId, me, true)
    ensureCreator(me, row)
    ensureStatus(row, ...EDITABLE)
    if ((await t.exec(`DELETE FROM form_attachments WHERE id = $1`, [attachmentId])) === 0) throw notFound('المرفق غير موجود')
    await deleteOrphanContents(t, [a.contentId])
    await addEvent(t, row.id, me, 'attachment_deleted', { comment: a.fileName })
    await audit(t, c, 'form.attachment_deleted', 'form', row.id, { attachmentId, fileName: a.fileName })
    return { rowVersion: await touch(t, row.id) }
  })
  return c.json(result)
})
