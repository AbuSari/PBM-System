import { Hono } from 'hono'
import { currentUser, readJson, type AppEnv } from '../context'
import { db, Params, tx, type Db } from '../db'
import { badRequest, conflict, forbidden, notFound } from '../errors'
import { requireAdmin, requireAuth, requireQualityOrAdmin } from '../guards'
import { hashPassword } from '../auth/password'
import { ALL_ROLES, Roles } from '../auth/permissions'
import { revokeAll } from '../auth/session'
import { audit } from '../services/audit'
import { APPROVAL_LEVELS_KEY, getSettings, ORG_NAME_KEY, setSetting } from '../services/settings'
import * as v from '../validate'

/** إدارة المستخدمين والإدارات والتصنيفات والإعدادات وسجل التدقيق. */
export const adminRoutes = new Hono<AppEnv>({ strict: false })

// ---------------- المستخدمون ----------------

const USER_SELECT = `
  SELECT u.id, u.name, u.email, u.department_id, d.name AS department_name, u.job_title,
         COALESCE((SELECT array_agg(r.role::text ORDER BY r.role) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles,
         u.is_active, u.must_change_password, u.locked_until, u.last_login_at, u.created_at
  FROM users u LEFT JOIN departments d ON d.id = u.department_id`

const getUserDto = (q: Db, id: string) => q.one(`${USER_SELECT} WHERE u.id = $1`, [id])

adminRoutes.get('/users', requireAdmin, async (c) => c.json(await db.many(`${USER_SELECT} ORDER BY u.name`)))

// قائمة مختصرة لاختيار مالك الإجراء.
adminRoutes.get('/users/options', requireAuth, async (c) => {
  const me = currentUser(c)
  if (!(me.isAdmin || me.isQuality || me.has(Roles.Author))) throw forbidden()
  return c.json(await db.many(`SELECT id, name, department_id FROM users WHERE is_active ORDER BY name`))
})

function validateRoles(value: unknown): string[] {
  if (value !== undefined && value !== null && !Array.isArray(value)) throw badRequest('صيغة البيانات غير صالحة', 'bad_json')
  const list = [...new Set(((value as unknown[] | null) ?? []).map((r) => (v.str(r) ?? '').trim()))]
  if (list.length === 0) throw badRequest('اختر دوراً واحداً على الأقل', 'validation')
  if (list.some((r) => !ALL_ROLES.includes(r))) throw badRequest('دور غير معروف', 'validation')
  return list
}

async function validateDepartment(q: Db, departmentId: string | null, roles: string[]) {
  if (departmentId && !(await q.one(`SELECT 1 FROM departments WHERE id = $1`, [departmentId])))
    throw badRequest('الإدارة غير موجودة', 'validation')
  if (!departmentId && (roles.includes(Roles.Author) || roles.includes(Roles.Reviewer)))
    throw badRequest('دورا «مالك إجراء» و«مراجع» يتطلبان تحديد الإدارة', 'validation')
}

adminRoutes.post('/users', requireAdmin, async (c) => {
  const body = await readJson(c)
  const roles = validateRoles(body.roles)
  const departmentId = v.uuidOrNull(body.departmentId)
  await validateDepartment(db, departmentId, roles)
  const name = v.required(body.name, 'الاسم', 150)
  const email = v.email(body.email)
  const jobTitle = v.optional(body.jobTitle, 'المسمى الوظيفي', 150)
  if (await db.one(`SELECT 1 FROM users WHERE email = $1`, [email]))
    throw conflict('البريد الإلكتروني مستخدم لحساب آخر', 'duplicate')
  const hash = await hashPassword(v.password(body.password))

  const id = await tx(async (t) => {
    const user = await t.one<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, department_id, job_title, must_change_password)
       VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
      [name, email, hash, departmentId, jobTitle],
    )
    await t.exec(`INSERT INTO user_roles (user_id, role) SELECT $1, unnest($2::text[])`, [user!.id, roles])
    await audit(t, c, 'user.created', 'user', user!.id, { email, roles })
    return user!.id
  })
  return c.json(await getUserDto(db, id))
})

