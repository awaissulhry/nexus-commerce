// counts.ts — the data pack's CHECK (BUILD-BRIEF § 5; lane BASE, owr-b-48). READ ONLY: it never writes to the database.
//
//   tsx seed-proto/counts.ts snapshot <database-url> <out.json>
//       every table of the database: its row count and, per row, a fingerprint (md5 of the row, without the columns rule 9 lets change)
//   tsx seed-proto/counts.ts compare <database-url> <before.json> <after-out.json> [--second-run] [--pack-list <DELETE-LIST.md>]
//       snapshots again and compares: the pack may only ADD rows. A row that was there must keep its fingerprint — except the two
//       changes rule 9 allows (the number series counters; company SCA's portal name) — and no row may go. --second-run: nothing at all
//       may be added or changed (the pack is idempotent). Exit 1 on any problem; the growth per table is printed either way.
//       --pack-list (owr-b-53, a ROUND 2 over round 1): a row of the PACK'S OWN may change — its id is seedUuid('proto', its key) as
//       the pack's delete list names it (checked): "pack rows moved"; or it is the keeper's BrandOrderProduction row of a pack order
//       (seed:proto-keep makes it with an app id): "keeper moved". Every other row stays as strict as before (an Owner order's row
//       too); a pack row may still never GO; --second-run stays strict for all. The keeper's OutboxEvent is volatile; its AuditLog
//       rows are growth (a problem only on --second-run, where the keeper writes none).
//
// The URL: a loopback PostgreSQL, read as the database owner (`postgresql://postgres@127.0.0.1:5442/<db>`) so row-level security hides
// nothing. The session is read only (default_transaction_read_only).
import { readFileSync, writeFileSync } from 'node:fs'
import pg from 'pg'
import { seedUuid } from '../src/seeding'
import { PROTO_NAMESPACE } from './_proto'

/**
 * Rule 9 (BUILD-BRIEF § 2): the only Owner rows the pack may change, and which columns. The number series move on when the pack issues
 * a document number (as any new document does). Company SCA's portal name is the Owner's 2A ("Seed Factory A"): 10-people writes it in
 * CompanyBranding.portalLabel of company A (the lead, 12-02) — never Company.tradeName ("Seed A" stays in the office bar). `where`: only
 * the rows whose column has that value may change those columns; every other row of the table keeps every column.
 */
export const ALLOWED: Readonly<Record<string, { readonly columns: readonly string[]; readonly where?: { readonly column: string; readonly value: string } }>> = {
  NumberSeries: { columns: ['nextValue', 'lastIssuedDate', 'version', 'updatedAt'] },
  CompanyBranding: { columns: ['portalLabel', 'version', 'updatedAt'], where: { column: 'companyId', value: seedUuid('seed', 'company:A') } },
  // owr-s1-pack4 (ROUND 4; the Owner's choice through the lead, 2026-12-04): Seed Racing's Factory designer (Dina, as P), written by
  // 70-round4 ONLY when none is named — never an Owner's choice overwritten. That one row, those columns only.
  PortalSettings: { columns: ['factoryDesignerId', 'factoryDesignerSetAt', 'version', 'updatedAt'], where: { column: 'partyId', value: seedUuid('seed', 'party:P1') } },
}

/**
 * Tables the running app changes on its own (a session's last use, the outbox worker, rate counters): reported, never a failure. On a
 * dry-run copy nothing runs, so they stay equal there too.
 */
export const VOLATILE: ReadonlySet<string> = new Set(['Session', 'OutboxEvent', 'IntegrationCall', 'IntegrationAccount', 'JobRun', 'CronRun'])

interface TableSnap {
  readonly count: number
  /** id → fingerprint, for a table with an `id` column. */
  readonly rows?: Record<string, string>
  /** For a table without `id`: one fingerprint of all its rows. */
  readonly all?: string
}
export type Snapshot = Record<string, TableSnap>

function urlOf(value: string | undefined): string {
  if (!value) throw new Error('counts: give the database URL (postgresql://postgres@127.0.0.1:5442/<db>).')
  const host = new URL(value).hostname
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') throw new Error(`counts: ${host} is not this machine — a loopback database only.`)
  return value
}

