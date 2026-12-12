import pg from 'pg'
import { getDatabase } from '@netlify/database'

/**
 * الاتصال بقاعدة البيانات:
 * - على Netlify: Netlify Database عبر getDatabase() (يقرأ NETLIFY_DB_URL تلقائياً).
 * - محلياً وفي الاختبارات: DATABASE_URL (PostgreSQL عادي).
 * يُنشأ المجمّع مرة واحدة على مستوى الوحدة ويُعاد استخدامه بين الطلبات.
 */

type Row = Record<string, unknown>
interface QueryResultLike {
  rows: Row[]
  rowCount: number | null
}
interface Queryable {
  query(text: string, params?: unknown[]): Promise<QueryResultLike>
}
interface PoolLike extends Queryable {
  connect(): Promise<Queryable & { release(err?: boolean | Error): void }>
  end(): Promise<void>
}

let pool: PoolLike | undefined

function getPool(): PoolLike {
  if (!pool) {
    const url = process.env.DATABASE_URL
    const p: PoolLike = url ? new pg.Pool({ connectionString: url, max: 10 }) : (getDatabase().pool as unknown as PoolLike)
    // اتصال خامل انقطع (مثلاً بعد تجميد الدالة) لا يُسقط العملية.
    ;(p as unknown as pg.Pool).on?.('error', (err: Error) => console.warn('db pool error:', err.message))
    pool = p
  }
  return pool
}

export async function closePool() {
  if (pool) {
    const p = pool
    pool = undefined
    await p.end()
  }
}

const camelCache = new Map<string, string>()
function camel(key: string): string {
  let v = camelCache.get(key)
  if (v === undefined) {
    v = key.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase())
    camelCache.set(key, v)
  }
  return v
}

function camelRow(row: Row): Row {
  const out: Row = {}
  for (const k in row) out[camel(k)] = row[k]
  return out
}

/** اتصال انقطع قبل أن يصل الاستعلام: آمن إعادة المحاولة خارج المعاملات. */
function isDroppedConnection(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : ''
  const code = (err as { code?: string })?.code
  return (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    /Connection terminated|Client has encountered a connection error|connection.*closed/i.test(msg)
  )
}

/** واجهة استعلام موحّدة: النتائج بمفاتيح camelCase. */
export class Db {
  constructor(
    private readonly q: Queryable,
    private readonly retryable = false,
  ) {}

  private async run(text: string, params: unknown[]): Promise<QueryResultLike> {
    try {
      return await this.q.query(text, params)
    } catch (err) {
      if (this.retryable && isDroppedConnection(err)) return await this.q.query(text, params)
      throw err
    }
  }

  async many<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.run(text, params)
    return res.rows.map(camelRow) as T[]
  }

  async one<T = Row>(text: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.many<T>(text, params))[0]
  }

  /** ينفّذ أمراً ويعيد عدد الصفوف المتأثرة. */
  async exec(text: string, params: unknown[] = []): Promise<number> {
    return (await this.run(text, params)).rowCount ?? 0
  }
}

/** للاستعلامات المستقلة (قراءة أو كتابة مفردة). */
export const db = new Db({ query: (text, params) => getPool().query(text, params) }, true)

/** معاملة: كل ما في fn يُحفظ معاً أو لا يُحفظ. */
export async function tx<T>(fn: (t: Db) => Promise<T>): Promise<T> {
  let client = await getPool().connect()
  try {
    await client.query('BEGIN')
  } catch (err) {
    client.release(true)
    if (!isDroppedConnection(err)) throw err
    client = await getPool().connect()
    await client.query('BEGIN')
  }
  try {
    const result = await fn(new Db(client))
    await client.query('COMMIT')
    client.release()
    return result
  } catch (err) {
    try {
      await client.query('ROLLBACK')
      client.release()
    } catch {
      client.release(true)
    }
    throw err
  }
}

/** يبني معاملات الاستعلام المرقّمة ($1, $2 ...). */
export class Params {
  readonly values: unknown[] = []
  add(value: unknown): string {
    this.values.push(value)
    return `$${this.values.length}`
  }
}

/** رمز التزامن (xmin) كرقم كما يعرضه الـ API. */
export const toRowVersion = (xmin: unknown): number => Number(xmin)
