import type { MiddlewareHandler } from 'hono'
import { config } from '../config'
import { clientIp, type AppEnv } from '../context'
import { db } from '../db'
import { ApiError } from '../errors'

/**
 * حدّ صارم لتسجيل الدخول والتهيئة وتغيير كلمة المرور: نافذة دقيقة لكل عنوان.
 * يُحفظ العدّاد في قاعدة البيانات لأن نسخ الدوال لا تتشارك الذاكرة.
 */
export const authRateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const key = `auth:${clientIp(c) ?? 'unknown'}`
  const row = await db.one<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, date_trunc('minute', now()), 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = EXCLUDED.window_start THEN rate_limits.count + 1 ELSE 1 END,
       window_start = EXCLUDED.window_start
     RETURNING count`,
    [key],
  )
  if (Math.random() < 0.02) await db.exec(`DELETE FROM rate_limits WHERE window_start < now() - interval '10 minutes'`)
  if ((row?.count ?? 0) > config.authRateLimitPerMinute)
    throw new ApiError(429, 'طلبات كثيرة، انتظر قليلاً ثم حاول مرة أخرى', '429')
  await next()
}
