import { createHash } from 'node:crypto'
import { Hono } from 'hono'
import { config } from '../config'
import { currentUser, readJson, type AppEnv, type Ctx } from '../context'
import { db, toRowVersion, tx, type Db } from '../db'
import { badRequest, concurrency, conflict, forbidden, notFound } from '../errors'
import { requireAuth } from '../guards'
import {
  AppUser,
  canApprove,
  canEdit,
  canReview,
  canViewDrafts,
  canViewVersion,
  ProcedureStatus,
  VersionStatus,
  type ProcedureScope,
} from '../auth/permissions'
import { audit } from '../services/audit'
import { contentDisposition, extension, safeFileName, tooLarge, validateFile } from '../services/files'
import { Notifier, recipients } from '../services/notifications'
import { getSettings } from '../services/settings'
import * as v from '../validate'

/** محتوى الإصدار ودورة الاعتماد: مسودة ← (مراجعة) ← اعتماد ← منشور. */

const MAX_TEXT = 20000
const MAX_STEPS = 100
const MAX_ATTACHMENTS = 30
const ATTACHMENT_KINDS = ['form', 'template', 'reference']

interface VersionRow {
  id: string
  procedureId: string
  versionNo: number
  status: string
  title: string
  purpose: string
  scope: string
  changeSummary: string
  createdById: string
  rowVersion: string
  code: string
  procedureStatus: string
  departmentId: string
  ownerId: string
  currentVersionId: string | null
  reviewCycleMonths: number
}

const scope = (row: VersionRow): ProcedureScope => ({
  ownerId: row.ownerId,
  departmentId: row.departmentId,
  status: row.procedureStatus,
})

/** يحمّل إصداراً يحق للمستخدم رؤيته مع إجرائه، وإلا 404. forUpdate يقفل الصفين داخل المعاملة. */
async function loadVersion(q: Db, id: string, me: AppUser, forUpdate = false): Promise<VersionRow> {
  const row = await q.one<VersionRow>(
    `SELECT v.id, v.procedure_id, v.version_no, v.status, v.title, v.purpose, v.scope, v.change_summary,
            v.created_by_id, v.xmin::text AS row_version,
            p.code, p.status AS procedure_status, p.department_id, p.owner_id, p.current_version_id, p.review_cycle_months
     FROM procedure_versions v JOIN procedures p ON p.id = v.procedure_id
     WHERE v.id = $1${forUpdate ? ' FOR UPDATE OF v, p' : ''}`,
    [id],
  )
  if (!row || !canViewVersion(me, scope(row), row)) throw notFound('الإصدار غير موجود')
  return row
}

function ensureNotArchived(row: VersionRow) {
  if (row.procedureStatus === ProcedureStatus.Archived) throw conflict('الإجراء مؤرشف', 'archived')
}

function ensureStatus(row: VersionRow, status: string) {
  if (row.status !== status)
    throw conflict('لا يمكن تنفيذ هذا الإجراء في حالة الإصدار الحالية؛ حدّث الصفحة', 'invalid_state')
}

/** يطابق رمز التزامن الذي رآه المستخدم؛ إن تغيّر الإصدار منذ ذلك الحين ← 409. */
function expectRowVersion(row: VersionRow, rowVersion: unknown) {
  if (rowVersion === undefined || rowVersion === null) return
  if (typeof rowVersion !== 'number' || String(rowVersion) !== row.rowVersion) throw concurrency()
}

const link = (versionId: string) => `/versions/${versionId}`
const isBlank = (s: string) => s.trim().length === 0

export const versionRoutes = new Hono<AppEnv>({ strict: false })
versionRoutes.use('*', requireAuth)

// ---------------- قراءة ----------------