adminRoutes.put('/users/:id', requireAdmin, async (c) => {
  const me = currentUser(c)
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)

  await tx(async (t) => {
    const user = await t.one<{
      id: string
      name: string
      email: string
      departmentId: string | null
      isActive: boolean
      roles: string[]
    }>(
      `SELECT u.id, u.name, u.email, u.department_id, u.is_active,
              COALESCE((SELECT array_agg(r.role::text ORDER BY r.role) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles
       FROM users u WHERE u.id = $1 FOR UPDATE`,
      [id],
    )
    if (!user) throw notFound()
    const roles = validateRoles(body.roles)
    const departmentId = v.uuidOrNull(body.departmentId)
    await validateDepartment(t, departmentId, roles)
    const email = v.email(body.email)
    if (email !== user.email && (await t.one(`SELECT 1 FROM users WHERE email = $1`, [email])))
      throw conflict('البريد الإلكتروني مستخدم لحساب آخر', 'duplicate')
    const isActive = body.isActive === true

    const wasAdmin = user.roles.includes(Roles.Admin) && user.isActive
    const willBeAdmin = roles.includes(Roles.Admin) && isActive
    if (user.id === me.id && !willBeAdmin)
      throw badRequest('لا يمكنك إزالة صلاحية مدير النظام عن حسابك أو تعطيله', 'self_lockout')
    if (wasAdmin && !willBeAdmin) {
      // قفل يمنع تعطيل آخر مديرَين بالتوازي.
      await t.exec(`SELECT pg_advisory_xact_lock(7340022)`)
      const other = await t.one(
        `SELECT 1 FROM users u WHERE u.id <> $1 AND u.is_active
           AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = 'admin')`,
        [id],
      )
      if (!other) throw badRequest('يجب أن يبقى مدير نظام نشط واحد على الأقل', 'last_admin')
    }

    const name = v.required(body.name, 'الاسم', 150)
    const jobTitle = v.optional(body.jobTitle, 'المسمى الوظيفي', 150)
    const before = { name: user.name, email: user.email, departmentId: user.departmentId, roles: user.roles, isActive: user.isActive }
    await t.exec(
      `UPDATE users SET name = $2, email = $3, department_id = $4, job_title = $5, is_active = $6, updated_at = now()
       WHERE id = $1`,
      [id, name, email, departmentId, jobTitle, isActive],
    )
    await t.exec(`DELETE FROM user_roles WHERE user_id = $1 AND NOT (role = ANY($2::text[]))`, [id, roles])
    await t.exec(
      `INSERT INTO user_roles (user_id, role) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
      [id, roles],
    )
    await audit(t, c, 'user.updated', 'user', id, {
      before,
      after: { name, email, departmentId, roles, isActive },
    })
    if (!isActive) await revokeAll(t, id)
  })
  return c.json(await getUserDto(db, id))
})

adminRoutes.post('/users/:id/reset-password', requireAdmin, async (c) => {
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  if (!(await db.one(`SELECT 1 FROM users WHERE id = $1`, [id]))) throw notFound()
  const hash = await hashPassword(v.password(body.password))
  await tx(async (t) => {
    await t.exec(
      `UPDATE users SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL,
              updated_at = now()
       WHERE id = $1`,
      [id, hash],
    )
    await audit(t, c, 'user.password_reset', 'user', id)
    await revokeAll(t, id)
  })
  return c.body(null, 204)
})

// ---------------- الإدارات ----------------

adminRoutes.get('/departments', requireAuth, async (c) =>
  c.json(
    await db.many(
      `SELECT d.id, d.name, d.code_prefix, d.parent_id,
              (SELECT count(*)::int FROM users u WHERE u.department_id = d.id) AS user_count,
              (SELECT count(*)::int FROM procedures p WHERE p.department_id = d.id) AS procedure_count
       FROM departments d ORDER BY d.name`,
    ),
  ),
)

async function validateDepartmentRequest(q: Db, body: v.Body, selfId: string | null) {
  const name = v.required(body.name, 'اسم الإدارة', 150)
  const prefix = v.required(body.codePrefix, 'رمز الإدارة', 6).toUpperCase()
  if (!/^[A-Z]{2,6}$/.test(prefix))
    throw badRequest('رمز الإدارة من 2 إلى 6 حروف إنجليزية، مثل HR', 'validation')
  if (await q.one(`SELECT 1 FROM departments WHERE code_prefix = $1 AND ($2::uuid IS NULL OR id <> $2)`, [prefix, selfId]))
    throw conflict('رمز الإدارة مستخدم لإدارة أخرى', 'duplicate')

  // منع الحلقات في التسلسل الهرمي.
  const parentId = v.uuidOrNull(body.parentId)
  let parent = parentId
  let guard = 0
  while (parent) {
    if (parent === selfId || ++guard > 50) throw badRequest('لا يمكن جعل الإدارة تابعة لنفسها', 'validation')
    const next = await q.one<{ parentId: string | null }>(`SELECT parent_id FROM departments WHERE id = $1`, [parent])
    if (!next) throw badRequest('الإدارة الأم غير موجودة', 'validation')
    parent = next.parentId
  }
  return { name, prefix, parentId }
}

adminRoutes.post('/departments', requireAdmin, async (c) => {
  const body = await readJson(c)
  const dept = await tx(async (t) => {
    const { name, prefix, parentId } = await validateDepartmentRequest(t, body, null)
    const row = await t.one<{ id: string }>(
      `INSERT INTO departments (name, code_prefix, parent_id) VALUES ($1, $2, $3) RETURNING id`,
      [name, prefix, parentId],
    )
    await audit(t, c, 'department.created', 'department', row!.id, { name, prefix })
    return { id: row!.id, name, codePrefix: prefix, parentId, userCount: 0, procedureCount: 0 }
  })
  return c.json(dept)
})

adminRoutes.put('/departments/:id', requireAdmin, async (c) => {
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  await tx(async (t) => {
    const dept = await t.one<{ name: string; codePrefix: string }>(
      `SELECT name, code_prefix FROM departments WHERE id = $1 FOR UPDATE`,
      [id],
    )
    if (!dept) throw notFound()
    const { name, prefix, parentId } = await validateDepartmentRequest(t, body, id)
    await audit(t, c, 'department.updated', 'department', id, {
      before: { name: dept.name, codePrefix: dept.codePrefix },
      after: { name, prefix },
    })
    await t.exec(`UPDATE departments SET name = $2, code_prefix = $3, parent_id = $4 WHERE id = $1`, [
      id,
      name,
      prefix,
      parentId,
    ])
  })
  return c.body(null, 204)
})

adminRoutes.delete('/departments/:id', requireAdmin, async (c) => {
  const id = v.routeId(c.req.param('id'))
  await tx(async (t) => {
    const dept = await t.one<{ name: string; codePrefix: string }>(
      `SELECT name, code_prefix FROM departments WHERE id = $1 FOR UPDATE`,
      [id],
    )
    if (!dept) throw notFound()
    const used = await t.one(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM procedures WHERE department_id = $1)
                   OR EXISTS (SELECT 1 FROM form_records WHERE department_id = $1)
                   OR EXISTS (SELECT 1 FROM users WHERE department_id = $1)
                   OR EXISTS (SELECT 1 FROM departments WHERE parent_id = $1)`,
      [id],
    )
    if (used) throw conflict('لا يمكن حذف إدارة مرتبطة بإجراءات أو نماذج أو مستخدمين أو إدارات فرعية', 'in_use')
    await t.exec(`DELETE FROM departments WHERE id = $1`, [id])
    await audit(t, c, 'department.deleted', 'department', id, { name: dept.name, codePrefix: dept.codePrefix })
  })
  return c.body(null, 204)
})

