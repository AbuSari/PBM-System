import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { admin, Client, createDepartment, createUser, expectError, ok } from './helpers'

/** النماذج الإلكترونية: السجل والرقم المرجعي والتوقيعات وسجل العمليات والصلاحيات. */

const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')

async function createProduct(extra: Record<string, unknown> = {}): Promise<string> {
  const a = await admin()
  return ok(await a.post('/api/products', { name: 'منتج ' + randomUUID().slice(0, 8), ...extra })).id
}

const get = async (client: Client, id: string) => ok(await client.get(`/api/forms/${id}`))

async function save(client: Client, id: string, data: unknown, extra: Record<string, unknown> = {}) {
  const f = await get(client, id)
  return client.put(`/api/forms/${id}`, {
    rowVersion: f.rowVersion,
    productId: f.product.id,
    departmentId: f.department.id,
    procedureId: f.procedure?.id ?? null,
    data,
    ...extra,
  })
}

async function submit(client: Client, id: string, assignees: Record<string, string>, comment?: string) {
  return client.post(`/api/forms/${id}/submit`, { rowVersion: (await get(client, id)).rowVersion, assignees, comment })
}

async function decide(client: Client, id: string, decision: 'approve' | 'return', comment = '') {
  return client.post(`/api/forms/${id}/decide`, { rowVersion: (await get(client, id)).rowVersion, decision, comment })
}

const REQUIREMENTS = {
  businessRef: 'BRD-12 الإصدار 1.0',
  solution: 'بوابة خدمات ذاتية للموظفين',
  requirements: [{ id: 'TR-01', description: 'وظيفي: تقديم الطلب إلكترونياً', acceptance: 'يُقبل عند إنشاء الطلب ورقمه' }],
}

/** معدّ ومراجع ومعتمِد في إدارة جديدة، مع نموذج متطلبات مكتمل جاهز للإرسال. */
async function requirementsScenario() {
  const dept = await createDepartment()
  const product = await createProduct()
  const preparer = await createUser(['viewer'], dept, 'محلل أعمال')
  const reviewer = await createUser(['viewer'], dept, 'مدير قسم التحليل')
  const approver = await createUser(['viewer'], null, 'صاحب الصلاحية')
  const created = ok(await preparer.client.post('/api/forms', { templateKey: 'requirements', productId: product, departmentId: dept }))
  ok(await save(preparer.client, created.id, REQUIREMENTS))
  return { dept, product, preparer, reviewer, approver, id: created.id as string, refNo: created.refNo as string }
}

