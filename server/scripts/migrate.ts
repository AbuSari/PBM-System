import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import pg from 'pg'

/**
 * يطبّق ملفات netlify/database/migrations على قاعدة محلية (DATABASE_URL) بالترتيب.
 * على Netlify لا يلزم: Netlify Database يطبّقها تلقائياً عند النشر.
 */
export const MIGRATIONS_DIR = new URL('../../netlify/database/migrations/', import.meta.url).pathname

async function listMigrations(): Promise<{ name: string; file: string }[]> {
  const entries = (await readdir(MIGRATIONS_DIR)).sort()
  const out: { name: string; file: string }[] = []
  for (const e of entries) {
    const full = join(MIGRATIONS_DIR, e)
    if ((await stat(full)).isDirectory()) out.push({ name: e, file: join(full, 'migration.sql') })
    else if (e.endsWith('.sql')) out.push({ name: e.slice(0, -4), file: full })
  }
  return out
}

export async function migrate(connectionString: string, log = console.log): Promise<void> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    await client.query(`SELECT pg_advisory_lock(7340020)`)
    await client.query(`CREATE TABLE IF NOT EXISTS _local_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`)
    const applied = new Set((await client.query(`SELECT name FROM _local_migrations`)).rows.map((r) => r.name as string))
    for (const m of await listMigrations()) {
      if (applied.has(m.name)) continue
      const sql = await readFile(m.file, 'utf8')
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query(`INSERT INTO _local_migrations (name) VALUES ($1)`, [m.name])
        await client.query('COMMIT')
        log(`applied ${m.name}`)
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      }
    }
  } finally {
    await client.end()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('DATABASE_URL غير مضبوط، مثل postgres://postgres:devpass@localhost:5432/pbm_dev')
    process.exit(1)
  }
  await migrate(url)
}