versionRoutes.get('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const x = await db.one<Record<string, unknown> & VersionRow>(
    `SELECT v.id, v.procedure_id, v.version_no, v.status, v.title, v.purpose, v.scope, v.definitions, v.responsibilities,
            v."references", v.change_summary, v.effective_date::text AS effective_date, v.created_at, v.updated_at,
            v.submitted_at, v.published_at, v.xmin::text AS row_version, v.created_by_id, cb.name AS created_by_name,
            v.approved_by_id, ab.name AS approved_by_name,
            p.code, p.title AS procedure_title, p.status AS procedure_status, p.current_version_id, p.review_cycle_months,
            p.next_review_at::text AS next_review_at, p.department_id, d.name AS department_name,
            p.category_id, c.name AS category_name, p.owner_id, o.name AS owner_name
     FROM procedure_versions v
     JOIN procedures p ON p.id = v.procedure_id
     JOIN departments d ON d.id = p.department_id
     LEFT JOIN categories c ON c.id = p.category_id
     JOIN users o ON o.id = p.owner_id
     JOIN users cb ON cb.id = v.created_by_id
     LEFT JOIN users ab ON ab.id = v.approved_by_id
     WHERE v.id = $1`,
    [id],
  )
  if (!x || !canViewVersion(me, scope(x), x)) throw notFound('الإصدار غير موجود')
  const p = scope(x)
  const seeDrafts = canViewDrafts(me, p)

  const [steps, attachments, approvals, settings] = await Promise.all([
    db.many(
      `SELECT id, seq, title, description, responsible, duration, inputs, outputs
       FROM procedure_steps WHERE version_id = $1 ORDER BY seq`,
      [id],
    ),
    db.many(
      `SELECT id, kind, file_name, content_type, size::int AS size, created_at
       FROM attachments WHERE version_id = $1 ORDER BY created_at, id`,
      [id],
    ),
    seeDrafts
      ? db.many(
          `SELECT a.id, a.stage, a.decision, a.comment, u.name AS user_name, a.created_at
           FROM approvals a JOIN users u ON u.id = a.user_id
           WHERE a.version_id = $1 ORDER BY a.created_at, a.id`,
          [id],
        )
      : Promise.resolve([]),
    getSettings(db),
  ])

  const archived = x.procedureStatus === ProcedureStatus.Archived
  const editable = !archived && canEdit(me, p)
  return c.json({
    id: x.id,
    procedureId: x.procedureId,
    versionNo: x.versionNo,
    status: x.status,
    title: x.title,
    purpose: x.purpose,
    scope: x.scope,
    definitions: x.definitions,
    responsibilities: x.responsibilities,
    references: x.references,
    changeSummary: x.changeSummary,
    effectiveDate: x.effectiveDate,
    createdAt: x.createdAt,
    updatedAt: x.updatedAt,
    submittedAt: x.submittedAt,
    publishedAt: x.publishedAt,
    rowVersion: toRowVersion(x.rowVersion),
    createdBy: { id: x.createdById, name: x.createdByName },
    approvedBy: x.approvedById ? { id: x.approvedById, name: x.approvedByName } : null,
    steps,
    attachments,
    approvals,
    procedure: {
      id: x.procedureId,
      code: x.code,
      title: x.procedureTitle,
      status: x.procedureStatus,
      currentVersionId: x.currentVersionId,
      reviewCycleMonths: x.reviewCycleMonths,
      nextReviewAt: x.nextReviewAt,
      department: { id: x.departmentId, name: x.departmentName },
      category: x.categoryId ? { id: x.categoryId, name: x.categoryName } : null,
      owner: { id: x.ownerId, name: x.ownerName },
    },
    permissions: {
      canEdit: editable && x.status === VersionStatus.Draft,
      canSubmit: editable && x.status === VersionStatus.Draft,
      canDelete: editable && x.status === VersionStatus.Draft,
      canWithdraw:
        editable && (x.status === VersionStatus.InReview || x.status === VersionStatus.PendingApproval),
      canReview: !archived && x.status === VersionStatus.InReview && canReview(me, p, x),
      canApprove:
        !archived && x.status === VersionStatus.PendingApproval && canApprove(me, p, x, settings.approvalLevels),
    },
  })
})