describe('electronic forms', () => {
  it('lists the four templates with their stages', async () => {
    const { client } = await createUser(['viewer'])
    const templates = ok(await client.get('/api/forms/templates'))
    expect(templates.map((t: { key: string }) => t.key)).toEqual(['requirements', 'design', 'uat', 'handover'])
    const handover = templates.find((t: { key: string }) => t.key === 'handover')
    expect(handover.stages.map((s: { key: string }) => s.key)).toEqual(['operations', 'business', 'closure'])
  })

  it('product registry is managed by quality and admin', async () => {
    const quality = await createUser(['quality'])
    const viewer = await createUser(['viewer'])
    expectError(await viewer.client.post('/api/products', { name: 'منتج غير مسموح' }), 403)
    expectError(await quality.client.post('/api/products', { name: 'منتج', code: 'bad code!' }), 400, 'validation')

    const name = 'نظام ' + randomUUID().slice(0, 8)
    const created = ok(await quality.client.post('/api/products', { name, code: 'hr-portal-' + randomUUID().slice(0, 4) }))
    expect(created.code).toMatch(/^HR-PORTAL-/)
    expectError(await quality.client.post('/api/products', { name }), 409, 'duplicate')

    // المعطّل لا يظهر في القائمة العامة ولا يُختار لنموذج جديد.
    ok(await quality.client.put(`/api/products/${created.id}`, { name, code: created.code, isActive: false }))
    const list = ok(await viewer.client.get('/api/products'))
    expect(list.some((p: { id: string }) => p.id === created.id)).toBe(false)
    const all = ok(await quality.client.get('/api/products?all=true'))
    expect(all.some((p: { id: string }) => p.id === created.id)).toBe(true)
    const dept = await createDepartment()
    expectError(
      await viewer.client.post('/api/forms', { templateKey: 'design', productId: created.id, departmentId: dept }),
      400,
      'validation',
    )
    ok(await quality.client.delete(`/api/products/${created.id}`))
  })

  it('creates records with sequential reference numbers and the preparer identity', async () => {
    const dept = await createDepartment()
    const otherDept = await createDepartment()
    const product = await createProduct()
    const { client, id: userId } = await createUser(['viewer'], dept, 'مهندس حلول')

    expectError(await client.post('/api/forms', { templateKey: 'nope', productId: product, departmentId: dept }), 400)
    expectError(await client.post('/api/forms', { templateKey: 'design', departmentId: dept }), 400, 'validation')
    expectError(await client.post('/api/forms', { templateKey: 'design', productId: product }), 400, 'validation')

    const a = ok(await client.post('/api/forms', { templateKey: 'design', productId: product, departmentId: otherDept }))
    const b = ok(await client.post('/api/forms', { templateKey: 'design', productId: product, departmentId: otherDept }))
    const year = new Date().getUTCFullYear()
    expect(a.refNo).toMatch(new RegExp(`^DES-${year}-\\d{4}$`))
    expect(Number(b.refNo.slice(-4))).toBe(Number(a.refNo.slice(-4)) + 1)

    const f = await get(client, a.id)
    expect(f.status).toBe('draft')
    expect(f.createdBy).toEqual({ id: userId, name: 'مهندس حلول' })
    expect(f.creatorDepartment.id).toBe(dept)
    expect(f.department.id).toBe(otherDept)
    // الصفوف الثابتة لمجالات المراجعة جاهزة من البداية.
    expect(f.data.areas).toHaveLength(7)
    expect(f.events.map((e: { action: string }) => e.action)).toEqual(['created'])
  })

  it('saves drafts with content cleaned against the template', async () => {
    const dept = await createDepartment()
    const product = await createProduct()
    const { client } = await createUser(['viewer'], dept)
    const { id } = ok(await client.post('/api/forms', { templateKey: 'handover', productId: product, departmentId: dept }))

    expectError(await save(client, id, { checklist: [{ status: 'تم' }] }), 400, 'validation')
    expectError(await save(client, id, { supportStart: '2026-02-30' }), 400, 'validation')
    expectError(await save(client, id, { release: 5 }), 400, 'bad_json')

    ok(
      await save(client, id, {
        release: '  الإصدار 2.1  ',
        unknownField: 'يُسقط',
        checklist: [{ link: 'https://example.test/release', status: 'مكتمل', extra: 'x' }],
        supportStart: '2026-12-20',
      }),
    )
    const f = await get(client, id)
    expect(f.data.release).toBe('الإصدار 2.1')
    expect(f.data.unknownField).toBeUndefined()
    expect(f.data.checklist).toHaveLength(6)
    expect(f.data.checklist[0]).toEqual({ link: 'https://example.test/release', status: 'مكتمل', notes: '' })
    expect(f.data.supportStart).toBe('2026-12-20')

    // رمز تزامن قديم ← 409.
    const stale = f.rowVersion
    ok(await save(client, id, { ...f.data, release: 'الإصدار 2.2' }))
    expectError(
      await client.put(`/api/forms/${id}`, { rowVersion: stale, productId: product, departmentId: dept, data: f.data }),
      409,
      'concurrency',
    )

    // الجداول المفتوحة تُسقط الصفوف الفارغة.
    const { id: uatId } = ok(await client.post('/api/forms', { templateKey: 'uat', productId: product, departmentId: dept }))
    ok(await save(client, uatId, { cases: [{ caseRef: 'TC-1', status: 'ناجح' }, { caseRef: '', steps: '  ' }] }))
    expect((await get(client, uatId)).data.cases).toHaveLength(1)
  })

  it('submission requires complete content and valid assignees', async () => {
    const dept = await createDepartment()
    const product = await createProduct()
    const preparer = await createUser(['viewer'], dept)
    const approver = await createUser(['viewer'], dept)
    const inactive = await createUser(['viewer'], dept)
    const a = await admin()
    const inactiveUser = ok(await a.get('/api/users')).find((u: { id: string }) => u.id === inactive.id)
    ok(await a.put(`/api/users/${inactive.id}`, { ...inactiveUser, isActive: false }))

    const { id } = ok(await preparer.client.post('/api/forms', { templateKey: 'design', productId: product, departmentId: dept }))
    const incomplete = await submit(preparer.client, id, { approve: approver.id })
    expectError(incomplete, 400, 'incomplete')
    expect(incomplete.body.error).toContain('الأمن السيبراني')

    ok(await save(preparer.client, id, { areas: Array.from({ length: 7 }, (_, i) => ({ result: `مستوفى ${i + 1}` })) }))
    expectError(await submit(preparer.client, id, {}), 400, 'validation')
    expectError(await submit(preparer.client, id, { approve: preparer.id }), 400, 'validation')
    expectError(await submit(preparer.client, id, { approve: inactive.id }), 400, 'validation')
    // غير المعدّ لا يرسل.
    expectError(await submit(approver.client, id, { approve: approver.id }), 403)

    const res = ok(await submit(preparer.client, id, { approve: approver.id }, 'جاهز للاعتماد'))
    expect(res.status).toBe('in_progress')
    expect(res.approvalRef).toMatch(/^EA-[0-9A-HJKMNP-TV-Z]{10}$/)
    // لا تعديل بعد الإرسال.
    expectError(await save(preparer.client, id, {}), 409, 'invalid_state')
  })

  it('runs the requirements sign-off flow to approval with an operation log', async () => {
    const s = await requirementsScenario()
    ok(await submit(s.preparer.client, s.id, { review: s.reviewer.id, approve: s.approver.id }))

    // المعتمِد لا يوقّع قبل دوره، والمراجع يرى المهمة في لوحته وتنبيهاته.
    expectError(await decide(s.approver.client, s.id, 'approve'), 403)
    const board = ok(await s.reviewer.client.get('/api/dashboard'))
    expect(board.formTasks.some((t: { id: string; stage: string }) => t.id === s.id && t.stage === 'مراجعة')).toBe(true)
    expect(board.stats.myTasks).toBeGreaterThanOrEqual(1)
    const notes = ok(await s.reviewer.client.get('/api/notifications'))
    expect(notes.items.some((n: { link: string }) => n.link === `/forms/${s.id}`)).toBe(true)
    const tasks = ok(await s.reviewer.client.get('/api/forms?scope=tasks'))
    expect(tasks.items.map((r: { id: string }) => r.id)).toContain(s.id)

    const reviewed = ok(await decide(s.reviewer.client, s.id, 'approve', 'المتطلبات قابلة للتحقق'))
    expect(reviewed.status).toBe('in_progress')
    expect((await get(s.reviewer.client, s.id)).permissions.canDecide).toBe(false)
    expect((await get(s.approver.client, s.id)).permissions.canDecide).toBe(true)

    const approved = ok(await decide(s.approver.client, s.id, 'approve'))
    expect(approved.status).toBe('approved')

    const f = await get(s.preparer.client, s.id)
    expect(f.status).toBe('approved')
    expect(f.completedAt).toBeTruthy()
    expect(f.signoffs.map((x: { stageKey: string; decision: string }) => [x.stageKey, x.decision])).toEqual([
      ['prepare', 'submitted'],
      ['review', 'approved'],
      ['approve', 'approved'],
    ])
    const refs = f.signoffs.map((x: { approvalRef: string }) => x.approvalRef)
    expect(new Set(refs).size).toBe(3)
    expect(f.signoffs[1].signerName).toBe('مدير قسم التحليل')
    expect(f.signoffs[1].comment).toBe('المتطلبات قابلة للتحقق')
    expect(f.events.map((e: { action: string }) => e.action)).toEqual([
      'created',
      'updated',
      'submitted',
      'approved',
      'approved',
      'completed',
    ])
    expect(Object.values(f.permissions).every((x) => x === false)).toBe(true)

    // البحث بمرجع الموافقة الإلكترونية يعيد النموذج.
    const found = ok(await s.preparer.client.get(`/api/forms?q=${refs[2]}`))
    expect(found.items.map((r: { id: string }) => r.id)).toEqual([s.id])
    const auditRows = ok(await (await admin()).get(`/api/audit?entityType=form&entityId=${s.id}`))
    expect(auditRows.items.map((r: { action: string }) => r.action)).toContain('form.approved')
  })

  it('a return sends the form back and resubmission starts a new round', async () => {
    const s = await requirementsScenario()
    ok(await submit(s.preparer.client, s.id, { review: s.reviewer.id, approve: s.approver.id }))
    expectError(await decide(s.reviewer.client, s.id, 'return'), 400, 'comment_required')
    const returned = ok(await decide(s.reviewer.client, s.id, 'return', 'أضف متطلبات الأداء'))
    expect(returned.status).toBe('returned')

    let f = await get(s.preparer.client, s.id)
    expect(f.lastReturn.comment).toBe('أضف متطلبات الأداء')
    expect(f.permissions.canEdit).toBe(true)
    const notes = ok(await s.preparer.client.get('/api/notifications'))
    expect(notes.items.some((n: { title: string }) => n.title.includes(s.refNo))).toBe(true)

    const rows = [...REQUIREMENTS.requirements, { id: 'TR-02', description: 'أداء', acceptance: 'زمن الاستجابة أقل من ثانيتين' }]
    ok(await save(s.preparer.client, s.id, { ...REQUIREMENTS, requirements: rows }))
    ok(await submit(s.preparer.client, s.id, { review: s.reviewer.id, approve: s.approver.id }))
    f = await get(s.preparer.client, s.id)
    expect(f.status).toBe('in_progress')
    expect(f.currentSeq).toBe(1)
    expect(f.signoffs.filter((x: { decision: string | null }) => x.decision === null)).toHaveLength(2)
  })

  it('withdraw returns to draft and cancel closes the record', async () => {
    const s = await requirementsScenario()
    ok(await submit(s.preparer.client, s.id, { review: s.reviewer.id, approve: s.approver.id }))
    expectError(await s.reviewer.client.post(`/api/forms/${s.id}/withdraw`, {}), 403)
    ok(await s.preparer.client.post(`/api/forms/${s.id}/withdraw`, { comment: 'تعديل النطاق' }))
    let f = await get(s.preparer.client, s.id)
    expect(f.status).toBe('draft')
    // المكلّفون يبقون لتعبئتهم عند إعادة الإرسال، بلا قرارات.
    expect(f.signoffs.every((x: { decision: string | null }) => x.decision === null)).toBe(true)
    const board = ok(await s.reviewer.client.get('/api/dashboard'))
    expect(board.formTasks.some((t: { id: string }) => t.id === s.id)).toBe(false)

    // ما أُرسل مرة لا يُحذف؛ يُلغى بسبب.
    expectError(await s.preparer.client.delete(`/api/forms/${s.id}`), 409, 'invalid_state')
    expectError(await s.preparer.client.post(`/api/forms/${s.id}/cancel`, {}), 400, 'comment_required')
    ok(await s.preparer.client.post(`/api/forms/${s.id}/cancel`, { comment: 'أُلغي الطلب' }))
    f = await get(s.preparer.client, s.id)
    expect(f.status).toBe('cancelled')
    expectError(await submit(s.preparer.client, s.id, { review: s.reviewer.id, approve: s.approver.id }), 409, 'invalid_state')
  })

  it('visibility follows department, assignment and role', async () => {
    const s = await requirementsScenario()
    const colleague = await createUser(['viewer'], s.dept)
    const outsider = await createUser(['author'], await createDepartment())
    const quality = await createUser(['quality'])

    ok(await colleague.client.get(`/api/forms/${s.id}`))
    ok(await quality.client.get(`/api/forms/${s.id}`))
    expectError(await outsider.client.get(`/api/forms/${s.id}`), 404)
    // صاحب الصلاحية من خارج الإدارة يرى النموذج بعد تكليفه.
    expectError(await s.approver.client.get(`/api/forms/${s.id}`), 404)
    ok(await submit(s.preparer.client, s.id, { review: s.reviewer.id, approve: s.approver.id }))
    ok(await s.approver.client.get(`/api/forms/${s.id}`))
    const list = ok(await outsider.client.get('/api/forms'))
    expect(list.items.some((r: { id: string }) => r.id === s.id)).toBe(false)
    // زميل الإدارة يرى ولا يعدّل.
    expectError(await s.reviewer.client.post(`/api/forms/${s.id}/cancel`, { comment: 'x' }), 403)
  })

  it('attachments follow the edit rules of the form', async () => {
    const s = await requirementsScenario()
    const outsider = await createUser(['viewer'], await createDepartment())
    const form = (name: string, data: Uint8Array<ArrayBuffer>) => {
      const fd = new FormData()
      fd.append('file', new Blob([data]), name)
      return fd
    }
    expectError(await s.preparer.client.post(`/api/forms/${s.id}/attachments`, form('x.exe', new Uint8Array([0x4d, 0x5a]))), 400, 'file_type')
    const before = (await get(s.preparer.client, s.id)).rowVersion
    const att = ok(await s.preparer.client.post(`/api/forms/${s.id}/attachments`, form('مخطط الحل.pdf', PDF)))
    expect(att.fileName).toBe('مخطط الحل.pdf')
    expect(att.rowVersion).not.toBe(before)

    const download = await s.reviewer.client.get(`/api/forms/attachments/${att.id}`)
    expect(download.status).toBe(200)
    expect(download.bytes).toEqual(PDF)
    expectError(await outsider.client.get(`/api/forms/attachments/${att.id}`), 404)
    expectError(await s.reviewer.client.delete(`/api/forms/attachments/${att.id}`), 403)

    ok(await submit(s.preparer.client, s.id, { review: s.reviewer.id, approve: s.approver.id }))
    expectError(await s.preparer.client.delete(`/api/forms/attachments/${att.id}`), 409, 'invalid_state')
    ok(await s.preparer.client.post(`/api/forms/${s.id}/withdraw`, {}))
    ok(await s.preparer.client.delete(`/api/forms/attachments/${att.id}`))
    expect((await get(s.preparer.client, s.id)).attachments).toHaveLength(0)
  })

  it('handover runs three sign-off stages and never-submitted drafts can be deleted', async () => {
    const dept = await createDepartment()
    const product = await createProduct()
    const quality = await createUser(['viewer'], dept, 'مهندس الجودة')
    const ops = await createUser(['viewer'], null, 'مدير التشغيل')
    const business = await createUser(['viewer'], dept, 'الإدارة المعنية')
    const portfolio = await createUser(['viewer'], null, 'مدير المحفظة')

    const draft = ok(await quality.client.post('/api/forms', { templateKey: 'handover', productId: product, departmentId: dept }))
    ok(await quality.client.delete(`/api/forms/${draft.id}`))
    expectError(await quality.client.get(`/api/forms/${draft.id}`), 404)

    const { id } = ok(await quality.client.post('/api/forms', { templateKey: 'handover', productId: product, departmentId: dept }))
    const checklist: Record<string, string>[] = Array.from({ length: 6 }, () => ({ status: 'مكتمل' }))
    checklist[4] = { status: 'لا ينطبق' }
    ok(await save(quality.client, id, { release: '2.1', parties: 'الهندسة ← التشغيل', scope: 'كامل', verification: 'سليم', checklist }))
    const missing = await submit(quality.client, id, { operations: ops.id, business: business.id, closure: portfolio.id })
    expectError(missing, 400, 'incomplete')
    expect(missing.body.error).toContain('المراقبة والنسخ الاحتياطي والاسترجاع')

    checklist[4] = { status: 'لا ينطبق', notes: 'خدمة مُدارة من المزود' }
    ok(await save(quality.client, id, { release: '2.1', parties: 'الهندسة ← التشغيل', scope: 'كامل', verification: 'سليم', checklist }))
    ok(await submit(quality.client, id, { operations: ops.id, business: business.id, closure: portfolio.id }))
    expect(ok(await decide(ops.client, id, 'approve', 'المراقبة مفعّلة')).status).toBe('in_progress')
    expect(ok(await decide(business.client, id, 'approve')).status).toBe('in_progress')
    expect(ok(await decide(portfolio.client, id, 'approve', 'قرار الإقفال 15/2026')).status).toBe('approved')
    const f = await get(quality.client, id)
    expect(f.signoffs.map((x: { signerName: string }) => x.signerName)).toEqual([
      'مهندس الجودة',
      'مدير التشغيل',
      'الإدارة المعنية',
      'مدير المحفظة',
    ])
  })

  it('admin may sign a form they prepared; departments with forms cannot be deleted', async () => {
    const a = await admin()
    const dept = await createDepartment()
    const product = await createProduct()
    const { id } = ok(await a.post('/api/forms', { templateKey: 'design', productId: product, departmentId: dept }))
    ok(await save(a, id, { areas: Array.from({ length: 7 }, () => ({ result: 'لا ينطبق: خارج النطاق' })) }))
    const me = ok(await a.get('/api/auth/me'))
    ok(await submit(a, id, { approve: me.id }))
    expect(ok(await decide(a, id, 'approve')).status).toBe('approved')
    expectError(await a.delete(`/api/departments/${dept}`), 409, 'in_use')
  })
})
