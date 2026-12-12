import pg from 'pg'
import { migrate } from '../scripts/migrate'

const base = () => process.env.PBM_TEST_PG!
const run = () => process.env.PBM_TEST_RUN!

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: `${base()}/postgres` })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

/** ينشئ قاعدة قالب مُرحَّلة مرة واحدة؛ كل ملف اختبار ينسخها. */
export async function setup() {
  const template = `${run()}_tpl`
  await admin((c) => c.query(`DROP DATABASE IF EXISTS "${template}" WITH (FORCE)`))
  await admin((c) => c.query(`CREATE DATABASE "${template}"`))
  await migrate(`${base()}/${template}`, () => {})

  return async () => {
    await admin(async (c) => {
      const { rows } = await c.query(`SELECT datname FROM pg_database WHERE datname LIKE $1`, [`${run()}%`])
      for (const r of rows) await c.query(`DROP DATABASE IF EXISTS "${r.datname}" WITH (FORCE)`)
    })
  }
}
