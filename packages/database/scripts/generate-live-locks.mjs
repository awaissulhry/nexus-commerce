#!/usr/bin/env node
/**
 * Regenerate `prisma/live-locks.sql`: the rules that the migrations make and `baseline.sql` cannot say.
 *
 * `baseline.sql` is a pure `schema.prisma` dump. Prisma does not know a partial unique key, `NULLS NOT DISTINCT`, a CHECK or a
 * trigger, so a database made from it accepted writes that every deployed database refuses: a test was green, and the write
 * failed on the server. This script builds both databases on a local PostgreSQL and writes down the difference:
 *
 *   A  every migration, in Prisma's order. The history does not replay from zero in one go (generate-baseline.mjs), so a
 *      migration that fails waits and is tried again after each one that works. Then all of them apply.
 *   B  `baseline.sql` and the generated policies (bootstrap-fresh-database.mjs).
 *
 * Applied by the test databases only (bootstrap-fresh-database.mjs, apps/api/src/test-support/). Deployed databases have these
 * rules from their migrations. Run it after a migration with a partial key, a CHECK, a trigger or `NULLS NOT DISTINCT`:
 *
 *   node packages/database/scripts/generate-live-locks.mjs postgresql://postgres@127.0.0.1:5432
 *
 * Loopback only. It makes two databases with random names and drops them. pgvector is not needed: its columns become text.
 */
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsDir = join(here, '..', 'prisma', 'migrations')
const outPath = join(here, '..', 'prisma', 'live-locks.sql')
const server = new URL(process.argv[2] ?? '')
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(server.hostname)) throw new Error(`REFUSED: ${server.hostname} is not this machine.`)
const urlOf = (database) => { const url = new URL(server); url.pathname = `/${database}`; return url.toString() }
const connect = async (database) => { const client = new pg.Client({ connectionString: urlOf(database) }); await client.connect(); client.on('notice', () => {}); return client }

