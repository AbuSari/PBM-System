import type { MiddlewareHandler } from 'hono'
import { Roles } from './auth/permissions'
import type { AppEnv } from './context'
import { forbidden, unauthenticated } from './errors'

/** يتطلب تسجيل الدخول. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) throw unauthenticated()
  await next()
}

/** يتطلب أحد الأدوار المذكورة (بعد تسجيل الدخول). */
export const requireRole =
  (...roles: string[]): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const user = c.get('user')
    if (!user) throw unauthenticated()
    if (!roles.some((r) => user.has(r))) throw forbidden()
    await next()
  }

export const requireAdmin = requireRole(Roles.Admin)
export const requireQualityOrAdmin = requireRole(Roles.Admin, Roles.Quality)
