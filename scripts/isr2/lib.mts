/**
 * ISR v2 (local build only) — what every scripts/isr2 seed shares: the safe database target, UTC dates, the board
 * clock, insert/purge helpers and the isr2-seed.json writer. Dropped before the final PR, with the whole folder.
 *
 * SAFETY
 * - The target must be loopback and its database name must contain "test" (`sheetFixtureDatabaseConfig`).
 * - Imports NOTHING from apps/api/src: its db.js loads env.ts, which reads the root .env (production). `pg` + SQL only.
 * - Every id starts `isr2_`: base `isr2_b_`, Inbound `isr2_in_`, Stock `isr2_st_`, Replenishment `isr2_re_`.
 */
import { createCipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import pg from 'pg'
import { sheetFixtureDatabaseConfig } from '../ci/sheet-fixture-target.mjs'

process.env.TZ = 'UTC'
const args = process.argv.slice(2)
export const value = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
export const fail = (message: string): never => { console.error(`✗ ${message}`); process.exit(1) }

export const WORKSPACE = value('--workspace') ?? 'nexus_legacy_workspace'
export const OUT = value('--out') ?? fail('--out <isr2-seed.json> is required')
export const CATALOGUE = '/Users/awais/nexus-commerce/design/fulfillment-2026-12-09/canvas/outbound/FIXTURES.json'
export const INBOUND_FIXTURES = '/Users/awais/nexus-commerce/design/fulfillment-2026-12-09/canvas/inbound/FIXTURES.json'
export const readJson = <T = any>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

/* ── time: the board clock is Mon 14 Dec 2026 10:42 Europe/Rome = 09:42Z (CET = UTC+1 in December) ─────────────── */
export const BOARD_NOW = Date.UTC(2026, 11, 14, 9, 42)
/** Whole days, so "today" on the boards is today when you seed, and a time of day on the boards keeps its hour. */
const romeDay = (t: number) => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t)))
export const SHIFT_MS = romeDay(Date.now()) - romeDay(BOARD_NOW)
/** A board date in Rome (2026-12 unless the month is given) → the shifted Date. `rome(14, 10, 42)` = board now. */
export function rome(day: number, hh = 12, mm = 0, month = 12, year = 2026): Date {
  return new Date(Date.UTC(year, month - 1, day, hh - 1, mm) + SHIFT_MS)
}
/** n days before the board clock (negative = after), at the board clock's time of day unless hh/mm are given. */
export function daysAgo(n: number, hh?: number, mm?: number): Date {
  const d = new Date(BOARD_NOW + SHIFT_MS - n * 86_400_000)
  if (hh != null) d.setUTCHours(hh - 1, mm ?? 0, 0, 0)
  return d
}

/* ── the database ─────────────────────────────────────────────────────────────────────────────── */
// Prisma keeps every DateTime as UTC in a timestamp-without-zone column; write and read them as UTC (Outbound fix V F8).
pg.defaults.parseInputDatesAsUTC = true
pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, (v: string) => new Date(`${v.replace(' ', 'T')}Z`))
export const client = new pg.Client(sheetFixtureDatabaseConfig(value('--url') ?? ''))
await client.connect()
export const q = (sql: string, params: unknown[] = []) => client.query(sql, params)

