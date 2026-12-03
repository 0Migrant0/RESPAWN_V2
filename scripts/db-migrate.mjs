// Applies db/migrations/*.sql in name order onto Prisma Postgres. Every file is
// one idempotent step (create table if not exists ...), and the ledger table
// records what landed so a migration never runs twice. No drop, no truncate.
import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

const migrations = new URL('../db/migrations/', import.meta.url)
const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('DATABASE_URL is missing; run node --env-file=.env scripts/db-migrate.mjs')
  process.exit(1)
}

const files = (await readdir(migrations)).filter((name) => /^\d{3}_.+\.sql$/.test(name)).sort()
if (files.length === 0) {
  console.error('No migrations in db/migrations.')
  process.exit(1)
}

const client = new pg.Client({ connectionString })
await client.connect()
try {
  await client.query(
    `create table if not exists schema_migrations (
       version text primary key,
       applied_at timestamptz not null default now()
     )`,
  )
  let applied = 0
  let skipped = 0
  for (const file of files) {
    const ledger = await client.query('select 1 from schema_migrations where version = $1', [file])
    if (ledger.rowCount) {
      skipped += 1
      continue
    }
    const sql = await readFile(new URL(file, migrations), 'utf8')
    await client.query('begin')
    try {
      await client.query(sql)
      await client.query('insert into schema_migrations (version) values ($1)', [file])
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    }
    applied += 1
    console.log(`applied ${file}`)
  }
  console.log(`migrations: ${applied} applied, ${skipped} already applied`)
} finally {
  await client.end()
}