// ---------------- التصنيفات ----------------

adminRoutes.get('/categories', requireAuth, async (c) =>
  c.json(
    await db.many(
      `SELECT c.id, c.name, c.description,
              (SELECT count(*)::int FROM procedures p WHERE p.category_id = c.id) AS procedure_count
       FROM categories c ORDER BY c.name`,
    ),
  ),
)

adminRoutes.post('/categories', requireQualityOrAdmin, async (c) => {
  const body = await readJson(c)
  const name = v.required(body.name, 'اسم التصنيف', 150)
  if (await db.one(`SELECT 1 FROM categories WHERE name = $1`, [name])) throw conflict('التصنيف موجود مسبقاً', 'duplicate')
  const description = v.optional(body.description, 'الوصف', 500)
  const cat = await tx(async (t) => {
    const row = await t.one<{ id: string }>(`INSERT INTO categories (name, description) VALUES ($1, $2) RETURNING id`, [
      name,
      description,
    ])
    await audit(t, c, 'category.created', 'category', row!.id, { name })
    return { id: row!.id, name, description, procedureCount: 0 }
  })
  return c.json(cat)
})

adminRoutes.put('/categories/:id', requireQualityOrAdmin, async (c) => {
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  await tx(async (t) => {
    const cat = await t.one<{ name: string }>(`SELECT name FROM categories WHERE id = $1 FOR UPDATE`, [id])
    if (!cat) throw notFound()
    const name = v.required(body.name, 'اسم التصنيف', 150)
    if (await t.one(`SELECT 1 FROM categories WHERE name = $1 AND id <> $2`, [name, id]))
      throw conflict('التصنيف موجود مسبقاً', 'duplicate')
    const description = v.optional(body.description, 'الوصف', 500)
    await audit(t, c, 'category.updated', 'category', id, { before: cat.name, after: name })
    await t.exec(`UPDATE categories SET name = $2, description = $3 WHERE id = $1`, [id, name, description])
  })
  return c.body(null, 204)
})