/** Columns of a table (cached), to fill NOT NULL @updatedAt timestamps and to refuse unknown columns early. */
const columnsOf = new Map<string, Map<string, { nullable: boolean; hasDefault: boolean; type: string }>>()
export async function columns(table: string) {
  if (!columnsOf.has(table)) {
    const rows = (await q(`SELECT column_name, is_nullable, column_default, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`, [table])).rows
    if (!rows.length) fail(`no table "${table}"`)
    columnsOf.set(table, new Map(rows.map((r) => [r.column_name as string, { nullable: r.is_nullable === 'YES', hasDefault: r.column_default != null, type: r.data_type as string }])))
  }
  return columnsOf.get(table)!
}
export const inserted = new Map<string, number>()
export async function insert(table: string, given: Record<string, unknown>) {
  const cols = await columns(table)
  const row: Record<string, unknown> = { ...given }
  for (const k of Object.keys(row)) if (!cols.has(k)) fail(`${table}: no column "${k}"`)
  for (const [c, m] of cols) if (!m.nullable && !m.hasDefault && m.type.startsWith('timestamp') && row[c] == null) row[c] = new Date()
  const keys = Object.keys(row)
  await q(`INSERT INTO "${table}" (${keys.map((c) => `"${c}"`).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
    keys.map((c) => {
      const v = row[c]
      const t = cols.get(c)!.type
      return v !== null && typeof v === 'object' && !(v instanceof Date) && (!Array.isArray(v) || t === 'jsonb' || t === 'json') ? JSON.stringify(v) : v
    }))
  inserted.set(table, (inserted.get(table) ?? 0) + 1)
}

/** Every foreign key in the public schema: who points at which table. */
const fks = (await q(`SELECT tc.table_name AS child, kcu.column_name AS col, ccu.table_name AS parent
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
  JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`)).rows as Array<{ child: string; col: string; parent: string }>
export let purged = 0
/** Delete the rows of `table` matching `where`, after every row (in any table) that points at them, depth first. */
export async function purge(table: string, where: string, params: unknown[] = [], depth = 0): Promise<void> {
  if (depth > 10) fail(`purge: foreign keys nest too deep at ${table}`)
  const ids = (await q(`SELECT id FROM "${table}" WHERE ${where}`, params)).rows.map((r) => r.id as string)
  if (ids.length === 0) return
  for (const fk of fks.filter((f) => f.parent === table && !(f.child === table && f.col === 'id'))) {
    if (fk.child === table) await q(`UPDATE "${table}" SET "${fk.col}" = NULL WHERE "${fk.col}" = ANY($1)`, [ids])
    else if ((await columns(fk.child)).has('id')) await purge(fk.child, `"${fk.col}" = ANY($1)`, [ids], depth + 1)
    else await q(`DELETE FROM "${fk.child}" WHERE "${fk.col}" = ANY($1)`, [ids])
  }
  purged += (await q(`DELETE FROM "${table}" WHERE id = ANY($1)`, [ids])).rowCount ?? 0
}
/** Purge every row of `table` in the business whose id starts with `prefix` (e.g. 'isr2_in_'). */
export const purgePrefix = (table: string, prefix: string) =>
  purge(table, `"workspaceId" = $1 AND id LIKE $2`, [WORKSPACE, `${prefix.replace(/_/g, '\\_')}%`])

/** Open the one transaction, in the business (RLS default for workspaceId), and refuse a business that is not there. */
export async function begin() {
  await q('BEGIN')
  await q(`SELECT set_config('nexus.workspace_id', $1, true)`, [WORKSPACE])
  if (!(await q(`SELECT 1 FROM "Workspace" WHERE id = $1`, [WORKSPACE])).rowCount) fail(`business ${WORKSPACE} does not exist (run stack.sh db)`)
}

/** Ids: `isr2_<seed>_<kind>_<n>`, or a readable key: idOf('in', 'po', 'PO-2026-0412') = isr2_in_po_po_2026_0412. */
export function ids(seed: string) {
  const counters = new Map<string, number>()
  const next = (kind: string) => { const n = (counters.get(kind) ?? 0) + 1; counters.set(kind, n); return `isr2_${seed}_${kind}_${n}` }
  const of = (kind: string, key: string) => `isr2_${seed}_${kind}_${key.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`
  return { next, of }
}

/** Look up a base row by its readable key (products by SKU, locations by code …). */
export async function mapBy(table: string, key: string, where = `id LIKE 'isr2\\_%'`): Promise<Map<string, string>> {
  return new Map((await q(`SELECT id, "${key}" AS k FROM "${table}" WHERE "workspaceId" = $1 AND ${where}`, [WORKSPACE])).rows.map((r) => [r.k as string, r.id as string]))
}

/** The API's credential envelope (apps/api/src/lib/crypto.ts encryptSecret): v1:<iv>.<tag>.<ciphertext>, base64url. */
export function encryptSecret(plaintext: string): string {
  const key = Buffer.from(readFileSync(value('--enc-key-file') ?? fail('--enc-key-file is required'), 'utf8').trim(), 'base64')
  if (key.length !== 32) fail('--enc-key-file must hold 32 bytes in base64')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return `v1:${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ct.toString('base64url')}`
}

/** COMMIT, then write this seed's part of isr2-seed.json (mode 600). Specs and `prove` read the counts; never pin a number. */
export async function finish(part: 'base' | 'inbound' | 'stock' | 'replenishment' | 'fba', counts: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  await q('COMMIT')
  await client.end()
  const all = existsSync(OUT) ? readJson<Record<string, unknown>>(OUT) : {}
  all.workspace = WORKSPACE
  all.boardNow = new Date(BOARD_NOW).toISOString()
  all[part] = { seededAt: new Date().toISOString(), shiftMs: SHIFT_MS, counts, rows: Object.fromEntries(inserted), purged, ...extra }
  writeFileSync(OUT, JSON.stringify(all, null, 2))
  chmodSync(OUT, 0o600)
  console.log(`✓ isr2 ${part} seed: ${JSON.stringify(counts)} (rows ${[...inserted.values()].reduce((a, b) => a + b, 0)}, purged ${purged})`)
}

/** A neutral product drawing (no network): a rounded square in the product's colour with its kind written on it. */
const THUMB_COLOURS: Record<string, string> = { jacket: '#3b4252', gloves: '#b23a3a', helmet: '#e5e7eb', vest: '#f2c418', trousers: '#7b8088', boots: '#6b4a2f', bag: '#4f7a4a', keyring: '#6b7a3a' }
export function photo(kind: string): string {
  const fill = THUMB_COLOURS[kind] ?? '#9ca3af'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="#f3f4f6"/><rect x="40" y="40" width="120" height="120" rx="18" fill="${fill}"/><text x="100" y="186" font-family="Inter, sans-serif" font-size="18" text-anchor="middle" fill="#374151">${kind}</text></svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}
