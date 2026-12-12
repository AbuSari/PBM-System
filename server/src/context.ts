import type { Context } from 'hono'
import { AppUser } from './auth/permissions'
import { badJson, unauthenticated } from './errors'
import type { Body } from './validate'

/** ما تمرّره دالة Netlify (أو خادم التطوير) لكل طلب. */
export interface Bindings {
  ip?: string
  waitUntil?: (promise: Promise<unknown>) => void
}

export interface Variables {
  user?: AppUser
  sessionId?: string
}

export type AppEnv = { Bindings: Bindings; Variables: Variables }
export type Ctx = Context<AppEnv>

export function currentUser(c: Ctx): AppUser {
  const user = c.get('user')
  if (!user) throw unauthenticated()
  return user
}

export function clientIp(c: Ctx): string | null {
  const ip = c.env?.ip
  return ip && ip.length <= 64 ? ip : null
}

/** يشغّل عملاً بعد إرسال الرد (البريد مثلاً) دون أن يُفشل الطلب. */
export function runAfterResponse(c: Ctx, work: Promise<unknown>) {
  const safe = work.catch((err) => console.warn('background task failed:', err instanceof Error ? err.message : err))
  c.env?.waitUntil?.(safe)
}

/** جسم JSON كائناً؛ الجسم الفارغ = {}. */
export async function readJson(c: Ctx): Promise<Body> {
  const text = await c.req.text()
  if (!text.trim()) return {}
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw badJson()
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw badJson()
  return data as Body
}

/** أصل الموقع كما يراه المتصفح (لروابط البريد وفحص Origin). */
export function requestOrigin(c: Ctx): string {
  return new URL(c.req.url).origin
}
