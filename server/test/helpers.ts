import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { app } from '../src/app'

export const SETUP_TOKEN = 'test-setup-token'
export const ADMIN_EMAIL = 'admin@test.local'
export const ADMIN_PASSWORD = 'Admin-Pass-123'

export interface Res {
  status: number
  headers: Headers
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any
  bytes: Uint8Array
}

/** عميل HTTP يحفظ كوكي الجلسة ويرسل ترويسة الحماية، ويستدعي تطبيق Hono مباشرة. */
export class Client {
  private cookie: string | null = null

  constructor(private readonly headers: Record<string, string> = { 'X-PBM-CSRF': '1' }) {}

  async send(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res> {
    const headers: Record<string, string> = { ...this.headers, ...extra }
    let payload: BodyInit | undefined
    if (body instanceof FormData) payload = body
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    if (this.cookie) headers.Cookie = `pbm_session=${this.cookie}`
    const res = await app.fetch(new Request(`http://localhost${path}`, { method, headers, body: payload }), {
      ip: '127.0.0.1',
    })
    for (const set of res.headers.getSetCookie()) {
      const m = /^pbm_session=([^;]*)/.exec(set)
      if (m) this.cookie = m[1] && !/Max-Age=0/i.test(set) ? m[1] : null
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    const text = new TextDecoder().decode(bytes)
    let parsed: unknown = undefined
    if ((res.headers.get('content-type') ?? '').includes('json') && text) parsed = JSON.parse(text)
    return { status: res.status, headers: res.headers, body: parsed, bytes }
  }

  get = (path: string) => this.send('GET', path)
  post = (path: string, body?: unknown, extra?: Record<string, string>) => this.send('POST', path, body, extra)
  put = (path: string, body?: unknown) => this.send('PUT', path, body)
  delete = (path: string) => this.send('DELETE', path)
}

/** يتحقق من نجاح الطلب ويعيد جسمه، مع رسالة واضحة عند الفشل. */
export function ok(res: Res) {
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}: ${JSON.stringify(res.body)}`)
  return res.body
}

export function expectError(res: Res, status: number, code?: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(status)
  if (code) expect(res.body?.code).toBe(code)
}

let adminClient: Client | undefined

/** مدير النظام (يُنشأ بالتهيئة الأولى مرة لكل ملف). */
export async function admin(): Promise<Client> {
  if (!adminClient) {
    const c = new Client()
    ok(
      await c.post('/api/setup', {
        token: SETUP_TOKEN,
        orgName: 'جهة الاختبار',
        name: 'مدير النظام',
        email: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
      }),
    )
    adminClient = c
  }
  return adminClient
}

export function randomPrefix(): string {
  return Array.from({ length: 5 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('')
}

export async function createDepartment(name?: string): Promise<string> {
  const a = await admin()
  const res = ok(
    await a.post('/api/departments', { name: name ?? 'إدارة ' + randomUUID().slice(0, 6), codePrefix: randomPrefix() }),
  )
  return res.id
}

/** ينشئ مستخدماً (المدير) ثم يسجّل دخوله ويغيّر كلمة المرور المؤقتة. */
export async function createUser(
  roles: string[],
  departmentId?: string | null,
  name?: string,
): Promise<{ client: Client; id: string; email: string }> {
  const a = await admin()
  const email = `u${randomUUID().replace(/-/g, '')}@test.local`
  const temp = 'Temp-Pass-123'
  const created = ok(
    await a.post('/api/users', { name: name ?? 'مستخدم ' + roles.join('/'), email, departmentId, roles, password: temp }),
  )
  const client = new Client()
  ok(await client.post('/api/auth/login', { email, password: temp }))
  ok(await client.post('/api/auth/change-password', { currentPassword: temp, newPassword: 'Real-Pass-456' }))
  return { client, id: created.id, email }
}
