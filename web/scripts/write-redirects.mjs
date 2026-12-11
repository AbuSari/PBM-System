// يكتب ملف _redirects في dist بعد البناء:
// 1) /api/* يُمرَّر (proxy) إلى خادم ASP.NET Core، فتبقى الكوكيز من نفس النطاق ولا نحتاج CORS.
// 2) بقية المسارات تعود إلى index.html (تطبيق صفحة واحدة).
// رابط الخادم يُقرأ من متغير البيئة PBM_API_ORIGIN في إعدادات Netlify.
import { writeFileSync } from 'node:fs'

const origin = (process.env.PBM_API_ORIGIN ?? '').trim().replace(/\/+$/, '')
if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) {
  if (process.env.NETLIFY === 'true') {
    console.error('PBM_API_ORIGIN غير مضبوط أو غير صالح. اضبطه في إعدادات Netlify، مثل https://pbm-api.onrender.com')
    process.exit(1)
  }
  console.warn('تنبيه: PBM_API_ORIGIN غير مضبوط؛ لن يُكتب توجيه /api (مقبول في البناء المحلي فقط).')
}

const lines = []
if (origin) lines.push(`/api/*  ${origin}/api/:splat  200!`)
lines.push('/*  /index.html  200')
writeFileSync(new URL('../dist/_redirects', import.meta.url), lines.join('\n') + '\n')
console.log('كُتب dist/_redirects')
