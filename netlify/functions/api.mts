import type { Config, Context } from '@netlify/functions'
import { app } from '../../server/src/app'

/** دالة Netlify واحدة تخدم كل مسارات /api/* عبر تطبيق Hono. */
export default (req: Request, context: Context) =>
  app.fetch(req, {
    ip: context.ip,
    waitUntil: (promise: Promise<unknown>) => context.waitUntil(promise),
  })

export const config: Config = {
  path: '/api/*',
}
