import { serve } from '@hono/node-server'
import { migrate } from './migrate'

/**
 * خادم التطوير المحلي للـ API على المنفذ 8788 (Vite يمرّر له /api).
 * يستخدم PostgreSQL محلياً عبر DATABASE_URL ويطبّق الترحيلات عند التشغيل.
 */
process.env.DATABASE_URL ??= 'postgres://postgres:devpass@localhost:5432/pbm_dev'
process.env.SETUP_TOKEN ??= 'dev-setup-token'
process.env.SECURE_COOKIES ??= 'false'
process.env.AUTH_RATE_LIMIT_PER_MINUTE ??= '200'
process.env.PUBLIC_URL ??= 'http://localhost:5173'
// Vite يمرّر الطلبات بمضيف الخادم، فأصل الواجهة يُسمح به صراحة.
process.env.ALLOWED_ORIGINS ??= 'http://localhost:5173'

await migrate(process.env.DATABASE_URL)
const { app } = await import('../src/app')

const port = Number(process.env.PORT ?? 8788)
serve(
  {
    port,
    fetch: (req, env: { incoming?: { socket?: { remoteAddress?: string } } }) =>
      app.fetch(req, { ip: env.incoming?.socket?.remoteAddress }),
  },
  () => console.log(`PBM API: http://localhost:${port}/api/health`),
)