// ---------------- تعديل المسودة ----------------

interface StepInput {
  title: string
  description: string
  responsible: string
  duration: string
  inputs: string
  outputs: string
}

function parseSteps(value: unknown): StepInput[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw badRequest('صيغة البيانات غير صالحة', 'bad_json')
  if (value.length > MAX_STEPS) throw badRequest(`الحد الأقصى ${MAX_STEPS} خطوة`, 'validation')
  return value.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw badRequest('صيغة البيانات غير صالحة', 'bad_json')
    const s = raw as v.Body
    const n = i + 1
    return {
      title: v.required(s.title, `عنوان الخطوة ${n}`, 300),
      description: v.optional(s.description, `وصف الخطوة ${n}`, 5000),
      responsible: v.optional(s.responsible, `مسؤول الخطوة ${n}`, 200),
      duration: v.optional(s.duration, `مدة الخطوة ${n}`, 100),
      inputs: v.optional(s.inputs, `مدخلات الخطوة ${n}`, 2000),
      outputs: v.optional(s.outputs, `مخرجات الخطوة ${n}`, 2000),
    }
  })
}

versionRoutes.put('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const result = await tx(async (t) => {
    const row = await loadVersion(t, id, me, true)
    ensureNotArchived(row)
    if (!canEdit(me, scope(row))) throw forbidden()
    ensureStatus(row, VersionStatus.Draft)

    const steps = parseSteps(body.steps)
    const title = v.required(body.title, 'عنوان الإجراء', 200)
    const purpose = v.optional(body.purpose, 'الغرض', MAX_TEXT)
    const scopeText = v.optional(body.scope, 'النطاق', MAX_TEXT)
    const definitions = v.optional(body.definitions, 'التعريفات', MAX_TEXT)
    const responsibilities = v.optional(body.responsibilities, 'المسؤوليات', MAX_TEXT)
    const references = v.optional(body.references, 'المراجع', MAX_TEXT)
    const changeSummary = v.optional(body.changeSummary, 'ملخص التغيير', 2000)
    const effectiveDate = v.dateOrNull(body.effectiveDate)
    // رمز التزامن إلزامي هنا: غيابه يُعامل كنسخة قديمة.
    expectRowVersion(row, body.rowVersion ?? -1)

    const updated = await t.one<{ rowVersion: string; updatedAt: Date }>(
      `UPDATE procedure_versions
       SET title = $2, purpose = $3, scope = $4, definitions = $5, responsibilities = $6, "references" = $7,
           change_summary = $8, effective_date = $9::date, updated_at = now()
       WHERE id = $1
       RETURNING xmin::text AS row_version, updated_at`,
      [id, title, purpose, scopeText, definitions, responsibilities, references, changeSummary, effectiveDate],
    )
    await t.exec(`DELETE FROM procedure_steps WHERE version_id = $1`, [id])
    if (steps.length > 0)
      await t.exec(
        `INSERT INTO procedure_steps (version_id, seq, title, description, responsible, duration, inputs, outputs)
         SELECT $1, s.seq, s.title, s.description, s.responsible, s.duration, s.inputs, s.outputs
         FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
           AS s(seq, title, description, responsible, duration, inputs, outputs)`,
        [
          id,
          steps.map((_, i) => i + 1),
          steps.map((s) => s.title),
          steps.map((s) => s.description),
          steps.map((s) => s.responsible),
          steps.map((s) => s.duration),
          steps.map((s) => s.inputs),
          steps.map((s) => s.outputs),
        ],
      )
    // لم يُنشر بعد: العنوان يتبع المسودة.
    await t.exec(
      `UPDATE procedures SET title = CASE WHEN status = 'draft' THEN $2 ELSE title END, updated_at = now() WHERE id = $1`,
      [row.procedureId, title],
    )
    return { rowVersion: toRowVersion(updated!.rowVersion), updatedAt: updated!.updatedAt }
  })
  return c.json(result)
})

