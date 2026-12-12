import { beforeAll, describe, expect, it } from 'vitest'
import { admin, Client, createDepartment, createUser, expectError, ok } from './helpers'

/** دورة المستويين: تُفعَّل في الإعدادات لأن الافتراضي مستوى واحد. */

interface Team {
  dept: string
  author: Client
  reviewer: Client
  approver: Client
  viewer: Client
}

async function newTeam(): Promise<Team> {
  const dept = await createDepartment()
  const { client: author } = await createUser(['author'], dept, 'محرر')
  const { client: reviewer } = await createUser(['reviewer'], dept, 'مراجع')
  const { client: approver } = await createUser(['approver'], null, 'معتمد')
  const { client: viewer } = await createUser(['viewer'], null, 'قارئ')
  return { dept, author, reviewer, approver, viewer }
}

async function createProcedure(client: Client, dept: string, title = 'إجراء صرف المستحقات') {
  const json = ok(await client.post('/api/procedures', { title, departmentId: dept }))
  return { pid: json.id as string, vid: json.versionId as string, code: json.code as string }
}

const getVersion = async (client: Client, vid: string) => ok(await client.get(`/api/versions/${vid}`))
const rowVersion = async (client: Client, vid: string) => (await getVersion(client, vid)).rowVersion as number

async function fillDraft(client: Client, vid: string, changeSummary?: string) {
  ok(
    await client.put(`/api/versions/${vid}`, {
      rowVersion: await rowVersion(client, vid),
      title: 'إجراء صرف المستحقات',
      purpose: 'تنظيم صرف المستحقات المالية للموظفين',
      scope: 'جميع إدارات الجهة',
      changeSummary,
      steps: [
        { title: 'استلام الطلب', description: 'يستلم الموظف المختص الطلب', responsible: 'أخصائي الموارد', duration: 'يوم', inputs: 'نموذج الطلب', outputs: '' },
        { title: 'التدقيق', description: '', responsible: 'المدقق', duration: '', inputs: '', outputs: 'طلب مدقق' },
      ],
    }),
  )
}

const decide = (client: Client, vid: string, stage: string, decision: string, rv: number, comment?: string) =>
  client.post(`/api/versions/${vid}/${stage}`, { decision, comment, rowVersion: rv })

async function publish(t: Team, vid: string, fill = true) {
  if (fill) await fillDraft(t.author, vid)
  ok(await t.author.post(`/api/versions/${vid}/submit`, {}))
  ok(await decide(t.reviewer, vid, 'review', 'approve', await rowVersion(t.reviewer, vid)))
  ok(await decide(t.approver, vid, 'approve', 'approve', await rowVersion(t.approver, vid)))
}

