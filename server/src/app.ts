import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { config } from './config'
import { requestOrigin, type AppEnv } from './context'
import { ApiError, forbidden } from './errors'
import { loadSession } from './auth/session'
import { adminRoutes } from './routes/admin'
import { authRoutes, setupRoutes } from './routes/auth'
import { formRoutes } from './routes/forms'
import { homeRoutes } from './routes/home'
import { procedureRoutes } from './routes/procedures'
import { productRoutes } from './routes/products'
import { attachmentRoutes, versionRoutes } from './routes/versions'

/** تطبيق الـ API كاملاً تحت /api. تشغّله دالة Netlify، وخادم التطوير، والاختبارات. */
export const app = new Hono<AppEnv>({ strict: false })

const json = (status: number, error: string, code?: string) =>
  new Response(JSON.stringify({ error, code: code ?? null }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })

app.onError((err) => {
  if (err instanceof ApiError) return json(err.status, err.message, err.code)
  if (err instanceof HTTPException) return json(err.status, 'الطلب غير صالح', 'bad_request')
  const pg = err as { code?: string }
  switch (pg.code) {
    case '23505':
      return json(409, 'القيمة مستخدمة مسبقاً', 'duplicate')
    case '23503':
      return json(409, 'لا يمكن الحذف لارتباطه بعناصر أخرى', 'in_use')
    case '40001':
    case '40P01':
      return json(409, 'عدّل مستخدم آخر هذا العنصر قبلك؛ حدّث الصفحة ثم أعد المحاولة', 'concurrency')
  }
  console.error('Unhandled error:', err)
  return json(500, 'حدث خطأ غير متوقع، حاول مرة أخرى', 'server_error')
})

app.notFound(() => json(404, 'المسار غير موجود', '404'))

// ترويسات أمان عامة: الردود بيانات خاصة لا تُخزَّن مؤقتاً.
app.use('*', async (c, next) => {
  await next()
  const h = c.res.headers
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('Referrer-Policy', 'no-referrer')
  h.set('X-Frame-Options', 'DENY')
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store')
})

/**
 * حماية CSRF للطلبات المعدِّلة: ترويسة مخصّصة إلزامية (لا يمكن إرسالها من موقع آخر دون CORS)
 * + ترويسة Origin إن وُجدت يجب أن تكون أصل الموقع نفسه أو من الأصول المسموح بها.
 */
app.use('*', async (c, next) => {
  const method = c.req.method
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    if (c.req.header('x-pbm-csrf') !== '1') throw forbidden('طلب مرفوض: ترويسة الحماية مفقودة')
    const origin = c.req.header('origin')?.replace(/\/+$/, '')
    if (origin && origin.toLowerCase() !== requestOrigin(c).toLowerCase() &&
        !config.allowedOrigins.some((o) => o.toLowerCase() === origin.toLowerCase()))
      throw forbidden('طلب مرفوض: مصدر غير مسموح')
  }
  await next()
})

app.use('*', loadSession)

// من عليه تغيير كلمة المرور لا يصل إلا لمسارات الحساب.
app.use('*', async (c, next) => {
  const path = c.req.path
  if (c.get('user')?.mustChangePassword && !(path === '/api/auth' || path.startsWith('/api/auth/')))
    throw new ApiError(403, 'يجب تغيير كلمة المرور قبل المتابعة', 'must_change_password')
  await next()
})

app.route('/api/auth', authRoutes)
app.route('/api/setup', setupRoutes)
app.route('/api', adminRoutes)
app.route('/api/procedures', procedureRoutes)
app.route('/api/versions', versionRoutes)
app.route('/api/attachments', attachmentRoutes)
app.route('/api/products', productRoutes)
app.route('/api/forms', formRoutes)
app.route('/api', homeRoutes)
