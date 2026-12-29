import type { Prisma } from '@nexus/factory-db'
import { heldGrains, type Grain } from '@nexus/factory-domain/auth/grains/grains'
import { IMPORTS_APPLY, IMPORTS_RUN } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { IMPORT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { cellMetaOf, type NumberFormat } from '@nexus/factory-domain/imports/cells'
import type { ImportNote, RowAction } from '@nexus/factory-domain/imports/importer'
import { importMachine, sheetTypeProblem, type CsvEncoding, type ImportMode, type RowOutcome } from '@nexus/factory-domain/imports/job'
import { command, type CommandCaller, type CommandTx } from '../../core/command'
import { actorOf, type OfficeContext, type RequestContext } from '../../core/context'
import { ApiError } from '../../core/errors'
import { requestUpload } from '../files/files'
import type { FilesRuntime } from '../files/service'
import { asksOf, dayWhere, filterWhere } from '../list-filters/where' // N33
import { passChecks } from '../overrides/overrides'
import type { JobView, RowView } from './contract'
import { processImporters, type ImportAdapter } from './registry'
import { takenAt, takenBack } from './taken-back'
import { adapterRefusals, importsWall as wallOfImports, maySeeImport, startHeld } from './who'

/**
 * Import jobs for the office (plan A1 W0-22; feature PLT-176): start an import with its sheet, see jobs and their plans,
 * download the error file, apply a plan, cancel. The dry run and the apply run in the worker (worker.ts). Every write
 * goes through command() with its audit row; every read checks the job's company with can() (or scopeWhere for lists)
 * and the importer's own permissions (registry.ts).
 *
 *   start    POST /imports: the importer, the company, the mode and the reading options, and the sheet announced as a
 *            file upload (files.requestUpload: the sheet is a StoredFile owned by the job, kind DOCUMENT; the caller
 *            also needs files.upload) → imports.create (UPLOADED; the caller's money grains kept on the job) → the
 *            presigned upload. The client sends the bytes and confirms with POST /files/:fileId/complete: the file's
 *            `file.available` starts the dry run. A repeated Idempotency-Key is not answered from a receipt here (the
 *            job and its file are two writes): a repeat makes a second job, harmless until a sheet is uploaded to it.
 *   apply    imports.apply: the importer's permission and the grains of every mapped money column, checked against the
 *            person who applies (the worker writes as the system) → APPLYING + import.apply_requested.
 *            owr-b-67 (BLOCKS.md A7): with `override` ("Import anyway…"), the kit's passChecks over the job's warning codes (a
 *            code of the job it does not name → 409 `override/<CODE>`; its audit row carries `after.overridden`), and the
 *            override is kept on the job (overrideCodes, overrideReason), so a retry or "Apply again" keeps it. Without one,
 *            the job keeps what it had; the warned rows the override does not pass are skipped (worker.ts, needs_override).
 */

export const JOB_SELECT = {
  id: true,
  companyId: true,
  importerKey: true,
  fileId: true,
  sheetName: true,
  encoding: true,
  numberFormat: true,
  mapping: true,
  layout: true,
  grains: true,
  status: true,
  mode: true,
  rowCount: true,
  createCount: true,
  updateCount: true,
  unchangedCount: true,
  errorCount: true,
  warningCount: true,
  overrideCodes: true,
  overrideReason: true,
  appliedCount: true,
  skippedCount: true,
  issues: true,
  error: true,
  plannedAt: true,
  applyRequestedAt: true,
  appliedAt: true,
  cancelledAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
  file: { select: { originalName: true, status: true } },
} as const satisfies Prisma.ImportJobSelect

export type JobRow = Prisma.ImportJobGetPayload<{ select: typeof JOB_SELECT }>

const iso = (date: Date | null): string | null => (date === null ? null : toUtcIso(date))

/** The columns a job's layout mapped (what the dry run read). */
export interface Layout {
  readonly format: 'csv' | 'xlsx'
  readonly sheet: string | null
  readonly sheets: readonly string[]
  readonly encoding: CsvEncoding | null
  readonly delimiter: string | null
  readonly headers: readonly string[]
  readonly columns: readonly { readonly index: number; readonly header: string; readonly column: string }[]
  readonly ignored: readonly { readonly index: number; readonly header: string; readonly reason: string }[]
  /** What another program's file left open and the import settled (ShapedSheet). */
  readonly notes?: readonly ImportNote[]
}

export const layoutOf = (row: { readonly layout: unknown }): Layout | null => (row.layout ?? null) as Layout | null

/** `takenBackAt`: when it was taken back (./taken-back.ts); the reads ask it, a job that just moved was not. */
export function viewOf(row: JobRow, takenBackAt: Date | null = null): JobView {
  return {
    id: row.id,
    companyId: row.companyId,
    importerKey: row.importerKey,
    importerLabel: processImporters().get(row.importerKey)?.importer.label ?? null,
    fileId: row.fileId,
    fileName: row.file.originalName,
    fileStatus: row.file.status,
    sheetName: row.sheetName,
    encoding: row.encoding as CsvEncoding | null,
    numberFormat: row.numberFormat as NumberFormat,
    mapping: (row.mapping ?? null) as Record<string, string | null> | null,
    layout: row.layout ?? null,
    status: row.status,
    mode: row.mode,
    rowCount: row.rowCount,
    createCount: row.createCount,
    updateCount: row.updateCount,
    unchangedCount: row.unchangedCount,
    errorCount: row.errorCount,
    warningCount: row.warningCount,
    overrideCodes: row.overrideCodes,
    overrideReason: row.overrideReason,
    appliedCount: row.appliedCount,
    skippedCount: row.skippedCount,
    issues: (row.issues ?? null) as Issue[] | null,
    error: row.error,
    plannedAt: iso(row.plannedAt),
    applyRequestedAt: iso(row.applyRequestedAt),
    appliedAt: iso(row.appliedAt),
    cancelledAt: iso(row.cancelledAt),
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    updatedAt: toUtcIso(row.updatedAt),
    createdById: row.createdById,
    canTakeBack: row.status === 'APPLIED' && row.appliedCount > 0 && processImporters().get(row.importerKey)?.takeBack !== undefined,
    takenBackAt: iso(takenBackAt),
  }
}

function contextOf(caller: CommandCaller): RequestContext {
  if (!caller.factoryContext) throw new ApiError('unauthenticated')
  return caller.factoryContext
}

export const officeActor = (caller: CommandCaller): Actor => actorOf(contextOf(caller))

/** The importer, for the caller; an unknown key is a 400 at start and "not found" for a job. */
function adapterOf(key: string): ImportAdapter | undefined {
  return processImporters().get(key)
}

/** May see this job (./who.ts). */
const maySee = (actor: Actor, adapter: ImportAdapter | undefined, row: Pick<JobRow, 'companyId' | 'createdById' | 'layout'>): boolean =>
  maySeeImport(actor, adapter, { companyId: row.companyId, createdById: row.createdById, columns: mappedColumns(layoutOf(row)) })

/** The job as the caller may see it; anything else is not found. */
export async function readVisible(caller: CommandCaller, jobId: string): Promise<{ row: JobRow; adapter: ImportAdapter }> {
  if (!isUuid(jobId)) throw new NotFoundError('Import not found.', 'Questa importazione non si trova.')
  const row = await caller.withClient((client) => client.importJob.findUnique({ where: { id: jobId }, select: JOB_SELECT }))
  const adapter = row ? adapterOf(row.importerKey) : undefined
  if (!row || !adapter || !maySee(officeActor(caller), adapter, row)) throw new NotFoundError('Import not found.', 'Questa importazione non si trova.')
  return { row, adapter }
}

/**
 * Whether this person opens the sheet of an import (platform/files asks it for a file of an ImportJob): who sees the import, and always who
 * started it, for they send it. Null: there is no such import (yet: its sheet is announced first).
 */
export async function opensSheetOf(caller: CommandCaller, jobId: string): Promise<boolean | null> {
  const row = isUuid(jobId) ? await caller.withClient((client) => client.importJob.findUnique({ where: { id: jobId }, select: JOB_SELECT })) : null
  if (!row) return null
  const actor = officeActor(caller)
  return (actor.userId !== undefined && row.createdById === actor.userId) || maySee(actor, adapterOf(row.importerKey), row)
}

/** The columns a job's layout maps (the dry run's reading of the sheet). */
export const mappedColumns = (layout: Layout | null): string[] => (layout?.columns ?? []).map((entry) => entry.column)

export const NEEDS_MORE = 'This import needs more than your roles give here: see the issues.'
const NEEDS_MORE_IT = 'Per questa importazione ti serve di più di ciò che il tuo ruolo permette qui: leggi i punti sotto.'
/** The refusal of an import that needs more than the person's roles give, with each point. */
export const needsMore = (refusals: readonly Issue[]): DomainError => new DomainError('forbidden', NEEDS_MORE, refusals, { en: NEEDS_MORE, it: NEEDS_MORE_IT })

/** The grains a person lacks for the money columns a job maps, as issues (empty: they may). */
export function unheldGrainIssues(adapter: ImportAdapter, layout: Layout | null, held: ReadonlySet<Grain> | readonly string[]): Issue[] {
  const has = (grain: Grain) => (held instanceof Set ? held.has(grain) : (held as readonly string[]).includes(grain))
  return (layout?.columns ?? []).flatMap(({ header, column }) => {
    const grain = adapter.importer.columns[column]?.grain
    return grain && !has(grain)
      ? [{ path: `column/${column}`, ...inWords(`The column "${header}" holds ${grain} values (the ${grain} money grain), which may not be imported without that grain.`, `La colonna "${header}" contiene importi che non puoi vedere: non puoi importarli. Toglila, o chiedi a chi li vede.`) }]
      : []
  })
}

// ---- reads ------------------------------------------------------------------------------------------------------------

export function listImporters(caller: CommandCaller) {
  const actor = officeActor(caller)
  return processImporters()
    .list()
    .filter((adapter) => can(actor, adapter.viewPermission) || can(actor, adapter.permission))
    .map(({ importer }) => ({
      key: importer.key,
      label: importer.label,
      description: importer.description,
      columns: Object.entries(importer.columns).map(([name, column]) => {
        const meta = cellMetaOf(column.type)
        return {
          name,
          label: column.label,
          aliases: [...(column.aliases ?? [])],
          required: column.required === true,
          grain: column.grain ?? null,
          describe: meta?.describe ?? null,
          values: meta?.values ? [...meta.values] : null,
          description: column.description ?? null,
        }
      }),
      keyColumns: [...importer.keyColumns],
      maxRows: importer.maxRows,
      zip: importer.file?.zip === true,
    }))
}

export async function getImport(caller: CommandCaller, jobId: string): Promise<JobView> {
  const { row } = await readVisible(caller, jobId)
  return viewOf(row, takenAt((await caller.withClient((client) => takenBack(client, [jobId]))).get(jobId)))
}

// ── N33: the filter bar of Recent imports ──
export function importsDoor(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** The jobs a person may see (./who.ts). */
export const importsWall = (actor: Actor): Prisma.ImportJobWhereInput => wallOfImports(actor, processImporters().list().filter((adapter) => holds(actor, adapter.viewPermission)))

const PHASE_WHERE: Readonly<Record<string, Prisma.ImportJobWhereInput>> = {
  reading: { status: 'UPLOADED' },
  planned: { status: 'PLANNED' },
  planFailed: { status: 'FAILED', plannedAt: null },
  applying: { status: 'APPLYING' },
  applyFailed: { status: 'FAILED', plannedAt: { not: null } },
  applied: { status: 'APPLIED' },
  cancelled: { status: 'CANCELLED' },
}

const barWhere = (actor: Actor, f: string | undefined): Prisma.ImportJobWhereInput =>
  filterWhere<typeof IMPORT_FILTERS, Prisma.ImportJobWhereInput>(IMPORT_FILTERS, asksOf(actor, IMPORT_FILTERS, f), {
    importer: (ask) => ({ importerKey: { in: [...ask.values] } }),
    state: (ask) => ({ OR: ask.values.map((phase) => PHASE_WHERE[phase]!) }),
    who: (ask) => ({ createdById: { in: [...ask.values] } }),
    company: (ask) => ({ companyId: { in: [...ask.values] } }),
    started: (ask) => dayWhere<Prisma.ImportJobWhereInput>(ask, { today: businessDate(new Date()), column: (at) => ({ createdAt: at as never }), zone: BUSINESS_TIME_ZONE }),
    refused: (ask) => ({ OR: ask.values.map((value) => ({ errorCount: value === 'yes' ? { gt: 0 } : 0 })) }),
  })
// ── end N33 ──

/** GET /imports, newest first. N33: the wall is asked before the cut, so a page is whole and `nextBefore` says whether there is more. */
export async function listImports(
  caller: CommandCaller,
  query: { readonly f?: string | undefined; readonly status?: JobView['status'] | undefined; readonly importerKey?: string | undefined; readonly before?: string | undefined; readonly limit?: number | undefined },
): Promise<{ jobs: JobView[]; nextBefore: string | null }> {
  const actor = officeActor(caller)
  const limit = query.limit ?? 50
  const where: Prisma.ImportJobWhereInput = {
    AND: [
      importsWall(actor),
      barWhere(actor, query.f),
      ...(query.importerKey ? [{ importerKey: query.importerKey }] : []),
      ...(query.status ? [{ status: query.status }] : []),
      ...(query.before ? [{ id: { lt: query.before } }] : []),
    ],
  }
  const rows = await caller.withClient((client) => client.importJob.findMany({ where, select: JOB_SELECT, orderBy: { id: 'desc' }, take: limit + 1 }))
  const page = rows.slice(0, limit)
  const seen = page.filter((row) => maySee(actor, adapterOf(row.importerKey), row))
  const back = await caller.withClient((client) => takenBack(client, seen.filter((row) => adapterOf(row.importerKey)?.takeBack !== undefined && row.status === 'APPLIED').map((row) => row.id)))
  return { jobs: seen.map((row) => viewOf(row, takenAt(back.get(row.id)))), nextBefore: rows.length > limit ? page[page.length - 1]!.id : null }
}

const ROW_SELECT = {
  rowNumber: true,
  action: true,
  key: true,
  recordId: true,
  errors: true,
  warnings: true,
  before: true,
  after: true,
  outcome: true,
  note: true,
  appliedAt: true,
} as const satisfies Prisma.ImportRowSelect

export async function listRows(
  caller: CommandCaller,
  jobId: string,
  query: {
    readonly action?: RowAction | undefined
    readonly outcome?: RowOutcome | undefined
    /** owr-b-67: only the rows that carry a warning. */
    readonly warned?: 'true' | undefined
    readonly after?: number | undefined
    readonly limit?: number | undefined
  },
): Promise<{ rows: RowView[]; nextAfter: number | null }> {
  await readVisible(caller, jobId)
  const limit = query.limit ?? 100
  const rows = await caller.withClient((client) =>
    client.importRow.findMany({
      where: { jobId, rowNumber: { gt: query.after ?? 0 }, ...(query.action ? { action: query.action } : {}), ...(query.outcome ? { outcome: query.outcome } : {}), ...(query.warned === 'true' ? { warningCodes: { isEmpty: false } } : {}) },
      select: ROW_SELECT,
      orderBy: { rowNumber: 'asc' },
      take: limit + 1,
    }),
  )
  const page = rows.slice(0, limit)
  return {
    rows: page.map((row) => ({
      rowNumber: row.rowNumber,
      action: row.action,
      key: row.key,
      recordId: row.recordId,
      errors: (row.errors ?? null) as RowView['errors'],
      warnings: (row.warnings ?? null) as RowView['warnings'],
      before: row.before ?? null,
      after: row.after ?? null,
      outcome: row.outcome,
      note: row.note,
      appliedAt: iso(row.appliedAt),
    })),
    nextAfter: rows.length > limit ? page[page.length - 1]!.rowNumber : null,
  }
}

const csvCell = (value: string | number): string => {
  const text = String(value)
  return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The error file (PLT-176 "download an error file"): row, column (the sheet's header), message; never a cell value. */
export async function errorsFile(caller: CommandCaller, jobId: string): Promise<{ name: string; body: string }> {
  const { row: job, adapter } = await readVisible(caller, jobId)
  const headerOf = new Map((layoutOf(job)?.columns ?? []).map((entry) => [entry.column, entry.header]))
  const rows = await caller.withClient((client) =>
    client.importRow.findMany({ where: { jobId, action: 'ERROR' }, select: { rowNumber: true, errors: true }, orderBy: { rowNumber: 'asc' } }),
  )
  // The file is read by the person who downloads it: in their language, where a row's reason has it.
  const reader = await caller.withClient((client) => client.user.findUnique({ where: { id: contextOf(caller).actorId }, select: { locale: true } }))
  const locale = reader?.locale === 'en' ? 'en' : 'it'
  const lines = [(locale === 'it' ? ['riga', 'colonna', 'motivo'] : ['row', 'column', 'message']).join(',')]
  for (const row of rows) {
    for (const issue of (row.errors ?? []) as { column?: string; message: string; words?: { en: string; it: string } }[]) {
      const column = issue.column ? (headerOf.get(issue.column) ?? adapter.importer.columns[issue.column]?.label ?? issue.column) : ''
      lines.push([row.rowNumber, column, issue.words?.[locale] ?? issue.message].map(csvCell).join(','))
    }
  }
  return { name: `import-${job.id}-errors.csv`, body: `﻿${lines.join('\r\n')}\r\n` }
}

// ---- writes -----------------------------------------------------------------------------------------------------------

export interface StartImport {
  readonly importerKey: string
  readonly companyId?: string | null | undefined
  readonly mode?: ImportMode | undefined
  readonly sheetName?: string | null | undefined
  readonly encoding?: CsvEncoding | null | undefined
  readonly numberFormat?: NumberFormat | undefined
  readonly mapping?: Readonly<Record<string, string | null>> | undefined
  readonly file: { readonly originalName: string; readonly contentType: string; readonly sizeBytes: number; readonly sha256: string }
}

export async function startImport(runtime: FilesRuntime, caller: CommandCaller, input: StartImport) {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const adapter = adapterOf(input.importerKey)
  if (!adapter) throw new ValidationError('There is no such import.', [{ path: 'body/importerKey', ...inWords('Expected the key of an importer.', 'Scegli che cosa importare.') }], 'Questo tipo di importazione non c’è.')
  const companyId = input.companyId ?? null
  const mode = input.mode ?? 'DRY_RUN'
  // Running it writes nothing yet, but its plan shows the records' current values: both of the importer's permissions.
  const named = Object.values(input.mapping ?? {}).filter((column): column is string => column !== null && Object.hasOwn(adapter.importer.columns, column))
  const { right, refusals } = startHeld(adapter, actor, companyId, named)
  if (!right) throw new ForbiddenError()
  if (mode === 'APPLY' && !can(actor, IMPORTS_APPLY, { companyId })) throw new ForbiddenError('Applying an import at once needs the right to apply imports.', 'Per importare subito ti serve il diritto di confermare le importazioni.')
  if (refusals.length > 0) throw needsMore(refusals)
  const problems: Issue[] = []
  const typeProblem = sheetTypeProblem(input.file.contentType, input.file.originalName, adapter.importer.file?.zip)
  if (typeProblem) problems.push({ path: 'body/file/contentType', message: typeProblem })
  for (const [header, column] of Object.entries(input.mapping ?? {})) {
    if (column !== null && !Object.hasOwn(adapter.importer.columns, column)) problems.push({ path: `body/mapping/${header}`, ...inWords(`This import has no column ${column}.`, `Questa importazione non ha la colonna ${column}.`) })
  }
  if (problems.length > 0) throw new ValidationError('The import cannot start.', problems, 'L’importazione non può cominciare.')

  const jobId = newId()
  const { file, upload } = await requestUpload(runtime, caller, {
    companyId,
    recordType: 'ImportJob',
    recordId: jobId,
    kind: 'DOCUMENT',
    originalName: input.file.originalName,
    contentType: input.file.contentType,
    sizeBytes: input.file.sizeBytes,
    sha256: input.file.sha256,
  })
  const grains = [...heldGrains(actor)].sort()
  const { result } = await command(caller, { name: 'imports.create', input: { ...input, jobId, fileId: file.id } }, async ({ tx, audit, now, context: writer }) => {
    const row = await tx.importJob.create({
      data: {
        id: jobId,
        companyId,
        importerKey: adapter.importer.key,
        fileId: file.id,
        sheetName: input.sheetName ?? null,
        encoding: input.encoding ?? null,
        numberFormat: input.numberFormat ?? 'it',
        ...(input.mapping ? { mapping: input.mapping as Prisma.InputJsonValue } : {}),
        grains,
        mode,
        createdAt: now,
        updatedAt: now,
        createdById: writer.audience === 'office' ? writer.actorId : null,
      },
      select: JOB_SELECT,
    })
    audit({
      recordType: 'ImportJob',
      recordId: jobId,
      companyId,
      after: { importerKey: row.importerKey, fileId: file.id, mode, sheetName: row.sheetName, encoding: row.encoding, numberFormat: row.numberFormat, mapping: input.mapping ?? null, grains },
    })
    return viewOf(row)
  })
  return { job: result, upload }
}

/**
 * owr-b-67 (BLOCKS.md A7): the warnings of a job's planned rows, one check per code (the first row's words): what "Import anyway…"
 * passes. Rows already applied are left out.
 */
async function warningChecks(tx: CommandTx, jobId: string): Promise<CheckResult[]> {
  const rows = await tx.importRow.findMany({
    where: { jobId, action: { in: ['CREATE', 'UPDATE'] }, appliedAt: null, warningCodes: { isEmpty: false } },
    select: { warnings: true },
    orderBy: { rowNumber: 'asc' },
  })
  const byCode = new Map<string, CheckResult>()
  for (const row of rows) {
    for (const warning of (row.warnings ?? []) as { code?: string; message: string; words?: { en: string; it: string } }[]) {
      if (warning.code && !byCode.has(warning.code)) byCode.set(warning.code, { code: warning.code, words: warning.message, ...(warning.words ? { said: warning.words } : {}), overridable: true })
    }
  }
  return [...byCode.values()]
}

export async function applyImport(
  caller: CommandCaller,
  jobId: string,
  input: { readonly version: number; readonly override?: OverrideInput | undefined },
  idempotencyKey?: string,
): Promise<JobView> {
  const { row: before, adapter } = await readVisible(caller, jobId)
  const context = contextOf(caller)
  const actor = actorOf(context)
  if (!can(actor, IMPORTS_APPLY, { companyId: before.companyId }) || !can(actor, adapter.permission, { companyId: before.companyId })) throw new ForbiddenError()
  const refused = unheldGrainIssues(adapter, layoutOf(before), heldGrains(actor))
  if (refused.length > 0) throw new DomainError('forbidden', 'This import writes money values you may not see; someone who holds their grain must apply it.', refused, { en: 'This import writes money values you may not see; someone who holds their grain must apply it.', it: 'Questa importazione scrive importi che non puoi vedere: la conferma chi li vede.' })
  const refusals = adapterRefusals(adapter, actor, before.companyId, mappedColumns(layoutOf(before)))
  if (refusals.length > 0) throw needsMore(refusals)
  const { result } = await command(
    caller,
    {
      name: 'imports.apply',
      idempotencyKey,
      input: { jobId, ...input },
      record: {
        type: 'ImportJob',
        id: jobId,
        expectedVersion: input.version,
        transition: {
          machine: importMachine,
          to: 'APPLYING',
          facts: async (tx) => ({ planned: (await tx.importJob.findUniqueOrThrow({ where: { id: jobId }, select: { plannedAt: true } })).plannedAt !== null }),
        },
      },
    },
    async (tools) => {
      const { tx, audit, emit, now, record } = tools
      // owr-b-67 (A7): "Import anyway…" — the kit over the job's warnings; what it passes is kept on the job for the apply.
      const overridden = input.override ? await passChecks(tools, await warningChecks(tx, jobId), input.override) : null
      const kept = overridden ? { overrideCodes: overridden.map((check) => check.code), overrideReason: overridden.length > 0 ? input.override!.reason.trim() : null } : {}
      const row = await tx.importJob.update({
        where: { id: jobId },
        data: { mode: 'APPLY', applyRequestedAt: now, applyRequestedById: context.audience === 'office' ? context.actorId : null, error: null, ...kept },
        select: JOB_SELECT,
      })
      audit({ recordType: 'ImportJob', recordId: jobId, companyId: row.companyId, before: { status: record!.from }, after: { status: row.status, mode: row.mode, ...kept } })
      emit({ type: 'import.apply_requested', subject: jobId, companyId: row.companyId, payload: { jobId, importerKey: row.importerKey } })
      return viewOf(row)
    },
  )
  return result
}

export async function cancelImport(caller: CommandCaller, jobId: string, input: { readonly version?: number | undefined; readonly reason?: string | undefined }, idempotencyKey?: string): Promise<JobView> {
  const { row: before, adapter } = await readVisible(caller, jobId)
  const actor = officeActor(caller)
  if (!can(actor, IMPORTS_RUN, { companyId: before.companyId }) || !can(actor, adapter.permission, { companyId: before.companyId })) throw new ForbiddenError()
  const { result } = await command(
    caller,
    {
      name: 'imports.cancel',
      idempotencyKey,
      input: { jobId, ...input },
      record: { type: 'ImportJob', id: jobId, ...(input.version === undefined ? {} : { expectedVersion: input.version }), transition: { machine: importMachine, to: 'CANCELLED' } },
    },
    async ({ tx, audit, emit, now, record }) => {
      const row = await tx.importJob.update({ where: { id: jobId }, data: { cancelledAt: now }, select: JOB_SELECT })
      audit({ recordType: 'ImportJob', recordId: jobId, companyId: row.companyId, before: { status: record!.from }, after: { status: row.status }, ...(input.reason ? { reason: input.reason } : {}) })
      emit({ type: 'import.cancelled', subject: jobId, companyId: row.companyId, payload: { jobId, importerKey: row.importerKey } })
      return viewOf(row)
    },
  )
  return result
}
