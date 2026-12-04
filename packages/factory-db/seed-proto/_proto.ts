import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { FactoryClient, FactoryDatabase } from '../src/client'
import type { Prisma } from '../src/generated/prisma/client'
import { seedFileKey, seedFileKeyProblem } from '../src/seed-files'
import { seedUuid } from '../src/seeding'

/**
 * The data pack's runner core (design/data-like-prototype-2026-12-02: plan.md step 1, BUILD-BRIEF.md § 1-2; lane BASE, owr-b-48).
 *
 * The pack gives a test server data like the design prototype's, ADDITIVELY: the Owner's rows stay as they are. Each lane writes ONE
 * file here, `<NN>-<lane>.ts`, run in name order (10-people · 20-products · 30-orders · 40-floor · 50-shipping · 60-chat), each exporting
 * `export async function run(ctx: ProtoContext): Promise<void>`. `npm run seed:proto -w @nexus/factory-db` runs them (src/cli.ts:
 * the seed's own database guard: a loopback `factory_test…` database or the worktree's own `factory_<folder>`, so from wt/owner-test
 * `factory_owner_test`). The file bytes: `npm run seed:proto-files -w @nexus/factory-api`. The check: `seed-proto/counts.ts`.
 *
 * THE RULES (BUILD-BRIEF § 2; each one broke someone before):
 *   1. Never call a base `seed()` and never write with the namespace 'seed': read the Owner's rows by `ctx.base(key)` or a natural key;
 *      write only rows whose id is `ctx.key(key)`, through `ctx.put` (it records them for the delete list).
 *   2. Idempotent, and NEVER an upsert (the lead 12-02, S2's find: an append-only table's BEFORE INSERT guard fires again on a native
 *      ON CONFLICT, and `update: {}` may still touch @updatedAt on a frozen row): `ctx.put` FINDS the row by the pack's id, skips it when
 *      it is there, else the lane's `create(id)` makes it. A second run changes nothing and adds nothing.
 *   3. Times relative to the run (`ctx.ago(…)`), written once (a found row is never written again). Never `seedAt`.
 *   4. The database's guards decide the order of writes; never switch a trigger off.
 *   5. A floor row that names a worker needs that worker's acknowledgement of the WORKER_FLOOR notice in force.
 *   6. The walls hold in the data (a design page shared only with its party; measurement pages never FLOOR; `priced: false` …).
 *   7. No plain SQL, no session made by SQL, no change to the ot.* people or their two-factor.
 *   8. Made-up only.
 *   9. The only Owner rows the pack may change: the number series counters, company SCA's portal name, and Seed Racing's Factory designer when none is named (counts.ts allows these three).
 */

export const PROTO_NAMESPACE = 'proto'
export const BASE_NAMESPACE = 'seed'
export const PROTO_DIR = new URL('.', import.meta.url)

/** A time before the run's moment. */
export interface Ago {
  readonly days?: number
  readonly hours?: number
  readonly minutes?: number
}

/** One row the pack wrote (for the delete list): its table, its key, its id, the file that wrote it. */
export interface PutRecord {
  readonly table: string
  readonly key: string
  readonly id: string
  readonly file: string
}

export interface ProtoContext {
  /** The database (the runtime login: row-level security is real). Prefer `inTenant`. */
  readonly db: FactoryDatabase
  /** The base seed's tenant ('seed'), company A (SCA) and site A1: the pack writes into them. */
  readonly tenantId: string
  readonly companyA: string
  readonly siteA1: string
  /** The run's own moment: every time of the pack is relative to it (`ago`). */
  readonly now: Date
  /** The pack's id of one of ITS rows: `seedUuid('proto', key)`. */
  key(key: string): string
  /** The id of one of the Owner's base seed rows (read it, never write it): `seedUuid('seed', key)`. */
  base(key: string): string
  /** A moment before `now`. */
  ago(span: Ago): Date
  /** Work in the tenant's office scope as `actorId` (default: the base seed's office person, `base('actor')`). */
  inTenant<T>(work: (client: FactoryClient) => Promise<T>, actorId?: string): Promise<T>
  /**
   * ONE row of the pack, written at most once: FINDS it by `key(key)` in `table` (the Prisma model's name, e.g. 'SalesOrder') with this
   * scoped client; when it is there, nothing is written; else `create(id)` makes it (the lane's own typed `client.<model>.create`, never
   * an upsert). Either way the row is on the delete list. `key` is the shared key (BUILD-BRIEF § 3, e.g. 'order:0100').
   */
  put(client: FactoryClient, table: string, key: string, create: (id: string) => Promise<unknown>): Promise<{ readonly id: string; readonly created: boolean }>
  /**
   * Writes the StoredFile row of ONE file of the pack (through `put`, so it is on the delete list): its id `key(input.key)`, its name,
   * type, size and SHA-256 from the lane's manifest row (`files/manifest-<lane>.json`, the same key), its storage key by the files
   * platform's rule (seed-files.ts seedFileKey), the base seed's FAKE store account, AVAILABLE, uploaded at `input.at` (default a day
   * ago). Found by its id → not written again (rule 2). The walls (rule 6): `priced` false unless said; PARTNER / LINK need `partyId`;
   * FLOOR needs `floorSiteId`. `npm run seed:proto-files`
   * then puts its bytes.
   */
  putFile(client: FactoryClient, input: ProtoFileInput): Promise<{ readonly id: string }>
}

