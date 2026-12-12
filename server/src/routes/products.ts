import { Hono } from 'hono'
import { currentUser, readJson, type AppEnv } from '../context'
import { db, tx, type Db } from '../db'
import { badRequest, conflict, notFound } from '../errors'
import { requireAuth, requireQualityOrAdmin } from '../guards'
import { audit } from '../services/audit'
import * as v from '../validate'

/** سجل منتجات الجهة: يُختار منه المنتج في النماذج الإلكترونية. يديره مدير النظام والجودة. */
export const productRoutes = new Hono<AppEnv>({ strict: false })
productRoutes.use('*', requireAuth)

const PRODUCT_SELECT = `
  SELECT p.id, p.code, p.name, p.description, p.department_id, d.name AS department_name, p.is_active,
         (SELECT count(*)::int FROM form_records r WHERE r.product_id = p.id) AS record_count, p.created_at, p.updated_at
  FROM products p LEFT JOIN departments d ON d.id = p.department_id`

const CODE = /^[A-Z0-9][A-Z0-9._-]{0,29}$/

async function parseProduct(q: Db, body: v.Body, selfId: string | null) {
  const name = v.required(body.name, 'اسم المنتج', 200)
  const rawCode = v.optional(body.code, 'رمز المنتج', 30).toUpperCase()
  const code = rawCode.length > 0 ? rawCode : null
  if (code && !CODE.test(code))
    throw badRequest('رمز المنتج حروف إنجليزية وأرقام وشرطات فقط، مثل PRD-01', 'validation')
  const description = v.optional(body.description, 'الوصف', 1000)
  const departmentId = v.uuidOrNull(body.departmentId)
  if (departmentId && !(await q.one(`SELECT 1 FROM departments WHERE id = $1`, [departmentId])))
    throw badRequest('الإدارة غير موجودة', 'validation')
  if (await q.one(`SELECT 1 FROM products WHERE name = $1 AND ($2::uuid IS NULL OR id <> $2)`, [name, selfId]))
    throw conflict('يوجد منتج بنفس الاسم', 'duplicate')
  if (code && (await q.one(`SELECT 1 FROM products WHERE code = $1 AND ($2::uuid IS NULL OR id <> $2)`, [code, selfId])))
    throw conflict('رمز المنتج مستخدم لمنتج آخر', 'duplicate')
  if (body.isActive !== undefined && typeof body.isActive !== 'boolean') throw badRequest('صيغة البيانات غير صالحة', 'bad_json')
  return { name, code, description, departmentId, isActive: body.isActive !== false }
}

/** المنتجات النشطة للجميع؛ all=true يعرض غير النشطة أيضاً لمن يدير السجل. */
productRoutes.get('/', async (c) => {
  const me = currentUser(c)
  const all = c.req.query('all') === 'true' && (me.isAdmin || me.isQuality)
  return c.json(await db.many(`${PRODUCT_SELECT}${all ? '' : ' WHERE p.is_active'} ORDER BY p.name`))
})

productRoutes.post('/', requireQualityOrAdmin, async (c) => {
  const body = await readJson(c)
  const id = await tx(async (t) => {
    const p = await parseProduct(t, body, null)
    const row = await t.one<{ id: string }>(
      `INSERT INTO products (code, name, description, department_id, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [p.code, p.name, p.description, p.departmentId, p.isActive],
    )
    await audit(t, c, 'product.created', 'product', row!.id, { name: p.name, code: p.code })
    return row!.id
  })
  return c.json(await db.one(`${PRODUCT_SELECT} WHERE p.id = $1`, [id]))
})

productRoutes.put('/:id', requireQualityOrAdmin, async (c) => {
  const id = v.routeId(c.req.param('id'))
  const body = await readJson(c)
  await tx(async (t) => {
    const before = await t.one<Record<string, unknown>>(
      `SELECT code, name, description, department_id, is_active FROM products WHERE id = $1 FOR UPDATE`,
      [id],
    )
    if (!before) throw notFound('المنتج غير موجود')
    const p = await parseProduct(t, body, id)
    await t.exec(
      `UPDATE products SET code = $2, name = $3, description = $4, department_id = $5, is_active = $6, updated_at = now()
       WHERE id = $1`,
      [id, p.code, p.name, p.description, p.departmentId, p.isActive],
    )
    await audit(t, c, 'product.updated', 'product', id, { before, after: p })
  })
  return c.json(await db.one(`${PRODUCT_SELECT} WHERE p.id = $1`, [id]))
})

productRoutes.delete('/:id', requireQualityOrAdmin, async (c) => {
  const id = v.routeId(c.req.param('id'))
  await tx(async (t) => {
    const p = await t.one<{ name: string }>(`SELECT name FROM products WHERE id = $1 FOR UPDATE`, [id])
    if (!p) throw notFound('المنتج غير موجود')
    if (await t.one(`SELECT 1 FROM form_records WHERE product_id = $1 LIMIT 1`, [id]))
      throw conflict('لا يمكن حذف منتج مرتبط بنماذج؛ عطّله بدلاً من ذلك', 'in_use')
    await t.exec(`DELETE FROM products WHERE id = $1`, [id])
    await audit(t, c, 'product.deleted', 'product', id, { name: p.name })
  })
  return c.body(null, 204)
})