async function deleteOrphanContents(q: Db, contentIds: string[]) {
  if (contentIds.length === 0) return
  await q.exec(
    `DELETE FROM attachment_contents ac
     WHERE ac.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.content_id = ac.id)`,
    [contentIds],
  )
}

versionRoutes.delete('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const procedureDeleted = await tx(async (t) => {
    const row = await loadVersion(t, id, me, true)
    ensureNotArchived(row)
    if (!canEdit(me, scope(row))) throw forbidden()
    ensureStatus(row, VersionStatus.Draft)

    const contents = await t.many<{ contentId: string }>(
      `SELECT DISTINCT content_id FROM attachments WHERE version_id = $1`,
      [id],
    )
    const others = await t.one(`SELECT 1 FROM procedure_versions WHERE procedure_id = $1 AND id <> $2 LIMIT 1`, [
      row.procedureId,
      id,
    ])
    if (others) {
      await t.exec(`DELETE FROM procedure_versions WHERE id = $1`, [id])
      await audit(t, c, 'version.deleted', 'procedure', row.procedureId, { versionId: id, versionNo: row.versionNo })
    } else {
      // إجراء لم يُنشر قط وليس له إلا هذه المسودة: يُحذف بالكامل.
      const p = await t.one<{ title: string }>(`DELETE FROM procedures WHERE id = $1 RETURNING title`, [row.procedureId])
      await audit(t, c, 'procedure.deleted', 'procedure', row.procedureId, { code: row.code, title: p?.title })
    }
    await deleteOrphanContents(
      t,
      contents.map((x) => x.contentId),
    )
    return !others
  })
  return c.json({ procedureDeleted })
})

// ---------------- دورة الاعتماد ----------------

function parseDecision(body: v.Body): { approve: boolean; comment: string | null } {
  const comment = v.optional(body.comment, 'الملاحظة', 2000)
  const decision = v.str(body.decision)
  if (decision === 'approve') return { approve: true, comment: comment.length > 0 ? comment : null }
  if (decision === 'reject') {
    if (comment.length === 0)
      throw badRequest('اكتب سبب الإرجاع ليعرف المحرر ما يلزم تعديله', 'comment_required')
    return { approve: false, comment }
  }
  throw badRequest('القرار غير معروف', 'validation')
}

async function addApproval(q: Db, versionId: string, stage: string, decision: string, comment: string | null, userId: string) {
  await q.exec(`INSERT INTO approvals (version_id, stage, decision, comment, user_id) VALUES ($1, $2, $3, $4, $5)`, [
    versionId,
    stage,
    decision,
    comment,
    userId,
  ])
}

async function setStatus(q: Db, id: string, status: string, extra = '') {
  await q.exec(`UPDATE procedure_versions SET status = $2, updated_at = now()${extra} WHERE id = $1`, [id, status])
}

async function transition<T>(c: Ctx, work: (t: Db, n: Notifier) => Promise<T>): Promise<T> {
  const notifier = new Notifier(c)
  const result = await tx((t) => work(t, notifier))
  notifier.dispatch()
  return result
}

