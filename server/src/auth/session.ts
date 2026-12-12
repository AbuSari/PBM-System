import { createHash, randomBytes } from 'node:crypto'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { MiddlewareHandler } from 'hono'
import { config } from '../config'
import { clientIp, type AppEnv, type Ctx } from '../context'
import { db, type Db } from '../db'
import { AppUser } from './permissions'

/** جلسات مخزّنة في قاعدة البيانات: الكوكي يحمل رمزاً عشوائياً، والقاعدة تحفظ بصمته فقط. */

export const COOKIE_NAME = 'pbm_session'

export const hashToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex')

const cookieOptions = () => ({
  httpOnly: true,
  secure: config.secureCookies,
  sameSite: 'Lax' as const,
  path: '/api',
})

export async function createSession(c: Ctx, userId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  const now = new Date()
  const expires = new Date(now.getTime() + config.sessionAbsoluteHours * 3600_000)
  const ua = (c.req.header('user-agent') ?? '').slice(0, 300)
  await db.exec(
    `INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, $3, $4, $5, $6)`,
    [hashToken(token), userId, now, expires, clientIp(c), ua],
  )
  // تنظيف الجلسات المنتهية من حين لآخر.
  if (Math.random() < 0.05) await db.exec(`DELETE FROM sessions WHERE expires_at < now()`)
  setCookie(c, COOKIE_NAME, token, { ...cookieOptions(), expires })
}

export async function revokeCurrent(c: Ctx): Promise<void> {
  const id = c.get('sessionId')
  if (id) await db.exec(`DELETE FROM sessions WHERE id = $1`, [id])
  deleteCookie(c, COOKIE_NAME, cookieOptions())
}

export function revokeAll(q: Db, userId: string, exceptSessionId?: string | null): Promise<number> {
  return q.exec(`DELETE FROM sessions WHERE user_id = $1 AND ($2::text IS NULL OR id <> $2)`, [
    userId,
    exceptSessionId ?? null,
  ])
}

interface SessionRow {
  sessionId: string
  lastSeenAt: Date
  expiresAt: Date
  userId: string
  name: string
  email: string
  departmentId: string | null
  isActive: boolean
  mustChangePassword: boolean
  roles: string[]
}

/** يقرأ الجلسة من الكوكي (إن وُجدت) ويضع المستخدم في السياق. لا يرفض الطلب بنفسه. */
export const loadSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, COOKIE_NAME)
  if (token && token.length <= 200) {
    const id = hashToken(token)
    const s = await db.one<SessionRow>(
      `SELECT s.id AS session_id, s.last_seen_at, s.expires_at,
              u.id AS user_id, u.name, u.email, u.department_id, u.is_active, u.must_change_password,
              COALESCE((SELECT array_agg(r.role::text) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = $1`,
      [id],
    )
    if (s) {
      const now = Date.now()
      const idle = now - s.lastSeenAt.getTime() > config.sessionIdleMinutes * 60_000
      if (now >= s.expiresAt.getTime() || idle || !s.isActive) {
        await db.exec(`DELETE FROM sessions WHERE id = $1`, [id])
      } else {
        // تحديث وقت آخر نشاط مرة كل دقيقة على الأكثر لتقليل الكتابة.
        if (now - s.lastSeenAt.getTime() > 60_000)
          await db.exec(`UPDATE sessions SET last_seen_at = now() WHERE id = $1`, [id])
        c.set('sessionId', id)
        c.set(
          'user',
          new AppUser(s.userId, s.name, s.email, s.departmentId, new Set(s.roles), s.mustChangePassword),
        )
      }
    }
  }
  await next()
}