export async function snapshot(url: string): Promise<Snapshot> {
  const client = new pg.Client({ connectionString: url, options: '-c default_transaction_read_only=on' })
  await client.connect()
  try {
    const tables = (await client.query<{ name: string; hasId: boolean }>(
      `SELECT t.table_name AS name, EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'id') AS "hasId"
         FROM information_schema.tables t WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> '_prisma_migrations' ORDER BY 1`,
    )).rows
    const snap: Snapshot = {}
    for (const table of tables) {
      const quoted = `"public"."${table.name.replace(/"/g, '""')}"`
      const allowed = ALLOWED[table.name]
      const drop = allowed ? allowed.columns : []
      if (table.hasId) {
        // A row rule 9 does not name (its `where`) keeps every column in its fingerprint.
        const rows = (
          await client.query<{ id: string; h: string }>(
            `SELECT t.id::text AS id, CASE WHEN $2::text IS NULL OR (to_jsonb(t) ->> $2::text) = $3::text THEN md5((to_jsonb(t) - $1::text[])::text) ELSE md5(to_jsonb(t)::text) END AS h FROM ${quoted} t`,
            [drop, allowed?.where?.column ?? null, allowed?.where?.value ?? null],
          )
        ).rows
        snap[table.name] = { count: rows.length, rows: Object.fromEntries(rows.map((row) => [row.id, row.h])) }
      } else {
        const row = (await client.query<{ n: string; h: string | null }>(`SELECT count(*)::text AS n, md5(string_agg(h, ',' ORDER BY h)) AS h FROM (SELECT md5(to_jsonb(t)::text) AS h FROM ${quoted} t) x`)).rows[0]!
        snap[table.name] = { count: Number(row.n), all: row.h ?? '' }
      }
    }
    return snap
  } finally {
    await client.end()
  }
}

/**
 * owr-b-53: the pack's own ids from its delete list (`seed:proto --write-list`, `| # | Table | Key | Id | File |`). Each id must be
 * seedUuid('proto', its key): a list can never make a row that is not the pack's "the pack's".
 */
export function packIdsOf(deleteList: string): Set<string> {
  const ids = new Set<string>()
  for (const line of deleteList.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim())
    if (cells.length < 7 || !/^\d+$/.test(cells[1]!)) continue
    const [key, id] = [cells[3]!, cells[4]!]
    const own = seedUuid(PROTO_NAMESPACE, key)
    if (id !== own) throw new Error(`counts: the pack list names ${id} for ${key}, but the pack's id of ${key} is ${own}.`)
    ids.add(id)
  }
  if (ids.size === 0) throw new Error('counts: the pack list names no row (give the DELETE-LIST.md of seed:proto --write-list).')
  return ids
}

/** owr-b-53: the keeper's rows of the pack's orders (seed:proto-keep makes them with the app's ids): the pack's own too. */
export async function keeperRowsOf(url: string, packIds: ReadonlySet<string>): Promise<string[]> {
  const client = new pg.Client({ connectionString: url, options: '-c default_transaction_read_only=on' })
  await client.connect()
  try {
    const rows = await client.query<{ id: string }>(
      `SELECT id::text AS id FROM "BrandOrderProduction" WHERE "salesOrderId" = ANY($1::uuid[]) AND key = 'brand-production:' || "salesOrderId"::text`,
      [[...packIds]],
    )
    return rows.rows.map((row) => row.id)
  } finally {
    await client.end()
  }
}

/** owr-b-53: the rows a round 2 may move — the pack's own (`packIdsOf`) and the keeper's rows of its orders (`keeperRowsOf`). */
export interface PackRows {
  readonly pack: ReadonlySet<string>
  readonly keeper: ReadonlySet<string>
}

interface Report {
  readonly growth: [string, number][]
  readonly problems: string[]
  readonly volatile: string[]
  /** owr-b-53: with a pack list — the pack's own rows that changed, per table (never a problem; --second-run: they are problems). */
  readonly packMoved?: [string, number][]
  /** owr-b-53: with a pack list — the keeper's rows of the pack's orders that changed, per table (the same rule). */
  readonly keeperMoved?: [string, number][]
}