versionRoutes.post('/:id/submit', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const status = await transition(c, async (t, n) => {
    const row = await loadVersion(t, id, me, true)
    ensureNotArchived(row)
    if (!canEdit(me, scope(row))) throw forbidden()
    ensureStatus(row, VersionStatus.Draft)

    const missing: string[] = []
    if (isBlank(row.purpose)) missing.push('الغرض')
    if (isBlank(row.scope)) missing.push('النطاق')
    if (!(await t.one(`SELECT 1 FROM procedure_steps WHERE version_id = $1 LIMIT 1`, [id])))
      missing.push('خطوة واحدة على الأقل')
    if (row.versionNo > 1 && isBlank(row.changeSummary)) missing.push('ملخص التغيير')
    if (missing.length > 0) throw badRequest('أكمل قبل الإرسال: ' + missing.join('، '), 'incomplete')

    const comment = v.optional(body.comment, 'الملاحظة', 2000)
    expectRowVersion(row, body.rowVersion)
    const levels = (await getSettings(t)).approvalLevels
    const next = levels === 1 ? VersionStatus.PendingApproval : VersionStatus.InReview
    await setStatus(t, id, next, ', submitted_at = now()')
    await addApproval(t, id, 'submit', 'submitted', comment, me.id)
    await audit(t, c, 'version.submitted', 'procedure', row.procedureId, {
      versionId: id,
      versionNo: row.versionNo,
      status: next,
    })

    if (next === VersionStatus.InReview) {
      let to = recipients.reviewers(row.departmentId)
      // إن لم يوجد مراجع في الإدارة يُبلَّغ مسؤولو الجودة.
      const anyReviewer = await t.one(
        `SELECT 1 FROM users u WHERE u.is_active AND u.id <> $2 AND (${to.where}) LIMIT 1`,
        [...to.params, me.id],
      )
      if (!anyReviewer) to = recipients.quality()
      await n.notify(t, to, me.id, `إجراء بانتظار مراجعتك: ${row.code}`,
        `أرسل ${me.name} الإصدار ${row.versionNo} من «${row.title}» للمراجعة.`, link(id))
    } else {
      await n.notify(t, recipients.singleLevelApprovers(row.departmentId), me.id, `إجراء بانتظار اعتمادك: ${row.code}`,
        `أرسل ${me.name} الإصدار ${row.versionNo} من «${row.title}» للاعتماد.`, link(id))
    }
    return next
  })
  return c.json({ status })
})

function requireRowVersion(body: v.Body) {
  if (body.rowVersion === undefined || body.rowVersion === null) throw badRequest('رمز الإصدار مطلوب', 'validation')
}

versionRoutes.post('/:id/review', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const status = await transition(c, async (t, n) => {
    const row = await loadVersion(t, id, me, true)
    ensureNotArchived(row)
    ensureStatus(row, VersionStatus.InReview)
    if (!canReview(me, scope(row), row))
      throw forbidden(row.createdById === me.id ? 'لا يمكنك مراجعة إصدار أعددته بنفسك' : 'لا تملك صلاحية المراجعة')
    requireRowVersion(body)
    const { approve, comment } = parseDecision(body)
    expectRowVersion(row, body.rowVersion)

    const next = approve ? VersionStatus.PendingApproval : VersionStatus.Draft
    await setStatus(t, id, next)
    await addApproval(t, id, 'review', approve ? 'approved' : 'rejected', comment, me.id)
    await audit(t, c, approve ? 'version.reviewed' : 'version.review_rejected', 'procedure', row.procedureId, {
      versionId: id,
      versionNo: row.versionNo,
    })
    if (approve)
      await n.notify(t, recipients.approvers(), me.id, `إجراء بانتظار اعتمادك: ${row.code}`,
        `راجع ${me.name} الإصدار ${row.versionNo} من «${row.title}» وأحاله للاعتماد.`, link(id))
    else
      await n.notify(t, recipients.authorSide(row.createdById, row.ownerId), me.id, `أُعيد الإجراء للتعديل: ${row.code}`,
        `أعاد ${me.name} الإصدار ${row.versionNo} من «${row.title}» للتعديل: ${comment}`, link(id))
    return next
  })
  return c.json({ status })
})