adminRoutes.delete('/categories/:id', requireQualityOrAdmin, async (c) => {
  const id = v.routeId(c.req.param('id'))
  await tx(async (t) => {
    const cat = await t.one<{ name: string }>(`DELETE FROM categories WHERE id = $1 RETURNING name`, [id])
    if (!cat) throw notFound()
    await audit(t, c, 'category.deleted', 'category', id, { name: cat.name })
  })
  return c.body(null, 204)
})

// ---------------- الإعدادات والتدقيق ----------------

adminRoutes.get('/settings', requireAuth, async (c) => c.json(await getSettings(db)))

adminRoutes.put('/settings', requireAdmin, async (c) => {
  const body = await readJson(c)
  const org = v.required(body.orgName, 'اسم الجهة', 150)
  const levels = v.int(body.approvalLevels)
  if (levels !== 1 && levels !== 2) throw badRequest('مستويات الاعتماد إما 1 أو 2', 'validation')
  await tx(async (t) => {
    const before = await getSettings(t)
    await setSetting(t, ORG_NAME_KEY, org)
    await setSetting(t, APPROVAL_LEVELS_KEY, String(levels))
    await audit(t, c, 'settings.updated', 'settings', null, { before, after: { orgName: org, approvalLevels: levels } })
  })
  return c.json(await getSettings(db))
})

adminRoutes.get('/audit', requireQualityOrAdmin, async (c) => {
  const page = Math.max(1, v.intQuery(c.req.query('page'), 1))
  const pageSize = v.clamp(v.intQuery(c.req.query('pageSize'), 50), 1, 200)
  const action = c.req.query('action')?.trim()
  const entityType = c.req.query('entityType')?.trim()
  const entityId = c.req.query('entityId')?.trim()

  const p = new Params()
  const where: string[] = []
  if (action) {
    const a = p.add(action)
    where.push(`left(a.action, char_length(${a})) = ${a}`)
  }
  if (entityType) where.push(`a.entity_type = ${p.add(entityType)}`)
  if (entityId) where.push(`a.entity_id = ${p.add(entityId)}`)
  const cond = where.length ? `WHERE ${where.join(' AND ')}` : ''

  const total = (await db.one<{ total: number }>(`SELECT count(*)::int AS total FROM audit_logs a ${cond}`, p.values))!.total
  const rows = await db.many<Record<string, unknown>>(
    `SELECT a.id::text AS id, a.actor_name, a.action, a.entity_type, a.entity_id, a.details::text AS details, a.ip, a.created_at
     FROM audit_logs a ${cond}
     ORDER BY a.id DESC
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    p.values,
  )
  const items = rows.map((r) => ({ ...r, id: Number(r.id) }))
  return c.json({ items, total, page, pageSize })
})
