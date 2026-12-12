import { describe, expect, it } from 'vitest'
import { admin, Client, createDepartment, createUser, expectError, ok } from './helpers'

/** الوضع الافتراضي: مستوى اعتماد واحد (قاعدة منفصلة عن اختبارات المستويين). */

const rowVersion = async (client: Client, vid: string) => ok(await client.get(`/api/versions/${vid}`)).rowVersion as number

/** ينشئ إجراءً مكتملاً ويرسله، ويعيد معرّف الإصدار وحالته بعد الإرسال. */
async function createAndSubmit(author: Client, dept: string) {
  const created = ok(await author.post('/api/procedures', { title: 'إجراء', departmentId: dept }))
  const vid = created.versionId as string
  ok(
    await author.put(`/api/versions/${vid}`, {
      rowVersion: await rowVersion(author, vid),
      title: 'إجراء',
      purpose: 'غرض',
      scope: 'نطاق',
      steps: [{ title: 'خطوة' }],
    }),
  )
  const res = ok(await author.post(`/api/versions/${vid}/submit`, {}))
  return { pid: created.id as string, vid, status: res.status as string }
}

const approve = (client: Client, vid: string, rv: number) =>
  client.post(`/api/versions/${vid}/approve`, { decision: 'approve', rowVersion: rv })

describe('single-level approval (default)', () => {
  it('one level is the default and skips review', async () => {
    const me = ok(await (await admin()).get('/api/auth/me'))
    expect(me.settings.approvalLevels).toBe(1)

    const dept = await createDepartment()
    const { client: author } = await createUser(['author'], dept)
    const { status } = await createAndSubmit(author, dept)
    expect(status).toBe('pending_approval')
  })

  it('department manager approves own department and publishes', async () => {
    const dept = await createDepartment()
    const { client: author } = await createUser(['author'], dept)
    const { client: manager } = await createUser(['reviewer'], dept, 'مدير الإدارة')
    const { pid, vid } = await createAndSubmit(author, dept)

    const dashboard = ok(await manager.get('/api/dashboard'))
    expect(
      dashboard.tasks.some((t: { versionId: string; action: string }) => t.versionId === vid && t.action === 'approve'),
    ).toBe(true)
    // المدير تلقى تنبيه الاعتماد.
    const notes = ok(await manager.get('/api/notifications'))
    expect(notes.items.some((n: { link: string }) => n.link === `/versions/${vid}`)).toBe(true)

    const version = ok(await manager.get(`/api/versions/${vid}`))
    expect(version.permissions.canApprove).toBe(true)
    expect(version.permissions.canReview).toBe(false)

    ok(await approve(manager, vid, await rowVersion(manager, vid)))
    const procedure = ok(await author.get(`/api/procedures/${pid}`))
    expect(procedure.status).toBe('published')
  })

  it('other department manager cannot approve', async () => {
    const dept = await createDepartment()
    const otherDept = await createDepartment()
    const { client: author } = await createUser(['author'], dept)
    const { client: otherManager } = await createUser(['reviewer'], otherDept)
    const { vid } = await createAndSubmit(author, dept)

    // لا يرى مسودات إدارة أخرى أصلاً.
    expectError(await approve(otherManager, vid, await rowVersion(author, vid)), 404)
    const dashboard = ok(await otherManager.get('/api/dashboard'))
    expect(dashboard.tasks.some((t: { versionId: string }) => t.versionId === vid)).toBe(false)
  })

  it('manager cannot approve own version but quality can', async () => {
    const dept = await createDepartment()
    const { client: manager } = await createUser(['author', 'reviewer'], dept, 'مدير يكتب')
    const { client: quality } = await createUser(['quality'], null, 'جودة')
    const { vid } = await createAndSubmit(manager, dept)

    expectError(await approve(manager, vid, await rowVersion(manager, vid)), 403)
    ok(await approve(quality, vid, await rowVersion(quality, vid)))
  })

  it('dashboard stats and recently published', async () => {
    const dept = await createDepartment()
    const { client: author } = await createUser(['author'], dept)
    const { client: quality } = await createUser(['quality'])
    const { vid } = await createAndSubmit(author, dept)
    ok(await approve(quality, vid, await rowVersion(quality, vid)))

    const dash = ok(await author.get('/api/dashboard'))
    expect(dash.stats.published).toBeGreaterThanOrEqual(1)
    expect(dash.recentlyPublished.some((r: { versionId: string }) => r.versionId === vid)).toBe(true)
    expect(Array.isArray(dash.myWork)).toBe(true)
    expect(Array.isArray(dash.dueForReview)).toBe(true)
  })
})
