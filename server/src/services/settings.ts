import type { Db } from '../db'

export const ORG_NAME_KEY = 'org_name'
export const APPROVAL_LEVELS_KEY = 'approval_levels'
export const DEFAULT_ORG_NAME = 'نظام توثيق الإجراءات'

export interface AppSettings {
  orgName: string
  approvalLevels: 1 | 2
}

export async function getSettings(q: Db): Promise<AppSettings> {
  const rows = await q.many<{ key: string; value: string }>(`SELECT key, value FROM app_settings`)
  const all = new Map(rows.map((r) => [r.key, r.value]))
  const org = all.get(ORG_NAME_KEY)?.trim()
  // الافتراضي مستوى واحد؛ المستويان يُفعَّلان من الإعدادات.
  const levels = all.get(APPROVAL_LEVELS_KEY) === '2' ? 2 : 1
  return { orgName: org ? org : DEFAULT_ORG_NAME, approvalLevels: levels }
}

export async function setSetting(q: Db, key: string, value: string): Promise<void> {
  await q.exec(
    `INSERT INTO app_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value],
  )
}
