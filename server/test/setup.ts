import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { afterAll } from 'vitest'
import { closePool } from '../src/db'

// قاعدة خاصة بهذا الملف، منسوخة من القالب المُرحَّل.
const name = `${process.env.PBM_TEST_RUN}_${randomBytes(4).toString('hex')}`
const admin = new pg.Client({ connectionString: `${process.env.PBM_TEST_PG}/postgres` })
await admin.connect()
await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${process.env.PBM_TEST_RUN}_tpl"`)
await admin.end()
process.env.DATABASE_URL = `${process.env.PBM_TEST_PG}/${name}`

afterAll(async () => {
  await closePool()
})