export function compareSnapshots(before: Snapshot, after: Snapshot, secondRun: boolean, own?: PackRows): Report {
  const growth: [string, number][] = []
  const problems: string[] = []
  const volatile: string[] = []
  const packMoved: [string, number][] = []
  const keeperMoved: [string, number][] = []
  for (const [name, now] of Object.entries(after)) {
    const was = before[name] ?? { count: 0, rows: {} }
    const added = now.count - was.count
    const where = VOLATILE.has(name) ? volatile : problems
    if (added !== 0) growth.push([name, added])
    if (secondRun && added !== 0) where.push(`${name}: ${added > 0 ? '+' : ''}${added} row(s) on the second run (the pack must add nothing)`)
    if (was.rows && now.rows) {
      let changed = 0
      let gone = 0
      let moved = 0
      let kept = 0
      for (const [id, fingerprint] of Object.entries(was.rows)) {
        if (!(id in now.rows)) gone += 1
        else if (now.rows[id] !== fingerprint) {
          if (!secondRun && own?.pack.has(id)) moved += 1
          else if (!secondRun && own?.keeper.has(id)) kept += 1
          else changed += 1
        }
      }
      if (moved > 0) packMoved.push([name, moved])
      if (kept > 0) keeperMoved.push([name, kept])
      if (gone > 0) where.push(`${name}: ${gone} row(s) that were there are GONE`)
      if (changed > 0) where.push(`${name}: ${changed} row(s) that were there CHANGED${ALLOWED[name] ? ` (beyond ${ALLOWED[name]!.columns.join(', ')})` : ''}`)
    } else if (was.all !== undefined && now.all !== undefined && now.count === was.count && now.all !== was.all) where.push(`${name}: rows changed (a table without id)`)
    else if (added < 0) where.push(`${name}: ${-added} row(s) gone`)
  }
  for (const name of Object.keys(before)) if (!(name in after)) problems.push(`${name}: the table is gone`)
  return { growth, problems, volatile, ...(own ? { packMoved, keeperMoved } : {}) }
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, url, a, b, ...rest] = argv
  if (command === 'snapshot' && a) {
    const snap = await snapshot(urlOf(url))
    writeFileSync(a, JSON.stringify(snap))
    console.log(`counts: ${Object.keys(snap).length} table(s), ${Object.values(snap).reduce((n, t) => n + t.count, 0)} row(s) → ${a}`)
    return 0
  }
  if (command === 'compare' && a && b) {
    const before = JSON.parse(readFileSync(a, 'utf8')) as Snapshot
    const after = await snapshot(urlOf(url))
    writeFileSync(b, JSON.stringify(after))
    const listAt = rest.indexOf('--pack-list')
    let own: PackRows | undefined
    if (listAt >= 0) {
      const listPath = rest[listAt + 1]
      if (!listPath) throw new Error('counts: --pack-list needs the DELETE-LIST.md of this run.')
      const pack = packIdsOf(readFileSync(listPath, 'utf8'))
      own = { pack, keeper: new Set(await keeperRowsOf(urlOf(url), pack)) }
    }
    const report = compareSnapshots(before, after, rest.includes('--second-run'), own)
    console.log(`counts: growth in ${report.growth.length} table(s)`)
    for (const [name, added] of report.growth.sort((x, y) => x[0].localeCompare(y[0]))) console.log(`  ${name.padEnd(40)} ${added > 0 ? '+' : ''}${added}`)
    if (report.packMoved) console.log(`counts: pack rows moved in ${report.packMoved.length} table(s) (the pack's own: allowed)`)
    for (const [name, moved] of report.packMoved ?? []) console.log(`  ${name.padEnd(40)} ${moved} moved`)
    if (report.keeperMoved) console.log(`counts: keeper moved in ${report.keeperMoved.length} table(s) (the keeper's rows of the pack's orders: allowed)`)
    for (const [name, moved] of report.keeperMoved ?? []) console.log(`  ${name.padEnd(40)} ${moved} moved`)
    for (const line of report.volatile) console.log(`  (volatile, the running app's own) ${line}`)
    for (const line of report.problems) console.error(`  PROBLEM ${line}`)
    console.log(report.problems.length === 0 ? 'counts: ok — only growth; the rows that were there are as they were (rule 9 aside)' : `counts: ${report.problems.length} problem(s)`)
    return report.problems.length === 0 ? 0 : 1
  }
  console.error('Usage: tsx seed-proto/counts.ts snapshot <url> <out.json> | compare <url> <before.json> <after-out.json> [--second-run] [--pack-list <DELETE-LIST.md>]')
  return 2
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: Error) => {
      console.error(error.message)
      process.exit(1)
    },
  )
}
