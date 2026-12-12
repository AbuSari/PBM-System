import { badJson, badRequest, notFound } from './errors'

/** تحقق بسيط من المدخلات برسائل عربية (نفس قواعد الإصدار السابق). */

export type Body = Record<string, unknown>

/** قيمة نصية اختيارية من JSON؛ نوع آخر غير null يعني صيغة خاطئة. */
export function str(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw badJson()
  return value
}

export function required(value: unknown, label: string, max: number): string {
  const v = (str(value) ?? '').trim()
  if (v.length === 0) throw badRequest(`حقل «${label}» مطلوب`, 'validation')
  if (v.length > max) throw badRequest(`حقل «${label}» أطول من المسموح (${max} حرفاً)`, 'validation')
  return v
}

export function optional(value: unknown, label: string, max: number): string {
  const v = (str(value) ?? '').trim()
  if (v.length > max) throw badRequest(`حقل «${label}» أطول من المسموح (${max} حرفاً)`, 'validation')
  return v
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:".][^\s@<>()[\]\\,;:"]*\.[^\s@<>()[\]\\,;:".]+$/

export function email(value: unknown): string {
  const v = required(value, 'البريد الإلكتروني', 254).toLowerCase()
  if (!EMAIL.test(v) || v.includes('..')) throw badRequest('البريد الإلكتروني غير صالح', 'validation')
  return v
}

export const MIN_PASSWORD_LENGTH = 10

export function password(value: unknown): string {
  const v = str(value) ?? ''
  if (v.length < MIN_PASSWORD_LENGTH)
    throw badRequest(`كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف`, 'weak_password')
  if (v.length > 200) throw badRequest('كلمة المرور أطول من المسموح', 'validation')
  if (!/\p{L}/u.test(v) || !/\p{Nd}/u.test(v))
    throw badRequest('كلمة المرور يجب أن تحتوي على حروف وأرقام', 'weak_password')
  return v
}

export function range(value: number, label: string, min: number, max: number): number {
  if (value < min || value > max) throw badRequest(`قيمة «${label}» يجب أن تكون بين ${min} و${max}`, 'validation')
  return value
}

/** عدد صحيح من JSON (undefined إن غاب). */
export function int(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value)) throw badJson()
  return value
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

/** معرّف من JSON: null/غائب ← null، وصيغة خاطئة ← 400. */
export function uuidOrNull(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (!isUuid(value)) throw badJson()
  return value.toLowerCase()
}

/** معرّف من المسار: صيغة خاطئة ← 404 كما لو لم يُطابق المسار. */
export function routeId(value: string | undefined): string {
  if (!isUuid(value)) throw notFound('المسار غير موجود')
  return value.toLowerCase()
}

/** معرّف من سلسلة الاستعلام: صيغة خاطئة ← 400. */
export function queryUuid(value: string | undefined): string | null {
  if (value === undefined || value === '') return null
  if (!isUuid(value)) throw badRequest('الطلب غير صالح', 'bad_request')
  return value.toLowerCase()
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** تاريخ بصيغة yyyy-MM-dd أو null. */
export function dateOrNull(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw badJson()
  const m = DATE.exec(value)
  if (!m) throw badJson()
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw badJson()
  return value
}

export function intQuery(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n)) throw badRequest('الطلب غير صالح', 'bad_request')
  return n
}

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
