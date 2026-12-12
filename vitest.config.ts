import { defineConfig } from 'vitest/config'

// كل ملف اختبار يعمل على قاعدة PostgreSQL مؤقتة خاصة به (نسخة من قالب مُرحَّل) وتُحذف بعد التشغيل.
// الاتصال الأساسي من PBM_TEST_PG، وإلا PostgreSQL المحلي.
process.env.PBM_TEST_PG ??= 'postgres://postgres:devpass@localhost:5432'
process.env.PBM_TEST_RUN ??= `pbm_test_${process.pid}`

export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts'],
    globalSetup: ['server/test/globalSetup.ts'],
    setupFiles: ['server/test/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      PBM_TEST_PG: process.env.PBM_TEST_PG,
      PBM_TEST_RUN: process.env.PBM_TEST_RUN,
      SETUP_TOKEN: 'test-setup-token',
      ALLOWED_ORIGINS: 'http://localhost:5173',
      PUBLIC_URL: 'http://localhost:5173',
      SECURE_COOKIES: 'false',
      AUTH_RATE_LIMIT_PER_MINUTE: '10000',
      PASSWORD_SCRYPT_LOG_N: '10',
      RESEND_API_KEY: '',
    },
  },
})