/** Prisma applies by name (localeCompare). One pair was written in the other order: the guard was made, then taken away. */
function folders() {
  const list = readdirSync(migrationsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort((a, b) => a.localeCompare(b))
  const taken = list.splice(list.indexOf('20260912_lx1_remove_legacy_content_guard'), 1)
  list.splice(list.indexOf('20260912_lx1_translation_store') + 1, 0, ...taken)
  return list
}
/** One transaction for each file; pgvector's parts left out. */
const sqlOf = (folder) => readFileSync(join(migrationsDir, folder, 'migration.sql'), 'utf8').replace(/CREATE EXTENSION[^;]*vector[^;]*;/gi, '')
  .replace(/\bvector\(\d+\)/gi, 'text').replace(/EXECUTE\s+'CREATE INDEX[^']*hnsw[^']*'/gi, 'NULL').replace(/CREATE INDEX[^;]*USING hnsw[^;]*;/gi, '').replace(/CONCURRENTLY/gi, '')

async function replay(client) {
  let waiting = []
  const run = async (folder) => {
    try { await client.query('BEGIN'); await client.query(sqlOf(folder)); await client.query('COMMIT'); return null } catch (error) { await client.query('ROLLBACK').catch(() => {}); return error.message }
  }
  for (const folder of folders()) {
    if (await run(folder)) { waiting.push(folder); continue }
    // The history expects the first business to be there once its table is.
    if ((await client.query(`SELECT to_regclass('public."Workspace"') IS NOT NULL AS there`)).rows[0].there) {
      await client.query(`INSERT INTO "Workspace" (id, name, status, "isLegacy", "createdByUserId", "creationKey", "updatedAt") VALUES ('nexus_legacy_workspace', 'Legacy business', 'active', true, 'bootstrap', 'bootstrap', now()) ON CONFLICT DO NOTHING`).catch(() => {})
    }
    for (let again = waiting.length > 0; again;) {
      again = false
      for (const old of [...waiting]) if (!(await run(old))) { waiting = waiting.filter((x) => x !== old); again = true }
    }
  }
  if (waiting.length) throw new Error(`These migrations do not apply: ${(await Promise.all(waiting.map(async (f) => `${f} (${await run(f)})`))).join(', ')}`)
}

const rowsOf = async (client, sql) => (await client.query({ text: sql, rowMode: 'array' })).rows.map((r) => r.map(String))
/** What A has and B lacks, of the tables both have. */
async function difference(a, b) {
  const both = new Set((await rowsOf(b, `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map(([t]) => t))
  const only = async (sql, table = 0) => { const known = new Set((await rowsOf(b, sql)).map((r) => r.join('\0'))); return (await rowsOf(a, sql)).filter((r) => both.has(r[table]) && !known.has(r.join('\0'))) }
  const out = []
  const columns = `SELECT table_name, column_name, coalesce(column_default, ''), is_nullable FROM information_schema.columns WHERE table_schema = 'public'`
  const inB = new Map((await rowsOf(b, columns)).map((r) => [`${r[0]}\0${r[1]}`, r]))
  const notNull = []
  for (const [table, column, value, nullable] of (await rowsOf(a, columns)).sort()) {
    const mine = inB.get(`${table}\0${column}`)
    if (!mine) continue
    if (value && !mine[2]) out.push(`ALTER TABLE "${table}" ALTER COLUMN "${column}" SET DEFAULT ${value};`)
    if (nullable === 'NO' && mine[3] === 'YES') notNull.push(`ALTER TABLE "${table}" ALTER COLUMN "${column}" SET NOT NULL;`)
  }
  const triggers = (await only(`SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid), pg_get_functiondef(t.tgfoid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal`)).filter(([, name]) => name !== 'nexus_workspace_references').sort()
  for (const body of new Set(triggers.map((t) => t[3]))) out.push(`${body.split('\n').map((line) => line.trimEnd()).join('\n').trimEnd()};`)
  for (const [, , trigger] of triggers) out.push(`${trigger};`)
  for (const [table, name, rule] of (await only(`SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid WHERE k.contype = 'c' AND k.connamespace = 'public'::regnamespace`)).sort()) out.push(`ALTER TABLE "${table}" ADD CONSTRAINT "${name}" ${rule};`)
  const known = new Set((await rowsOf(b, `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).map(([n]) => n))
  for (const [, name, index] of (await only(`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexdef LIKE 'CREATE UNIQUE%'`)).sort()) out.push(`${known.has(name) ? `DROP INDEX "${name}"; ` : ''}${index.replace(' ON public.', ' ON ')};`)
  return [...out, ...notNull]
}

const [A, B] = ['a', 'b'].map((x) => `live_locks_${x}_${randomBytes(5).toString('hex')}_test`)
const admin = await connect('postgres')
try {
  for (const name of [A, B]) await admin.query(`CREATE DATABASE ${name}`)
  const made = spawnSync(process.execPath, [join(here, 'bootstrap-fresh-database.mjs'), '--without-live-locks'], { env: { ...process.env, DATABASE_URL: urlOf(B) }, encoding: 'utf8' })
  if (made.status !== 0) throw new Error(made.stderr)
  const a = await connect(A), b = await connect(B)
  try {
    await replay(a)
    const lines = await difference(a, b)
    writeFileSync(outPath, `-- GENERATED (scripts/generate-live-locks.mjs) — do not hand-edit.\n-- The rules that the migrations make and baseline.sql cannot say: partial unique keys, NULLS NOT DISTINCT, CHECK rules, triggers,\n-- defaults, and list columns that are never NULL. Only the test databases read this file; deployed ones have the rules already.\n${lines.join('\n')}\n`)
    console.log(`✓ wrote prisma/live-locks.sql — ${lines.length} statements`)
  } finally { await a.end(); await b.end() }
} finally {
  for (const name of [A, B]) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  await admin.end()
}
