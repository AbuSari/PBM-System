import { createHash, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { config } from '../config'
import { currentUser, readJson, type AppEnv } from '../context'
import { db, tx, type Db } from '../db'
import { ApiError, badRequest, conflict, forbidden, notFound, unauthenticated } from '../errors'
import { requireAuth } from '../guards'
import { hashPassword, verifyDummy, verifyPassword } from '../auth/password'
import { Roles } from '../auth/permissions'
import { createSession, revokeAll, revokeCurrent } from '../auth/session'
import { audit } from '../services/audit'
import { authRateLimit } from '../services/rateLimit'
import { getSettings, ORG_NAME_KEY, setSetting } from '../services/settings'
import * as v from '../validate'

const INVALID_CREDENTIALS = 'البريد الإلكتروني أو كلمة المرور غير صحيحة'

export async function buildMe(q: Db, userId: string) {
  const u = await q.one<Record<string, unknown>>(
    `SELECT u.id, u.name, u.email, u.department_id, d.name AS department_name, u.job_title, u.must_change_password,
            COALESCE((SELECT array_agg(r.role::text ORDER BY r.role) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles
     FROM users u LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.id = $1`,
    [userId],
  )
  if (!u) throw unauthenticated()
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    departmentId: u.departmentId,
    departmentName: u.departmentName,
    jobTitle: u.jobTitle,
    roles: u.roles,
    mustChangePassword: u.mustChangePassword,
    settings: await getSettings(q),
  }
}

interface LoginUser {
  id: string
  name: string
  passwordHash: string
  isActive: boolean
  failedLogins: number
  lockedUntil: Date | null
}

export const authRoutes = new Hono<AppEnv>({ strict: false })

authRoutes.post('/login', authRateLimit, async (c) => {
  const body = await readJson(c)
  const email = (v.str(body.email) ?? '').trim().toLowerCase()
  const password = v.str(body.password) ?? ''
  if (email.length === 0 || password.length === 0 || email.length > 254 || password.length > 200)
    throw new ApiError(401, INVALID_CREDENTIALS, 'invalid_credentials')

  const user = await db.one<LoginUser>(
    `SELECT id, name, password_hash, is_active, failed_logins, locked_until FROM users WHERE email = $1`,
    [email],
  )
  if (!user || !user.isActive) {
    await verifyDummy(password)
    throw new ApiError(401, INVALID_CREDENTIALS, 'invalid_credentials')
  }

  const now = Date.now()
  if (user.lockedUntil && user.lockedUntil.getTime() > now) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - now) / 60_000)
    throw new ApiError(429, `تم إيقاف الدخول مؤقتاً بسبب محاولات فاشلة متكررة. حاول بعد ${minutes} دقيقة.`, 'locked')
  }

  const result = await verifyPassword(password, user.passwordHash)
  if (!result.ok) {
    await tx(async (t) => {
      // العدّ داخل قاعدة البيانات حتى لا تضيع محاولات متزامنة.
      const row = await t.one<{ failedLogins: number }>(
        `UPDATE users SET failed_logins = failed_logins + 1 WHERE id = $1 RETURNING failed_logins`,
        [user.id],
      )
      const locked = (row?.failedLogins ?? 0) >= config.maxFailedLogins
      if (locked)
        await t.exec(
          `UPDATE users SET failed_logins = 0, locked_until = now() + make_interval(mins => $2) WHERE id = $1`,
          [user.id, config.lockoutMinutes],
        )
      await audit(t, c, locked ? 'user.locked' : 'auth.login_failed', 'user', user.id, undefined, null)
    })
    throw new ApiError(401, INVALID_CREDENTIALS, 'invalid_credentials')
  }

  const newHash = result.rehash ? await hashPassword(password) : null
  await tx(async (t) => {
    await t.exec(
      `UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now(),
              password_hash = COALESCE($2, password_hash)
       WHERE id = $1`,
      [user.id, newHash],
    )
    await audit(t, c, 'auth.login', 'user', user.id, undefined, { id: user.id, name: user.name })
  })
  await createSession(c, user.id)
  return c.json(await buildMe(db, user.id))
})

authRoutes.post('/logout', async (c) => {
  await revokeCurrent(c)
  return c.body(null, 204)
})

authRoutes.get('/me', requireAuth, async (c) => c.json(await buildMe(db, currentUser(c).id)))