versionRoutes.post('/:id/approve', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const status = await transition(c, async (t, n) => {
    const row = await loadVersion(t, id, me, true)
    ensureNotArchived(row)
    ensureStatus(row, VersionStatus.PendingApproval)
    const levels = (await getSettings(t)).approvalLevels
    if (!canApprove(me, scope(row), row, levels))
      throw forbidden(row.createdById === me.id ? 'لا يمكنك اعتماد إصدار أعددته بنفسك' : 'لا تملك صلاحية الاعتماد')
    requireRowVersion(body)
    const { approve, comment } = parseDecision(body)
    expectRowVersion(row, body.rowVersion)

    await addApproval(t, id, 'approval', approve ? 'approved' : 'rejected', comment, me.id)
    const authorSide = recipients.authorSide(row.createdById, row.ownerId)
    if (!approve) {
      await setStatus(t, id, VersionStatus.Draft)
      await audit(t, c, 'version.approval_rejected', 'procedure', row.procedureId, { versionId: id, versionNo: row.versionNo })
      await n.notify(t, authorSide, me.id, `أُعيد الإجراء للتعديل: ${row.code}`,
        `أعاد ${me.name} الإصدار ${row.versionNo} من «${row.title}» للتعديل: ${comment}`, link(id))
      return VersionStatus.Draft
    }

    // نشر: الإصدار المنشور السابق يصبح مُستبدَلاً.
    if (row.currentVersionId && row.currentVersionId !== id)
      await setStatus(t, row.currentVersionId, VersionStatus.Superseded)
    await t.exec(
      `UPDATE procedure_versions
       SET status = 'published', published_at = now(), approved_by_id = $2, updated_at = now(),
           effective_date = COALESCE(effective_date, (now() AT TIME ZONE 'UTC')::date)
       WHERE id = $1`,
      [id, me.id],
    )
    await t.exec(
      `UPDATE procedures p
       SET status = 'published', current_version_id = v.id, title = v.title, updated_at = now(),
           next_review_at = (v.effective_date + make_interval(months => p.review_cycle_months))::date
       FROM procedure_versions v
       WHERE v.id = $1 AND p.id = v.procedure_id`,
      [id],
    )
    await audit(t, c, 'version.published', 'procedure', row.procedureId, {
      versionId: id,
      versionNo: row.versionNo,
      code: row.code,
    })
    await n.notify(t, authorSide, me.id, `اعتُمد الإجراء ونُشر: ${row.code}`,
      `اعتمد ${me.name} الإصدار ${row.versionNo} من «${row.title}» وأصبح نافذاً.`, link(id))
    return VersionStatus.Published
  })
  return c.json({ status })
})

versionRoutes.post('/:id/withdraw', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  const status = await transition(c, async (t) => {
    const row = await loadVersion(t, id, me, true)
    ensureNotArchived(row)
    if (!canEdit(me, scope(row))) throw forbidden()
    if (row.status !== VersionStatus.InReview && row.status !== VersionStatus.PendingApproval)
      throw conflict('لا يمكن سحب إصدار ليس قيد المراجعة أو الاعتماد', 'invalid_state')
    const comment = v.optional(body.comment, 'الملاحظة', 2000)
    expectRowVersion(row, body.rowVersion)

    await setStatus(t, id, VersionStatus.Draft)
    await addApproval(t, id, 'withdraw', 'withdrawn', comment, me.id)
    await audit(t, c, 'version.withdrawn', 'procedure', row.procedureId, { versionId: id, versionNo: row.versionNo })
    return VersionStatus.Draft
  })
  return c.json({ status })
})

// ---------------- المرفقات ----------------