/** One file of the pack (ctx.putFile). */
export interface ProtoFileInput {
  /** The lane of its manifest: `files/manifest-<lane>.json`. */
  readonly lane: string
  /** The manifest row's key (BUILD-BRIEF § 3: e.g. 'page:0100:1', 'img:style:suit-redBlack:FRONT'). */
  readonly key: string
  readonly companyId: string | null
  readonly recordType: string
  readonly recordId: string
  readonly kind: Prisma.StoredFileCreateManyInput['kind']
  readonly visibility?: readonly ('OFFICE' | 'FLOOR' | 'PARTNER' | 'LINK')[]
  readonly partyId?: string | null
  readonly floorSiteId?: string | null
  readonly priced?: boolean
  /** When it was uploaded (default `ago({ days: 1 })`). */
  readonly at?: Date
  /** Who uploaded it (default the base seed's office person; null: the tenant's system — a floor upload names no person). */
  readonly createdById?: string | null
  /** Any other StoredFile column (category, …); never the id, the bytes' facts or the key. */
  readonly more?: Omit<Partial<Prisma.StoredFileCreateManyInput>, 'id' | 'originalName' | 'contentType' | 'sizeBytes' | 'sha256' | 'storageKey' | 'storeAccountId'>
}

/** One row of a lane's manifest (the bytes' facts). */
export interface ProtoManifestRow {
  readonly key: string
  readonly path: string
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
}

const manifests = new Map<string, Map<string, ProtoManifestRow>>()
/** A lane's manifest row by its key (read once per process). */
export function manifestRow(lane: string, key: string, dir: URL = PROTO_DIR): ProtoManifestRow {
  let rows = manifests.get(`${dir.pathname}:${lane}`)
  if (!rows) {
    const path = join(dir.pathname, 'files', `manifest-${lane}.json`)
    if (!existsSync(path)) throw new Error(`seed-proto: no files/manifest-${lane}.json`)
    rows = new Map((JSON.parse(readFileSync(path, 'utf8')) as ProtoManifestRow[]).map((row) => [row.key, row]))
    manifests.set(`${dir.pathname}:${lane}`, rows)
  }
  const row = rows.get(key)
  if (!row) throw new Error(`seed-proto: files/manifest-${lane}.json has no row ${key}`)
  return row
}

/** One pack file: its name and its `run`. */
export interface ProtoFile {
  readonly name: string
  readonly run: (ctx: ProtoContext) => Promise<void>
}

/** The pack's files in run order: `<two digits>-<name>.ts` in this folder (never `_proto.ts`, the counts check or the files folder). */
export const protoFileNames = (dir: URL = PROTO_DIR): string[] =>
  readdirSync(dir)
    .filter((name) => /^\d{2}-[a-z0-9-]+\.ts$/.test(name))
    .sort()

export async function loadProtoFiles(dir: URL = PROTO_DIR): Promise<ProtoFile[]> {
  const files: ProtoFile[] = []
  for (const name of protoFileNames(dir)) {
    const module = (await import(pathToFileURL(join(dir.pathname, name)).href)) as { run?: ProtoFile['run'] }
    if (typeof module.run !== 'function') throw new Error(`seed-proto/${name}: exports no \`run(ctx)\`.`)
    files.push({ name, run: module.run })
  }
  return files
}

const MINUTE_MS = 60_000