authRoutes.post('/change-password', requireAuth, authRateLimit, async (c) => {
  const me = currentUser(c)
  const body = await readJson(c)
  const current = v.str(body.currentPassword) ?? ''
  const row = await db.one<{ passwordHash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [me.id])
  if (!row || !(await verifyPassword(current, row.passwordHash)).ok)
    throw badRequest('كلمة المرور الحالية غير صحيحة', 'wrong_password')
  const newPassword = v.password(body.newPassword)
  if (newPassword === current) throw badRequest('كلمة المرور الجديدة يجب أن تختلف عن الحالية', 'same_password')

  const hash = await hashPassword(newPassword)
  await tx(async (t) => {
    await t.exec(
      `UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now() WHERE id = $1`,
      [me.id, hash],
    )
    await audit(t, c, 'auth.password_changed', 'user', me.id)
    // إنهاء الجلسات الأخرى عند تغيير كلمة المرور.
    await revokeAll(t, me.id, c.get('sessionId'))
  })
  return c.body(null, 204)
})

export const setupRoutes = new Hono<AppEnv>({ strict: false })

setupRoutes.get('/status', async (c) => {
  const row = await db.one<{ any: boolean }>(`SELECT EXISTS (SELECT 1 FROM users) AS any`)
  return c.json({ required: !row?.any, enabled: config.setupToken.length > 0 })
})

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest()

function requireSetupToken(token: unknown) {
  if (!config.setupToken) throw forbidden('التهيئة غير مفعّلة على الخادم')
  if (!timingSafeEqual(sha256(v.str(token) ?? ''), sha256(config.setupToken)))
    throw forbidden('رمز التهيئة غير صحيح')
}

/** إنشاء أول مدير نظام. يعمل مرة واحدة فقط، ويتطلب رمز التهيئة من متغيرات البيئة. */
setupRoutes.post('/', authRateLimit, async (c) => {
  const body = await readJson(c)
  requireSetupToken(body.token)

  const name = v.required(body.name, 'الاسم', 150)
  const email = v.email(body.email)
  const password = v.password(body.password)
  const orgName = v.optional(body.orgName, 'اسم الجهة', 150)
  const hash = await hashPassword(password)

  const userId = await tx(async (t) => {
    // قفل يمنع تنفيذ التهيئة مرتين بالتوازي.
    await t.exec(`SELECT pg_advisory_xact_lock(7340021)`)
    const exists = await t.one<{ any: boolean }>(`SELECT EXISTS (SELECT 1 FROM users) AS any`)
    if (exists?.any) throw conflict('تمت تهيئة النظام مسبقاً', 'already_setup')
    const user = await t.one<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, last_login_at) VALUES ($1, $2, $3, now()) RETURNING id`,
      [name, email, hash],
    )
    await t.exec(`INSERT INTO user_roles (user_id, role) VALUES ($1, $2)`, [user!.id, Roles.Admin])
    if (orgName.length > 0) await setSetting(t, ORG_NAME_KEY, orgName)
    await audit(t, c, 'system.setup', 'user', user!.id, undefined, { id: user!.id, name })
    return user!.id
  })

  await createSession(c, userId)
  return c.json(await buildMe(db, userId))
})

/**
 * استعادة حساب مدير نظام نُسيت كلمة مروره. يتطلب رمز التهيئة من متغيرات البيئة،
 * ويقتصر على حسابات مدير النظام. يُعيد تفعيل الحساب ويفك قفله، وينهي جلساته السابقة.
 */
setupRoutes.post('/recover', authRateLimit, async (c) => {
  const body = await readJson(c)
  requireSetupToken(body.token)

  const email = v.email(body.email)
  const password = v.password(body.password)
  const user = await db.one<{ id: string; name: string }>(
    `SELECT u.id, u.name FROM users u
     WHERE u.email = $1 AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = $2)`,
    [email, Roles.Admin],
  )
  if (!user) throw notFound('لا يوجد حساب مدير نظام بهذا البريد الإلكتروني')
  const hash = await hashPassword(password)

  await tx(async (t) => {
    await t.exec(
      `UPDATE users SET password_hash = $2, must_change_password = false, is_active = true, failed_logins = 0,
              locked_until = NULL, last_login_at = now(), updated_at = now()
       WHERE id = $1`,
      [user.id, hash],
    )
    await revokeAll(t, user.id)
    await audit(t, c, 'user.recovered', 'user', user.id, undefined, { id: user.id, name: user.name })
  })

  await createSession(c, user.id)
  return c.json(await buildMe(db, user.id))
})