versionRoutes.post('/:id/attachments', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const max = config.maxAttachmentBytes

  const result = await tx(async (t) => {
    const row = await loadVersion(t, id, me, true)
    ensureNotArchived(row)
    if (!canEdit(me, scope(row))) throw forbidden()
    ensureStatus(row, VersionStatus.Draft)
    const count = await t.one<{ n: number }>(`SELECT count(*)::int AS n FROM attachments WHERE version_id = $1`, [id])
    if ((count?.n ?? 0) >= MAX_ATTACHMENTS) throw badRequest(`الحد الأقصى ${MAX_ATTACHMENTS} مرفقاً للإصدار`, 'validation')

    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data'))
      throw badRequest('أرسل الملف بصيغة multipart/form-data', 'validation')
    if (Number(c.req.header('content-length') ?? 0) > max + 256 * 1024) throw tooLarge(max)
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      throw badRequest('الطلب غير صالح', 'bad_request')
    }
    const file = form.get('file')
    if (!file || typeof file === 'string') throw badRequest('لم يُرفق ملف', 'validation')
    const kind = form.get('kind')
    if (typeof kind !== 'string' || !ATTACHMENT_KINDS.includes(kind)) throw badRequest('نوع المرفق غير معروف', 'validation')
    if (file.size > max) throw tooLarge(max)

    const fileName = safeFileName(file.name)
    if (fileName.length === 0 || extension(fileName).length === 0) throw badRequest('اسم الملف غير صالح', 'validation')
    const data = new Uint8Array(await file.arrayBuffer())
    const contentType = validateFile(fileName, data, max)

    const content = await t.one<{ id: string }>(
      `INSERT INTO attachment_contents (data, sha256) VALUES ($1, $2) RETURNING id`,
      [Buffer.from(data), createHash('sha256').update(data).digest('hex')],
    )
    const att = await t.one<Record<string, unknown> & { id: string }>(
      `INSERT INTO attachments (version_id, kind, file_name, content_type, size, content_id, uploaded_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, kind, file_name, content_type, size::int AS size, created_at`,
      [id, kind, fileName, contentType, data.length, content!.id, me.id],
    )
    // يغيّر رمز التزامن: المعتمِد يرى المحتوى الذي سيعتمده.
    const updated = await t.one<{ rowVersion: string }>(
      `UPDATE procedure_versions SET updated_at = now() WHERE id = $1 RETURNING xmin::text AS row_version`,
      [id],
    )
    await audit(t, c, 'attachment.added', 'procedure', row.procedureId, {
      versionId: id,
      attachmentId: att!.id,
      fileName,
      size: data.length,
    })
    return { ...att!, rowVersion: toRowVersion(updated!.rowVersion) }
  })
  return c.json(result)
})

export const attachmentRoutes = new Hono<AppEnv>({ strict: false })
attachmentRoutes.use('*', requireAuth)

attachmentRoutes.get('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const a = await db.one<{
    fileName: string
    contentType: string
    contentId: string
    status: string
    createdById: string
    procedureStatus: string
    ownerId: string
    departmentId: string
  }>(
    `SELECT a.file_name, a.content_type, a.content_id, v.status, v.created_by_id,
            p.status AS procedure_status, p.owner_id, p.department_id
     FROM attachments a
     JOIN procedure_versions v ON v.id = a.version_id
     JOIN procedures p ON p.id = v.procedure_id
     WHERE a.id = $1`,
    [id],
  )
  if (!a || !canViewVersion(me, { ownerId: a.ownerId, departmentId: a.departmentId, status: a.procedureStatus }, a))
    throw notFound('المرفق غير موجود')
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

attachmentRoutes.delete('/:id', async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const result = await tx(async (t) => {
    const a = await t.one<{ versionId: string; contentId: string; fileName: string }>(
      `SELECT version_id, content_id, file_name FROM attachments WHERE id = $1`,
      [id],
    )
    if (!a) throw notFound('المرفق غير موجود')
    const row = await loadVersion(t, a.versionId, me, true)
    ensureNotArchived(row)
    if (!canEdit(me, scope(row))) throw forbidden()
    ensureStatus(row, VersionStatus.Draft)

    if ((await t.exec(`DELETE FROM attachments WHERE id = $1`, [id])) === 0) throw notFound('المرفق غير موجود')
    const updated = await t.one<{ rowVersion: string }>(
      `UPDATE procedure_versions SET updated_at = now() WHERE id = $1 RETURNING xmin::text AS row_version`,
      [row.id],
    )
    await audit(t, c, 'attachment.deleted', 'procedure', row.procedureId, {
      versionId: row.id,
      attachmentId: id,
      fileName: a.fileName,
    })
    await deleteOrphanContents(t, [a.contentId])
    return { rowVersion: toRowVersion(updated!.rowVersion) }
  })
  return c.json(result)
})
