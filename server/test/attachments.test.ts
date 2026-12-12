import { describe, expect, it } from 'vitest'
import { Client, createDepartment, createUser, expectError, ok } from './helpers'

const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')

function file(name: string, data: Uint8Array<ArrayBuffer>, kind = 'form') {
  const form = new FormData()
  form.append('file', new Blob([data], { type: 'application/octet-stream' }), name)
  form.append('kind', kind)
  return form
}

const upload = (client: Client, vid: string, form: FormData) => client.post(`/api/versions/${vid}/attachments`, form)

describe('attachments', () => {
  it('upload validates type, signature, size and permissions', async () => {
    const dept = await createDepartment()
    const { client: author } = await createUser(['author'], dept)
    const { client: viewer } = await createUser(['viewer'])
    const vid = ok(await author.post('/api/procedures', { title: 'إجراء', departmentId: dept })).versionId as string

    expectError(await upload(author, vid, file('tool.exe', new Uint8Array([0x4d, 0x5a, 0, 0]))), 400, 'file_type')
    expectError(await upload(author, vid, file('fake.pdf', new TextEncoder().encode('<html>'))), 400, 'file_signature')
    expectError(await upload(author, vid, file('x.pdf', PDF, 'other')), 400, 'validation')

    const big = new Uint8Array(4 * 1024 * 1024 + 10)
    big.set(PDF)
    expectError(await upload(author, vid, file('big.pdf', big)), 400, 'file_size')

    const before = ok(await author.get(`/api/versions/${vid}`)).rowVersion
    const created = ok(await upload(author, vid, file('../../نموذج طلب.pdf', PDF)))
    expect(created.fileName).toBe('نموذج طلب.pdf')
    expect(created.size).toBe(PDF.length)
    expect(created.rowVersion).not.toBe(before)
    const attachmentId = created.id as string

    // القارئ لا يصل لمرفق مسودة.
    expectError(await viewer.get(`/api/attachments/${attachmentId}`), 404)

    const download = await author.get(`/api/attachments/${attachmentId}`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-type')).toBe('application/pdf')
    expect(download.headers.get('x-content-type-options')).toBe('nosniff')
    expect(download.headers.get('cache-control')).toBe('private, no-store')
    expect(download.headers.get('content-disposition')).toContain("filename*=UTF-8''")
    expect(Buffer.from(download.bytes).equals(Buffer.from(PDF))).toBe(true)

    expectError(await viewer.delete(`/api/attachments/${attachmentId}`), 404)
    ok(await author.delete(`/api/attachments/${attachmentId}`))
    expect(ok(await author.get(`/api/versions/${vid}`)).attachments).toHaveLength(0)
  })

  it('new draft shares attachment content with the published version', async () => {
    const dept = await createDepartment()
    const { client: author } = await createUser(['author'], dept)
    const { client: quality } = await createUser(['quality'])
    const created = ok(await author.post('/api/procedures', { title: 'إجراء بمرفق', departmentId: dept }))
    const vid = created.versionId as string
    ok(await upload(author, vid, file('نموذج.pdf', PDF)))
    const rv = ok(await author.get(`/api/versions/${vid}`)).rowVersion
    ok(await author.put(`/api/versions/${vid}`, { rowVersion: rv, title: 'إجراء بمرفق', purpose: 'غرض', scope: 'نطاق', steps: [{ title: 'خطوة' }] }))
    ok(await author.post(`/api/versions/${vid}/submit`, {}))
    ok(await quality.post(`/api/versions/${vid}/approve`, { decision: 'approve', rowVersion: ok(await quality.get(`/api/versions/${vid}`)).rowVersion }))

    const v2 = ok(await author.post(`/api/procedures/${created.id}/drafts`, {})).versionId as string
    const copy = ok(await author.get(`/api/versions/${v2}`))
    expect(copy.attachments).toHaveLength(1)
    // حذف المرفق من المسودة لا يمس الإصدار المنشور.
    ok(await author.delete(`/api/attachments/${copy.attachments[0].id}`))
    const published = ok(await author.get(`/api/versions/${vid}`))
    expect(published.attachments).toHaveLength(1)
    expect((await author.get(`/api/attachments/${published.attachments[0].id}`)).status).toBe(200)
  })
})
