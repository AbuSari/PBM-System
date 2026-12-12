import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, ADMIN_PASSWORD, admin, Client, createUser, expectError, ok, SETUP_TOKEN } from './helpers'

describe('auth', () => {
  beforeAll(async () => {
    await admin()
  })

  it('setup runs only once', async () => {
    const client = new Client()
    const status = ok(await client.get('/api/setup/status'))
    expect(status.required).toBe(false)
    expect(status.enabled).toBe(true)

    const again = await client.post('/api/setup', {
      token: SETUP_TOKEN,
      name: 'x',
      email: 'other@test.local',
      password: 'Another-123',
    })
    expectError(again, 409, 'already_setup')
  })

  it('setup rejects wrong token', async () => {
    const res = await new Client().post('/api/setup', {
      token: 'wrong',
      name: 'x',
      email: 'x@test.local',
      password: 'Another-123',
    })
    expectError(res, 403)
  })

  it('admin recovery with setup token resets password and unlocks account', async () => {
    const a = await admin()
    const email = `rec${randomUUID().replace(/-/g, '')}@test.local`
    const created = ok(await a.post('/api/users', { name: 'مدير ثانٍ', email, roles: ['admin'], password: 'Temp-Pass-123' }))
    const oldSession = new Client()
    ok(await oldSession.post('/api/auth/login', { email, password: 'Temp-Pass-123' }))
    // تعطيل الحساب وقفله: الاستعادة تعيد تفعيله.
    ok(await a.put(`/api/users/${created.id}`, { name: 'مدير ثانٍ', email, roles: ['admin'], isActive: false }))

    const body = { token: SETUP_TOKEN, email: email.toUpperCase(), password: 'Recovered-Pass-1' }
    expectError(await new Client().post('/api/setup/recover', { ...body, token: 'wrong' }), 403)
    expectError(await new Client().post('/api/setup/recover', { ...body, password: 'short' }), 400, 'weak_password')

    const client = new Client()
    const me = ok(await client.post('/api/setup/recover', body))
    expect(me).toMatchObject({ id: created.id, roles: ['admin'], mustChangePassword: false })
    expect((await client.get('/api/users')).status).toBe(200)

    // الجلسات السابقة تنتهي، وكلمة المرور القديمة لا تعمل.
    expectError(await oldSession.get('/api/auth/me'), 401)
    expectError(await new Client().post('/api/auth/login', { email, password: 'Temp-Pass-123' }), 401, 'invalid_credentials')
    ok(await new Client().post('/api/auth/login', { email, password: 'Recovered-Pass-1' }))
  })

  it('admin recovery refuses non-admin accounts', async () => {
    const { email } = await createUser(['viewer'])
    const res = await new Client().post('/api/setup/recover', { token: SETUP_TOKEN, email, password: 'Recovered-Pass-1' })
    expectError(res, 404, 'not_found')
    // الحساب نفسه لم يتغيّر.
    ok(await new Client().post('/api/auth/login', { email, password: 'Real-Pass-456' }))
  })

  it('unauthenticated requests get 401', async () => {
    expectError(await new Client().get('/api/procedures'), 401, 'unauthenticated')
  })

  it('mutations require csrf header and allowed origin', async () => {
    const creds = { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }
    expectError(await new Client({}).post('/api/auth/login', creds), 403)
    expectError(await new Client().post('/api/auth/login', creds, { Origin: 'https://evil.example' }), 403)
    expect((await new Client().post('/api/auth/login', creds, { Origin: 'http://localhost:5173' })).status).toBe(200)
    // أصل الموقع نفسه مسموح دائماً.
    expect((await new Client().post('/api/auth/login', creds, { Origin: 'http://localhost' })).status).toBe(200)
  })

  it('wrong password locks account after five attempts', async () => {
    const a = await admin()
    const email = `lock${randomUUID().replace(/-/g, '')}@test.local`
    ok(await a.post('/api/users', { name: 'قفل', email, roles: ['viewer'], password: 'Temp-Pass-123' }))

    const client = new Client()
    for (let i = 0; i < 5; i++)
      expectError(await client.post('/api/auth/login', { email, password: 'wrong-password-1' }), 401, 'invalid_credentials')
    expectError(await client.post('/api/auth/login', { email, password: 'Temp-Pass-123' }), 429, 'locked')
  })

  it('new user must change password first', async () => {
    const a = await admin()
    const email = `mcp${randomUUID().replace(/-/g, '')}@test.local`
    ok(await a.post('/api/users', { name: 'جديد', email, roles: ['viewer'], password: 'Temp-Pass-123' }))

    const client = new Client()
    const me = ok(await client.post('/api/auth/login', { email, password: 'Temp-Pass-123' }))
    expect(me.mustChangePassword).toBe(true)

    expectError(await client.get('/api/procedures'), 403, 'must_change_password')
    expectError(
      await client.post('/api/auth/change-password', { currentPassword: 'Temp-Pass-123', newPassword: 'short' }),
      400,
      'weak_password',
    )
    ok(await client.post('/api/auth/change-password', { currentPassword: 'Temp-Pass-123', newPassword: 'Better-Pass-789' }))
    expect((await client.get('/api/procedures')).status).toBe(200)
  })

  it('logout ends session', async () => {
    const { client } = await createUser(['viewer'])
    expect((await client.get('/api/auth/me')).status).toBe(200)
    expect((await client.post('/api/auth/logout')).status).toBe(204)
    expectError(await client.get('/api/auth/me'), 401)
  })

  it('deactivated user loses session', async () => {
    const { client, id, email } = await createUser(['viewer'], null, 'سيُعطّل')
    const a = await admin()
    ok(await a.put(`/api/users/${id}`, { name: 'سيُعطّل', email, roles: ['viewer'], isActive: false }))
    expectError(await client.get('/api/auth/me'), 401)
  })

  it('admin cannot demote self', async () => {
    const a = await admin()
    const me = ok(await a.get('/api/auth/me'))
    const res = await a.put(`/api/users/${me.id}`, {
      name: 'مدير النظام',
      email: ADMIN_EMAIL,
      roles: ['viewer'],
      isActive: true,
    })
    expectError(res, 400, 'self_lockout')
  })

  it('non-admin cannot manage users', async () => {
    const { client } = await createUser(['quality'])
    expectError(await client.get('/api/users'), 403)
    expectError(await client.post('/api/departments', { name: 'x', codePrefix: 'XX' }), 403)
    // الجودة تدير التصنيفات.
    expect((await client.post('/api/categories', { name: 'تصنيف ' + randomUUID().slice(0, 5) })).status).toBe(200)
  })

  it('me returns roles and settings', async () => {
    const a = await admin()
    const me = ok(await a.get('/api/auth/me'))
    expect(me).toMatchObject({
      email: ADMIN_EMAIL,
      roles: ['admin'],
      mustChangePassword: false,
      settings: { orgName: 'جهة الاختبار', approvalLevels: 1 },
    })
  })

  it('unknown api path returns json 404', async () => {
    const res = await new Client().get('/api/nope')
    expectError(res, 404)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