describe('two-level workflow', () => {
  beforeAll(async () => {
    const a = await admin()
    ok(await a.put('/api/settings', { orgName: 'جهة الاختبار', approvalLevels: 2 }))
  })

  it('full two-level lifecycle publishes procedure', async () => {
    const t = await newTeam()
    const { pid, vid, code } = await createProcedure(t.author, t.dept)
    expect(code).toMatch(/^[A-Z]{5}-PR-001$/)

    // القارئ لا يرى المسودة.
    expectError(await t.viewer.get(`/api/procedures/${pid}`), 404)

    // الإرسال قبل الإكمال مرفوض.
    expectError(await t.author.post(`/api/versions/${vid}/submit`, {}), 400, 'incomplete')

    await fillDraft(t.author, vid)
    ok(await t.author.post(`/api/versions/${vid}/submit`, {}))
    expect((await getVersion(t.author, vid)).status).toBe('in_review')

    // المراجع تلقى تنبيهاً.
    const notes = ok(await t.reviewer.get('/api/notifications'))
    expect(notes.unreadCount).toBeGreaterThanOrEqual(1)
    expect(notes.items[0].link).toBe(`/versions/${vid}`)

    // المحرر لا يراجع، ولا يُقبل الإرجاع بلا سبب.
    let rv = await rowVersion(t.reviewer, vid)
    expectError(await decide(t.author, vid, 'review', 'approve', rv), 403)
    expectError(await decide(t.reviewer, vid, 'review', 'reject', rv), 400, 'comment_required')

    // إرجاع ثم إعادة إرسال.
    ok(await decide(t.reviewer, vid, 'review', 'reject', rv, 'أضف المدة لكل خطوة'))
    expect((await getVersion(t.author, vid)).status).toBe('draft')
    ok(await t.author.post(`/api/versions/${vid}/submit`, {}))

    rv = await rowVersion(t.reviewer, vid)
    ok(await decide(t.reviewer, vid, 'review', 'approve', rv))

    // المعتمِد برمز إصدار قديم ← تعارض.
    expectError(await decide(t.approver, vid, 'approve', 'approve', rv), 409, 'concurrency')

    // لوحة المعتمِد تعرض المهمة.
    const dash = ok(await t.approver.get('/api/dashboard'))
    expect(dash.tasks.some((x: { versionId: string }) => x.versionId === vid)).toBe(true)

    rv = await rowVersion(t.approver, vid)
    ok(await decide(t.approver, vid, 'approve', 'approve', rv))

    const proc = ok(await t.viewer.get(`/api/procedures/${pid}`))
    expect(proc.status).toBe('published')
    expect(proc.currentVersionId).toBe(vid)
    expect(proc.nextReviewAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const history = (await getVersion(t.author, vid)).approvals
    expect(history).toHaveLength(5) // إرسال، إرجاع، إرسال، مراجعة، اعتماد

    // البحث النصي في محتوى الإصدار المنشور.
    const search = ok(await t.viewer.get('/api/procedures?q=' + encodeURIComponent('المستحقات المالية')))
    expect(search.items.some((x: { id: string }) => x.id === pid)).toBe(true)
    // والبحث في الخطوات.
    const byStepText = ok(await t.viewer.get('/api/procedures?q=' + encodeURIComponent('يستلم الموظف')))
    expect(byStepText.items.some((x: { id: string }) => x.id === pid)).toBe(true)
    const byStepTitle = ok(await t.viewer.get('/api/procedures?q=' + encodeURIComponent('التدقيق')))
    expect(byStepTitle.items.some((x: { id: string }) => x.id === pid)).toBe(true)
  })

  it('new draft from published supersedes on publish', async () => {
    const t = await newTeam()
    const { pid, vid: v1 } = await createProcedure(t.author, t.dept)
    await publish(t, v1)

    const v2 = ok(await t.author.post(`/api/procedures/${pid}/drafts`, {})).versionId as string
    const copy = await getVersion(t.author, v2)
    expect(copy.versionNo).toBe(2)
    expect(copy.steps).toHaveLength(2)

    // لا يُسمح بمسودتين في نفس الوقت.
    expectError(await t.author.post(`/api/procedures/${pid}/drafts`, {}), 409, 'working_exists')

    // الإصدار الثاني يتطلب ملخص التغيير.
    expectError(await t.author.post(`/api/versions/${v2}/submit`, {}), 400, 'incomplete')

    await fillDraft(t.author, v2, 'تحديث المدد الزمنية')
    await publish(t, v2, false)

    expect((await getVersion(t.viewer, v1)).status).toBe('superseded')
    const proc = ok(await t.viewer.get(`/api/procedures/${pid}`))
    expect(proc.currentVersionId).toBe(v2)
    expect(proc.versions).toHaveLength(2)
  })

  it('creator cannot approve own version', async () => {
    const dept = await createDepartment()
    const { client: quality } = await createUser(['quality'], null, 'جودة')
    const { vid } = await createProcedure(quality, dept)
    await fillDraft(quality, vid)
    ok(await quality.post(`/api/versions/${vid}/submit`, {}))
    const rv = await rowVersion(quality, vid)
    expectError(await decide(quality, vid, 'review', 'approve', rv), 403)
  })

  it('stale draft edit is rejected', async () => {
    const t = await newTeam()
    const { vid } = await createProcedure(t.author, t.dept)
    const rv = await rowVersion(t.author, vid)
    await fillDraft(t.author, vid)
    const res = await t.author.put(`/api/versions/${vid}`, { rowVersion: rv, title: 'قديم', steps: [] })
    expectError(res, 409, 'concurrency')
    // لم تُفقد الخطوات.
    expect((await getVersion(t.author, vid)).steps).toHaveLength(2)
  })

  it('department scope is enforced', async () => {
    const t = await newTeam()
    const otherDept = await createDepartment()
    expectError(await t.author.post('/api/procedures', { title: 'x', departmentId: otherDept }), 403)
    expectError(await t.viewer.post('/api/procedures', { title: 'x', departmentId: t.dept }), 403)

    // مراجع إدارة أخرى لا يرى المسودة.
    const { vid } = await createProcedure(t.author, t.dept)
    const { client: otherReviewer } = await createUser(['reviewer'], otherDept)
    expectError(await otherReviewer.get(`/api/versions/${vid}`), 404)
  })

  it('deleting only draft removes unpublished procedure', async () => {
    const t = await newTeam()
    const { pid, vid } = await createProcedure(t.author, t.dept)
    const res = ok(await t.author.delete(`/api/versions/${vid}`))
    expect(res.procedureDeleted).toBe(true)
    expectError(await (await admin()).get(`/api/procedures/${pid}`), 404)
  })

  it('withdraw returns to draft', async () => {
    const t = await newTeam()
    const { vid } = await createProcedure(t.author, t.dept)
    await fillDraft(t.author, vid)
    ok(await t.author.post(`/api/versions/${vid}/submit`, {}))
    ok(await t.author.post(`/api/versions/${vid}/withdraw`, {}))
    expect((await getVersion(t.author, vid)).status).toBe('draft')
  })

  it('archived procedure is hidden from viewers', async () => {
    const t = await newTeam()
    const a = await admin()
    const { pid, vid } = await createProcedure(t.author, t.dept)
    await publish(t, vid)
    expectError(await t.author.post(`/api/procedures/${pid}/archive`), 403)
    expect((await a.post(`/api/procedures/${pid}/archive`)).status).toBe(204)
    expectError(await t.viewer.get(`/api/procedures/${pid}`), 404)
    expect((await a.post(`/api/procedures/${pid}/restore`)).status).toBe(204)
    expect((await t.viewer.get(`/api/procedures/${pid}`)).status).toBe(200)
  })

  it('procedure list, update and periodic review', async () => {
    const t = await newTeam()
    const { pid, vid } = await createProcedure(t.author, t.dept)
    await publish(t, vid)

    const list = ok(await t.viewer.get(`/api/procedures?departmentId=${t.dept}`))
    expect(list.total).toBe(1)
    expect(list.items[0]).toMatchObject({ id: pid, status: 'published', currentVersionNo: 1, workingStatus: null })

    const proc = ok(await t.author.get(`/api/procedures/${pid}`))
    expect(proc.permissions).toMatchObject({ canEdit: true, canNewDraft: true, canConfirmReview: true })
    expect((await t.author.put(`/api/procedures/${pid}`, { categoryId: null, ownerId: proc.owner.id, reviewCycleMonths: 6 })).status).toBe(204)
    const updated = ok(await t.author.get(`/api/procedures/${pid}`))
    expect(updated.reviewCycleMonths).toBe(6)

    const confirmed = ok(await t.author.post(`/api/procedures/${pid}/confirm-review`))
    expect(confirmed.nextReviewAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const audit = ok(await (await admin()).get(`/api/audit?entityId=${pid}&pageSize=100`))
    const actions = audit.items.map((x: { action: string }) => x.action)
    expect(actions).toContain('version.published')
    expect(actions).toContain('procedure.review_confirmed')
    expect(typeof audit.items[0].id).toBe('number')
    expect(typeof audit.items[0].details).toBe('string')
  })
})