/** The context of one run (exported for the tests). `records` collects every `put`, in run order. */
export function protoContext(db: FactoryDatabase, now: Date, records: PutRecord[], file: () => string, dir: URL = PROTO_DIR): ProtoContext {
  const base = (key: string) => seedUuid(BASE_NAMESPACE, key)
  const key = (k: string) => seedUuid(PROTO_NAMESPACE, k)
  const tenantId = base('tenant')
  const seen = new Set<string>()
  const ctx: ProtoContext = {
    db,
    tenantId,
    companyA: base('company:A'),
    siteA1: base('site:A1'),
    now,
    key,
    base,
    ago: ({ days = 0, hours = 0, minutes = 0 }) => new Date(now.getTime() - ((days * 24 + hours) * 60 + minutes) * MINUTE_MS),
    inTenant: (work, actorId = base('actor')) => db.withScope({ audience: 'office', tenantId, actorId }, work),
    async put(client, table, k, create) {
      const id = key(k)
      const delegate = (client as unknown as Record<string, { findUnique?: (args: unknown) => Promise<unknown> }>)[table.charAt(0).toLowerCase() + table.slice(1)]
      if (!delegate?.findUnique) throw new Error(`seed-proto put: ${table} is not a model of the client (its Prisma name, e.g. 'SalesOrder').`)
      const found = await delegate.findUnique({ where: { id }, select: { id: true } })
      if (!found) await create(id)
      const seenKey = `${table}:${id}`
      if (!seen.has(seenKey)) {
        seen.add(seenKey)
        records.push({ table, key: k, id, file: file() })
      }
      return { id, created: !found }
    },
    async putFile(client, input) {
      const bytes = manifestRow(input.lane, input.key, dir)
      const visibility = [...(input.visibility ?? ['OFFICE'])]
      if ((visibility.includes('PARTNER') || visibility.includes('LINK')) && !input.partyId) throw new Error(`seed-proto putFile ${input.key}: PARTNER / LINK needs its partyId (a file is shared with ONE party).`)
      if (visibility.includes('FLOOR') && !input.floorSiteId) throw new Error(`seed-proto putFile ${input.key}: FLOOR needs its floorSiteId.`)
      const at = input.at ?? ctx.ago({ days: 1 })
      const id = key(input.key)
      const row: Prisma.StoredFileCreateManyInput = {
        ...input.more,
        id,
        companyId: input.companyId,
        recordType: input.recordType,
        recordId: input.recordId,
        kind: input.kind,
        originalName: bytes.originalName,
        contentType: bytes.contentType,
        sizeBytes: bytes.sizeBytes,
        sha256: bytes.sha256,
        storeAccountId: base('files:account:r2'),
        storageKey: seedFileKey({ tenantId, companyId: input.companyId, kind: input.kind, at, random: key(`files:key:${input.key}`) }),
        status: 'AVAILABLE',
        availableAt: at,
        visibility,
        partyId: input.partyId ?? null,
        floorSiteId: input.floorSiteId ?? null,
        priced: input.priced ?? false,
        createdAt: at,
        updatedAt: at,
        createdById: input.createdById === undefined ? base('actor') : input.createdById,
      }
      const problem = seedFileKeyProblem(tenantId, row)
      if (problem) throw new Error(`seed-proto putFile ${input.key}: ${problem}`)
      const { id: fileId } = await ctx.put(client, 'StoredFile', input.key, () => client.storedFile.create({ data: row, select: { id: true } }))
      return { id: fileId }
    },
  }
  return ctx
}

export interface ProtoOutcome {
  readonly files: readonly string[]
  readonly records: readonly PutRecord[]
}

/**
 * Runs the pack: refuses unless the base seed is there (its tenant), then each file in order. `now` is the run's moment
 * (default: the clock now). The caller holds the database guard (src/cli.ts `seed-proto`).
 */
export async function runProto(db: FactoryDatabase, options: { readonly now?: Date; readonly files?: readonly ProtoFile[] } = {}): Promise<ProtoOutcome> {
  const now = options.now ?? new Date()
  const tenantId = seedUuid(BASE_NAMESPACE, 'tenant')
  const tenant = await db.withScope({ audience: 'platform' }, (client) => client.tenant.findUnique({ where: { id: tenantId }, select: { id: true, status: true } }))
  if (!tenant) throw new Error("seed:proto: the base seed's tenant is not in this database — run `npm run seed -w @nexus/factory-db` first.")
  const files = options.files ?? (await loadProtoFiles())
  const records: PutRecord[] = []
  let current = ''
  const ctx = protoContext(db, now, records, () => current)
  for (const file of files) {
    current = file.name
    await file.run(ctx)
  }
  return { files: files.map((file) => file.name), records }
}

/** The delete list: the pack's rows, last written first (the order a delete must take), as markdown. */
export function deleteListOf(records: readonly PutRecord[]): string {
  const rows = [...records].reverse()
  return [
    '# DELETE-LIST — the data pack\'s rows, last written first (generated by `npm run seed:proto -w @nexus/factory-db -- --write-list`)',
    '',
    'Delete in THIS order (a row before the rows it points at). The undo of a whole run is the restore of the dump taken before it',
    '(plan.md § "Undo"); this list is for removing the pack\'s own rows. Never by hand-written SQL on the Owner\'s database.',
    '',
    `${rows.length} row(s).`,
    '',
    '| # | Table | Key | Id | File |',
    '|---|---|---|---|---|',
    ...rows.map((row, index) => `| ${index + 1} | ${row.table} | ${row.key} | ${row.id} | ${row.file} |`),
    '',
  ].join('\n')
}

export const writeDeleteList = (records: readonly PutRecord[], dir: URL = PROTO_DIR): string => {
  const path = join(dir.pathname, 'DELETE-LIST.md')
  writeFileSync(path, deleteListOf(records))
  return path
}
