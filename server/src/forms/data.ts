import { badJson, badRequest } from '../errors'
import type { FormTemplate, TableColumn, TableField, ValueField } from './templates'

/** محتوى النموذج كما يُحفظ في form_records.data: قيمة نصية لكل حقل، ومصفوفة صفوف لكل جدول. */
export type FormRow = Record<string, string>
export type FormValues = Record<string, string | FormRow[]>

const MAX_TEXT = 500
const MAX_TEXTAREA = 10_000
const MAX_CELL = 4_000
const MAX_ROWS = 200
const MAX_DATA_BYTES = 512 * 1024

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function validDate(value: string): boolean {
  const m = DATE.exec(value)
  if (!m) return false
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
}

function text(value: unknown, label: string, max: number): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw badJson()
  const v = value.replace(/\r\n?/g, '\n').trim()
  if (v.length > max) throw badRequest(`حقل «${label}» أطول من المسموح (${max} حرفاً)`, 'validation')
  return v
}

function cleanValue(
  kind: ValueField['type'] | TableColumn['type'],
  value: unknown,
  label: string,
  max: number,
  options?: string[],
): string {
  const v = text(value, label, kind === 'date' ? 10 : max)
  if (v === '') return v
  if (kind === 'date' && !validDate(v)) throw badRequest(`تاريخ غير صالح في «${label}»`, 'validation')
  if (kind === 'choice' && !(options ?? []).includes(v)) throw badRequest(`قيمة غير معروفة في «${label}»`, 'validation')
  return v
}

function cleanRow(table: TableField, raw: unknown, rowLabel: string): FormRow {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw badJson()
  const src = raw as Record<string, unknown>
  const row: FormRow = {}
  for (const col of table.columns)
    row[col.key] = cleanValue(col.type, src[col.key], `${table.label}: ${col.label} (${rowLabel})`, MAX_CELL, col.options)
  return row
}

const isEmptyRow = (row: FormRow) => Object.values(row).every((x) => x === '')

/**
 * ينظّف محتوى النموذج حسب القالب: يُسقط المفاتيح غير المعروفة، ويتحقق من الأنواع والأطوال والخيارات،
 * ويثبّت عدد الصفوف الثابتة، ويحذف الصفوف الفارغة من الجداول المفتوحة. لا يفرض الحقول المطلوبة (ذلك عند الإرسال).
 */
export function sanitizeData(template: FormTemplate, raw: unknown): FormValues {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw badJson()
  const src = raw as Record<string, unknown>
  const out: FormValues = {}

  for (const section of template.sections)
    for (const field of section.fields) {
      switch (field.type) {
        case 'text':
        case 'textarea':
        case 'date':
        case 'choice':
          out[field.key] = cleanValue(field.type, src[field.key], field.label, field.type === 'textarea' ? MAX_TEXTAREA : MAX_TEXT, field.options)
          break
        case 'table': {
          const value = src[field.key] ?? []
          if (!Array.isArray(value)) throw badJson()
          if (field.fixedRows) {
            out[field.key] = field.fixedRows.map((label, i) => cleanRow(field, value[i], label))
          } else {
            if (value.length > MAX_ROWS) throw badRequest(`الحد الأقصى ${MAX_ROWS} صف في «${field.label}»`, 'validation')
            out[field.key] = value.map((r, i) => cleanRow(field, r, `الصف ${i + 1}`)).filter((r) => !isEmptyRow(r))
          }
          break
        }
        // signoff و tally تُعرض من التوقيعات أو تُحسب، ولا تُخزَّن.
      }
    }

  if (Buffer.byteLength(JSON.stringify(out), 'utf8') > MAX_DATA_BYTES)
    throw badRequest('حجم محتوى النموذج أكبر من المسموح؛ اختصر النصوص أو انقلها إلى مرفق', 'validation')
  return out
}

const MAX_MISSING_LISTED = 8

/** الحقول المطلوبة الناقصة (بأسمائها) قبل الإرسال للتوقيع. */
export function missingFields(template: FormTemplate, data: FormValues): string[] {
  const missing: string[] = []
  for (const section of template.sections)
    for (const field of section.fields) {
      if (field.type === 'table') {
        const rows = (Array.isArray(data[field.key]) ? data[field.key] : []) as FormRow[]
        if (field.required && !field.fixedRows && rows.length === 0) missing.push(`${field.label} (صف واحد على الأقل)`)
        rows.forEach((row, i) => {
          const where = field.fixedRows ? field.fixedRows[i] : `الصف ${i + 1}`
          for (const col of field.columns) {
            const needed =
              col.required || (col.requiredWhen !== undefined && row[col.requiredWhen.column] === col.requiredWhen.value)
            if (needed && !(row[col.key] ?? '').trim()) missing.push(`${col.label} — ${where}`)
          }
        })
      } else if (field.type !== 'signoff' && field.type !== 'tally') {
        const value = data[field.key]
        if (field.required && (typeof value !== 'string' || value.trim() === '')) missing.push(field.label)
      }
    }
  if (missing.length <= MAX_MISSING_LISTED) return missing
  return [...missing.slice(0, MAX_MISSING_LISTED), `و${missing.length - MAX_MISSING_LISTED} أخرى`]
}

/** محتوى فارغ لسجل جديد (الجداول الثابتة بصفوفها). */
export const emptyData = (template: FormTemplate): FormValues => sanitizeData(template, {})
