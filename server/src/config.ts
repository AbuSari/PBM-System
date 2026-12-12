/**
 * إعدادات الخادم من متغيرات البيئة (تُضبط في Netlify: Project configuration → Environment variables،
 * بنطاق Functions). لا توجد أسرار في المستودع.
 */
function env(name: string): string | undefined {
  const v = process.env[name]?.trim()
  return v ? v : undefined
}

function int(name: string, fallback: number): number {
  const v = env(name)
  const n = v === undefined ? NaN : Number(v)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

function list(name: string): string[] {
  return (env(name) ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

export const config = {
  /** رمز التهيئة لإنشاء أول مدير نظام. فارغ = التهيئة معطّلة. */
  setupToken: env('SETUP_TOKEN') ?? '',
  /** أصول إضافية مسموح لها بالطلبات المعدِّلة (أصل الموقع نفسه مسموح دائماً). */
  allowedOrigins: list('ALLOWED_ORIGINS'),
  /** الرابط العام للواجهة في روابط البريد؛ وإلا يُستخدم أصل الطلب. */
  publicUrl: (env('PUBLIC_URL') ?? '').replace(/\/+$/, ''),
  secureCookies: env('SECURE_COOKIES') !== 'false',
  sessionIdleMinutes: int('SESSION_IDLE_MINUTES', 30),
  sessionAbsoluteHours: int('SESSION_ABSOLUTE_HOURS', 12),
  maxFailedLogins: int('MAX_FAILED_LOGINS', 5),
  lockoutMinutes: int('LOCKOUT_MINUTES', 15),
  /** محاولات الدخول/التهيئة/تغيير كلمة المرور لكل عنوان في الدقيقة. */
  authRateLimitPerMinute: int('AUTH_RATE_LIMIT_PER_MINUTE', 10),
  /** 4 ميجابايت: حدّ حمولة الدوال 6 ميجابايت، والملفات الثنائية تُرمَّز Base64 (+33%). */
  maxAttachmentBytes: int('MAX_ATTACHMENT_BYTES', 4 * 1024 * 1024),
  /** كلفة scrypt (2^N). 17 هي توصية OWASP؛ الاختبارات تخفّضها للسرعة. */
  scryptLogN: int('PASSWORD_SCRYPT_LOG_N', 17),
  resendApiKey: env('RESEND_API_KEY') ?? '',
  mailFrom: env('MAIL_FROM') ?? '',
}
