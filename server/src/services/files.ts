import type { Ctx } from '../context'
import { badRequest } from '../errors'

/** التحقق من المرفقات: امتداد مسموح + توقيع الملف الفعلي يطابق الامتداد + الحجم. */

const PDF = [0x25, 0x50, 0x44, 0x46] // %PDF
const ZIP = [0x50, 0x4b, 0x03, 0x04]
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPG = [0xff, 0xd8, 0xff]

export const CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
}

export function extension(fileName: string): string {
  const i = fileName.lastIndexOf('.')
  return i >= 0 && i < fileName.length - 1 ? fileName.slice(i + 1).toLowerCase() : ''
}

/** اسم آمن للعرض والتنزيل: بلا مسار ولا محارف تحكم، وبطول محدود. */
export function safeFileName(fileName: string): string {
  const normalized = fileName.replace(/\\/g, '/')
  let name = normalized.slice(normalized.lastIndexOf('/') + 1)
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f-\u009f"/\\]/g, '').trim()
  if (name.length > 200) {
    const ext = extension(name)
    const suffix = ext ? '.' + ext : ''
    name = name.slice(0, 200 - suffix.length) + suffix
  }
  return name
}

const startsWith = (data: Uint8Array, sig: number[]) => data.length >= sig.length && sig.every((b, i) => data[i] === b)

/** يعيد نوع المحتوى الموحّد للملف، أو يرمي خطأ 400. */
export function validateFile(fileName: string, data: Uint8Array, maxBytes: number): string {
  const ext = extension(fileName)
  const contentType = CONTENT_TYPES[ext]
  if (!contentType) throw badRequest('نوع الملف غير مسموح. المسموح: ' + Object.keys(CONTENT_TYPES).join('، '), 'file_type')
  if (data.length === 0) throw badRequest('الملف فارغ', 'file_empty')
  if (data.length > maxBytes) throw tooLarge(maxBytes)

  let ok: boolean
  switch (ext) {
    case 'pdf':
      ok = startsWith(data, PDF)
      break
    case 'docx':
    case 'xlsx':
    case 'pptx':
      ok = startsWith(data, ZIP)
      break
    case 'doc':
    case 'xls':
    case 'ppt':
      ok = startsWith(data, OLE)
      break
    case 'png':
      ok = startsWith(data, PNG)
      break
    case 'jpg':
    case 'jpeg':
      ok = startsWith(data, JPG)
      break
    default: // txt, csv
      ok = !data.subarray(0, 8192).includes(0)
  }
  if (!ok) throw badRequest('محتوى الملف لا يطابق امتداده', 'file_signature')
  return contentType
}

export const tooLarge = (maxBytes: number) =>
  badRequest(`حجم الملف يتجاوز الحد المسموح (${Math.floor(maxBytes / 1024 / 1024)} ميجابايت)`, 'file_size')

/** ترويسة التنزيل: اسم ASCII احتياطي + الاسم الأصلي بترميز RFC 5987. */
export function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

export interface Upload {
  fileName: string
  contentType: string
  data: Uint8Array
  /** بقية حقول النموذج (مثل نوع المرفق). */
  form: FormData
}

/** يقرأ ملفاً مرفوعاً (multipart/form-data، الحقل file) ويتحقق من اسمه ونوعه وتوقيعه وحجمه. */
export async function readUpload(c: Ctx, maxBytes: number, validateFields?: (form: FormData) => void): Promise<Upload> {
  if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data'))
    throw badRequest('أرسل الملف بصيغة multipart/form-data', 'validation')
  if (Number(c.req.header('content-length') ?? 0) > maxBytes + 256 * 1024) throw tooLarge(maxBytes)
  let form: FormData
  try {
    form = await c.req.formData()
  } catch {
    throw badRequest('الطلب غير صالح', 'bad_request')
  }
  const file = form.get('file')
  if (!file || typeof file === 'string') throw badRequest('لم يُرفق ملف', 'validation')
  validateFields?.(form)
  if (file.size > maxBytes) throw tooLarge(maxBytes)

  const fileName = safeFileName(file.name)
  if (fileName.length === 0 || extension(fileName).length === 0) throw badRequest('اسم الملف غير صالح', 'validation')
  const data = new Uint8Array(await file.arrayBuffer())
  const contentType = validateFile(fileName, data, maxBytes)
  return { fileName, contentType, data, form }
}
