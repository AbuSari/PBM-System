import { clientIp, type Ctx } from '../context'
import type { Db } from '../db'

interface Actor {
  id: string
  name: string
}

/**
 * سجل التدقيق. يُمرَّر نفس اتصال المعاملة فيُحفظ القيد مع التغيير نفسه أو لا يُحفظ.
 * actor: غائب = المستخدم الحالي، null = بلا فاعل (مثل محاولة دخول فاشلة).
 */
export async function audit(
  q: Db,
  c: Ctx,
  action: string,
  entityType: string,
  entityId: string | null,
  details?: unknown,
  actor?: Actor | null,
): Promise<void> {
  const who = actor === undefined ? (c.get('user') ?? null) : actor
  await q.exec(
    `INSERT INTO audit_logs (actor_id, actor_name, action, entity_type, entity_id, details, ip)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [
      who?.id ?? null,
      who?.name ?? null,
      action,
      entityType,
      entityId,
      details === undefined ? null : JSON.stringify(details),
      clientIp(c),
    ],
  )
}
