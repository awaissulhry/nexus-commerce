import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { CERTIFICATES_MANAGE, CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import {
  addDays,
  addYears,
  certificateMachine,
  certificateNextStatuses,
  certificateProblems,
  daysToExpiry,
  isCertificateEditable,
  type CertificateFacts,
  type CertificateFields,
  type CertificateStatus,
} from '@nexus/factory-domain/compliance/certificates/rules'
import { inWords as said, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, reachesEveryParty, scopeWhere, type Actor, type Permission, type ScopeColumns } from '@nexus/factory-domain/core/permissions'
import { businessDayRange, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandSpec, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import { serverClock, type Clock } from '../../../core/time'
import { dayToSay, groupToday, onItsDay, ownDay } from '../../../core/today'
import { retainFilesInCommand } from '../../../platform/files/files'
import type { CertificateDetail, CertificateView, CoverageView, ListedCertificate } from './contract'
import { itemBrandWhere, optionalStyleWall } from '../../product/styles/store'
import { bodyNumberKept, inWords } from '../certificates-depth/guarded'

/**
 * The certificate register (QHS-103, PRD-280; Reg. (EU) 2016/425 art. 8, Annex V; EN 17092), office side: list and read
 * the certificates (the screens SCR-050 and SCR-051), type one in as a DRAFT and edit it, register it (DRAFT → VALID,
 * with the notified body's PDF on the record: a StoredFile of record type "Certificate", kind CERTIFICATE), suspend,
 * reinstate and withdraw it. Every write is one command() with its audit row; every move is checked by the domain's
 * certificate machine inside the command, before the …_product_guards trigger would refuse it. The scheduler expires
 * certificates (expiry.ts); coverage is coverage.ts; the gate is gate.ts.
 *
 * Scope: a certificate belongs to its company (null: held by a brand, for every company) and its holder party; each
 * one is checked with can(), lists are filtered with scopeWhere(). A certificate the caller may not view is not found.
 */

export const CERTIFICATE_SCOPE: ScopeColumns = { company: { field: 'companyId', nullable: true }, party: { field: 'holderPartyId', nullable: true } }

let clock: Clock = serverClock
/** Test only: the clock of the register's commands and of "today" (default the server clock). */
export function useCertificatesClock(next: Clock | undefined): void {
  clock = next ?? serverClock
}
export const certificatesClock = (): Clock => clock

/** command() on the register's clock. */
export function certificateCommand<Result, State extends string = string, Facts = undefined>(
  caller: CommandCaller,
  spec: CommandSpec<State, Facts>,
  work: (tools: CommandTools) => Promise<Result>,
) {
  return runCommand(caller, spec, work, { ...COMMAND_SETTINGS, clock })
}

export const CERTIFICATE_SELECT = {
  id: true,
  companyId: true,
  holderPartyId: true,
  standard: true,
  ppeClass: true,
  number: true,
  notifiedBodyName: true,
  notifiedBodyNumber: true,
  modelReference: true,
  validFrom: true,
  validTo: true,
  status: true,
  statusReason: true,
  statusChangedAt: true,
  note: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.CertificateSelect
export type CertificateRow = Prisma.CertificateGetPayload<{ select: typeof CERTIFICATE_SELECT }>

export const COVERAGE_SELECT = {
  id: true,
  certificateId: true,
  styleId: true,
  itemId: true,
  colourwayIds: true,
  sizes: true,
  allowsMadeToMeasure: true,
  note: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  style: { select: { id: true, code: true, name: true } },
  item: { select: { id: true, code: true, name: true } },
} as const satisfies Prisma.CertificateCoverageSelect
export type CoverageRow = Prisma.CertificateCoverageGetPayload<{ select: typeof COVERAGE_SELECT }>

/**
 * The brand wall on what a certificate covers: our own certificate may cover a customer's private-label style (or its finished item), and
 * its name is only for who reaches that customer. How many it covers is said as it is (`coverageCount`), in the list and on its page.
 */
export function coverageWall(actor: Actor, permission: Permission = CERTIFICATES_VIEW): Prisma.CertificateCoverageWhereInput {
  const items = itemBrandWhere(actor, permission)
  return { AND: [optionalStyleWall(actor, permission) as Prisma.CertificateCoverageWhereInput, Object.keys(items).length === 0 ? {} : { OR: [{ itemId: null }, { item: { is: items } }] }] }
}

/**
 * The brand wall on what a certificate names in typed words: our own certificate (no holder) may name a customer's product as its model.
 * A person who does not reach every customer reads that there is a text, never the text.
 */
export const keepsModelBack = (actor: Actor, row: Pick<CertificateRow, 'companyId' | 'holderPartyId' | 'modelReference'>): boolean =>
  row.modelReference !== null && row.holderPartyId === null && !reachesEveryParty(actor, CERTIFICATES_VIEW, { companyId: row.companyId })

/** A @db.Date column as a calendar day, and back. */
export const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
export const dateColumn = (day: BusinessDate): Date => new Date(`${day}T00:00:00.000Z`)

export function officeOf(caller: CommandCaller): RequestContext {
  const context = caller.factoryContext
  if (!context) throw new ApiError('unauthenticated')
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

const scopeOf = (row: { companyId: string | null; holderPartyId: string | null }) => ({ companyId: row.companyId, partyId: row.holderPartyId })

export function mayManage(caller: CommandCaller, row: { companyId: string | null; holderPartyId: string | null }): void {
  if (!can(actorOf(officeOf(caller)), CERTIFICATES_MANAGE, scopeOf(row))) throw new ForbiddenError()
}

export const fieldsOf = (row: CertificateRow): CertificateFields => ({
  companyId: row.companyId,
  holderPartyId: row.holderPartyId,
  standard: row.standard,
  ppeClass: row.ppeClass,
  number: row.number,
  notifiedBodyName: row.notifiedBodyName,
  notifiedBodyNumber: row.notifiedBodyNumber,
  modelReference: row.modelReference,
  validFrom: dayOf(row.validFrom),
  validTo: dayOf(row.validTo),
})

/** What the audit rows record of a certificate. */
const audited = (row: CertificateRow) => ({ ...fieldsOf(row), status: row.status, statusReason: row.statusReason, note: row.note })

export function certificateView(row: CertificateRow, coverageCount: number, actor: Actor, /** The day of its company; of all of them for a shared one. */ today: BusinessDate): CertificateView {
  const modelHidden = keepsModelBack(actor, row)
  return {
    id: row.id,
    companyId: row.companyId,
    holderPartyId: row.holderPartyId,
    standard: row.standard,
    ppeClass: row.ppeClass,
    number: row.number,
    notifiedBodyName: row.notifiedBodyName,
    notifiedBodyNumber: row.notifiedBodyNumber,
    modelReference: modelHidden ? null : row.modelReference,
    modelHidden,
    validFrom: dayOf(row.validFrom),
    validTo: dayOf(row.validTo),
    status: row.status,
    statusReason: row.statusReason,
    statusChangedAt: row.statusChangedAt ? toUtcIso(row.statusChangedAt) : null,
    note: row.note,
    daysToExpiry: daysToExpiry(dayOf(row.validTo), today),
    nextStatuses: [...certificateNextStatuses(row.status)],
    coverageCount,
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    updatedAt: toUtcIso(row.updatedAt),
  }
}

export function coverageView(row: CoverageRow): CoverageView {
  return {
    id: row.id,
    certificateId: row.certificateId,
    styleId: row.styleId,
    itemId: row.itemId,
    style: row.style,
    item: row.item,
    colourwayIds: [...row.colourwayIds],
    sizes: [...row.sizes],
    allowsMadeToMeasure: row.allowsMadeToMeasure,
    note: row.note,
    status: row.status,
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    updatedAt: toUtcIso(row.updatedAt),
  }
}

/** The certificate's PDF from the notified body: an available CERTIFICATE file of the record, in PDF. */
const PDF_WHERE = (certificateId: string) =>
  ({ recordType: 'Certificate', recordId: certificateId, kind: 'CERTIFICATE', status: 'AVAILABLE', contentType: 'application/pdf' }) as const satisfies Prisma.StoredFileWhereInput

export async function hasCertificatePdf(client: FactoryClient | CommandTx, certificateId: string): Promise<boolean> {
  return (await client.storedFile.findFirst({ where: PDF_WHERE(certificateId), select: { id: true } })) !== null
}

/** Reg. (EU) 2016/425 art. 8(3): the technical documentation is kept 10 years after the last unit is placed on the market. */
export const PDF_RETENTION_YEARS = 10

/**
 * How long a certificate's PDF is kept at least: to the end (Europe/Rome) of the day ten years after its last valid
 * day, the last day a unit it covers can be placed on the market.
 */
export const pdfRetainUntil = (validTo: BusinessDate): Date => businessDayRange(addYears(validTo, PDF_RETENTION_YEARS)).end

/** Inside a move into VALID: the certificate's PDFs are kept at least until pdfRetainUntil (files module, audited). */
async function retainCertificatePdfs(tools: Pick<CommandTools, 'tx' | 'audit'>, certificateId: string, validTo: BusinessDate): Promise<void> {
  const files = await tools.tx.storedFile.findMany({ where: PDF_WHERE(certificateId), select: { id: true } })
  const reason = `The certificate's PDF is kept ${PDF_RETENTION_YEARS} years after its last valid day, ${validTo} (Reg. (EU) 2016/425 art. 8(3)).`
  await retainFilesInCommand(tools, files.map((file) => file.id), pdfRetainUntil(validTo), reason)
}

/** The facts of a move, read inside the command (after its row lock). */
export async function certificateFacts(tx: CommandTx, certificateId: string, now: Date, reason: string | null): Promise<CertificateFacts> {
  const row = await tx.certificate.findUniqueOrThrow({ where: { id: certificateId }, select: CERTIFICATE_SELECT })
  return { certificate: fieldsOf(row), today: await ownDay(tx, row.companyId, now), pdfAvailable: await hasCertificatePdf(tx, certificateId), reason }
}

/** The certificate with its coverage, as SCR-051 shows it to this person (`coverageWall`; `coverageCount` counts every active one, as the list does). */
export async function certificateDetail(client: FactoryClient | CommandTx, actor: Actor, certificateId: string, now: Date = clock.now()): Promise<CertificateDetail> {
  const row = await client.certificate.findUnique({ where: { id: certificateId }, select: CERTIFICATE_SELECT })
  if (!row) throw new NotFoundError('Certificate not found.', 'Certificato non trovato.')
  const covered = await client.certificateCoverage.count({ where: { certificateId, status: 'ACTIVE' } })
  const coverage = await client.certificateCoverage.findMany({ where: { AND: [{ certificateId }, coverageWall(actor)] }, select: COVERAGE_SELECT, orderBy: [{ status: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] })
  return {
    ...certificateView(row, covered, actor, await ownDay(client, row.companyId, now)),
    coverage: coverage.map(coverageView),
    hasPdf: await hasCertificatePdf(client, certificateId),
  }
}

/** A certificate the caller may view, or not found. */
export async function readCertificate(caller: CommandCaller, certificateId: string): Promise<CertificateRow> {
  const context = officeOf(caller)
  if (!isUuid(certificateId)) throw new NotFoundError('Certificate not found.', 'Certificato non trovato.')
  const row = await caller.withClient((client) => client.certificate.findUnique({ where: { id: certificateId }, select: CERTIFICATE_SELECT }))
  if (!row || !can(actorOf(context), CERTIFICATES_VIEW, scopeOf(row))) throw new NotFoundError('Certificate not found.', 'Certificato non trovato.')
  return row
}

export async function getCertificate(caller: CommandCaller, certificateId: string): Promise<CertificateDetail> {
  await readCertificate(caller, certificateId)
  return caller.withClient((client) => certificateDetail(client, actorOf(officeOf(caller)), certificateId))
}

export interface ListQuery {
  readonly status?: CertificateStatus | undefined
  readonly expiringWithinDays?: number | undefined
  readonly styleId?: string | undefined
  readonly itemId?: string | undefined
}

/**
 * SCR-050: the certificates the caller may view, by last valid day; "expiring soon" = VALID and ending within N days. The WHOLE register
 * (N33: the page counts, searches and filters what it read, so nothing may be cut before), each with what it covers.
 */
export async function listCertificates(caller: CommandCaller, query: ListQuery): Promise<{ certificates: ListedCertificate[]; today: BusinessDate }> {
  const context = officeOf(caller)
  const days = await caller.withClient((client) => groupToday(client, clock.now()))
  const covering = query.styleId || query.itemId ? { coverage: { some: { status: 'ACTIVE' as const, ...(query.styleId ? { styleId: query.styleId } : {}), ...(query.itemId ? { itemId: query.itemId } : {}) } } } : {}
  const where: Prisma.CertificateWhereInput = {
    AND: [
      scopeWhere(actorOf(context), CERTIFICATES_VIEW, CERTIFICATE_SCOPE) as Prisma.CertificateWhereInput,
      query.status ? { status: query.status } : {},
      query.expiringWithinDays !== undefined ? { AND: [{ status: 'VALID' }, onItsDay<Prisma.CertificateWhereInput>(days, (today) => ({ validTo: { gte: dateColumn(today), lte: dateColumn(addDays(today, query.expiringWithinDays!)) } }), true)] } : {},
      covering,
    ],
  }
  const rows = await caller.withClient((client) =>
    client.certificate.findMany({
      where,
      select: { ...CERTIFICATE_SELECT, _count: { select: { coverage: { where: { status: 'ACTIVE' } } } }, coverage: { where: { AND: [{ status: 'ACTIVE' }, coverageWall(actorOf(context))] }, select: { style: { select: { id: true, code: true, name: true } }, item: { select: { id: true, code: true, name: true } } } } },
      orderBy: [{ validTo: 'asc' }, { number: 'asc' }, { id: 'asc' }],
    }),
  )
  const refs = (found: readonly ({ readonly id: string; readonly code: string; readonly name: string } | null)[]) => [...new Map(found.flatMap((ref) => (ref ? [[ref.id, ref] as const] : []))).values()]
  return {
    certificates: rows.map(({ coverage, _count, ...row }) => ({ ...certificateView(row, _count.coverage, actorOf(context), dayToSay(days, row.companyId)), covered: { styles: refs(coverage.map((entry) => entry.style)), items: refs(coverage.map((entry) => entry.item)) } })),
    today: dayToSay(days),
  }
}

export interface CertificateInput {
  readonly companyId?: string | null | undefined
  readonly holderPartyId?: string | null | undefined
  readonly standard: string
  readonly ppeClass?: string | null | undefined
  readonly number: string
  readonly notifiedBodyName: string
  readonly notifiedBodyNumber: string
  readonly modelReference?: string | null | undefined
  readonly validFrom: BusinessDate
  readonly validTo: BusinessDate
  readonly note?: string | null | undefined
}

const atBody = (issues: readonly Issue[]): Issue[] => issues.map((issue) => ({ path: `body/${issue.path}`, message: issue.message }))
const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'
const duplicate = (fields: { notifiedBodyNumber: string; number: string }) =>
  new ConflictError(`Notified body ${fields.notifiedBodyNumber} already has a certificate ${fields.number} in the register.`, `L'organismo ${fields.notifiedBodyNumber} ha già un certificato ${fields.number} nel registro.`)

/** The holder company and party exist in the tenant; the number is not in the register yet (but for `except`). */
async function checkReferences(caller: CommandCaller, fields: CertificateFields, except?: string): Promise<void> {
  const problems: Issue[] = []
  await caller.withClient(async (client) => {
    if (fields.companyId && !(await client.company.findUnique({ where: { id: fields.companyId }, select: { id: true } }))) {
      problems.push({ path: 'body/companyId', ...said('Not a company of the tenant.', 'Non è una nostra società.') })
    }
    if (fields.holderPartyId && !(await client.party.findUnique({ where: { id: fields.holderPartyId }, select: { id: true } }))) {
      problems.push({ path: 'body/holderPartyId', ...said('Not a party of the tenant.', 'Non è un nostro contatto.') })
    }
    if (problems.length > 0) throw new ValidationError('The certificate is not valid.', problems, 'Il certificato non è valido.')
    const taken = await client.certificate.findFirst({
      where: { notifiedBodyNumber: fields.notifiedBodyNumber, number: fields.number, ...(except ? { id: { not: except } } : {}) },
      select: { id: true },
    })
    if (taken) throw duplicate(fields)
  })
}

const fieldsFrom = (input: CertificateInput): CertificateFields => ({
  companyId: input.companyId ?? null,
  holderPartyId: input.holderPartyId ?? null,
  standard: input.standard.trim(),
  ppeClass: input.ppeClass?.trim() || null,
  number: input.number.trim(),
  notifiedBodyName: input.notifiedBodyName.trim(),
  notifiedBodyNumber: input.notifiedBodyNumber.trim(),
  modelReference: input.modelReference?.trim() || null,
  validFrom: input.validFrom,
  validTo: input.validTo,
})

const columns = (fields: CertificateFields, note: string | null) => ({
  companyId: fields.companyId,
  holderPartyId: fields.holderPartyId,
  standard: fields.standard,
  ppeClass: fields.ppeClass,
  number: fields.number,
  notifiedBodyName: fields.notifiedBodyName,
  notifiedBodyNumber: fields.notifiedBodyNumber,
  modelReference: fields.modelReference,
  validFrom: dateColumn(fields.validFrom),
  validTo: dateColumn(fields.validTo),
  note,
})

/** B-W2b-23: what a person did to a certificate, once per command (the search index follows it; live screens refetch). */
type CertificateChange = 'CREATED' | 'EDITED' | 'ISSUED' | 'SUSPENDED' | 'REINSTATED' | 'WITHDRAWN'
function certificateChanged(emit: CommandTools['emit'], row: Pick<CertificateRow, 'id' | 'companyId' | 'number' | 'status'>, change: CertificateChange): void {
  emit({ type: 'compliance.certificate_changed', subject: row.id, companyId: row.companyId, payload: { certificateId: row.id, number: row.number, status: row.status, change } })
}

/** compliance.certificates.create: a DRAFT certificate, typed in from the notified body's document. */
export async function createCertificate(caller: CommandCaller, input: CertificateInput, idempotencyKey?: string): Promise<CertificateDetail> {
  const fields = fieldsFrom(input)
  const note = input.note?.trim() || null
  const problems = certificateProblems(fields)
  if (problems.length > 0) throw new ValidationError('The certificate is not valid.', atBody(problems), 'Il certificato non è valido.')
  mayManage(caller, fields)
  await checkReferences(caller, fields)
  try {
    const { result } = await certificateCommand(caller, { name: 'compliance.certificates.create', idempotencyKey, input }, async ({ tx, audit, emit, now, context }) => {
      const id = newId()
      const row = await tx.certificate.create({
        data: { id, ...columns(fields, note), status: 'DRAFT', createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null },
        select: CERTIFICATE_SELECT,
      })
      audit({ recordType: 'Certificate', recordId: id, companyId: row.companyId, after: audited(row) })
      certificateChanged(emit, row, 'CREATED')
      return certificateDetail(tx, actorOf(officeOf(caller)), id, now)
    })
    return result
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate(fields)
    throw error
  }
}

export interface UpdateInput extends Partial<CertificateInput> {
  readonly version: number
}

const draftOnly = (row: { status: string; number: string }) =>
  new InvalidStateError(`Certificate ${row.number} is ${row.status}: only a draft is edited. A registered certificate changes only its status; a new or extended certificate is a new one.`, `Il certificato ${row.number} non è una bozza: cambia solo il suo stato. Per un certificato nuovo o esteso aggiungine un altro.`)

/** compliance.certificates.update: edits a DRAFT (version-guarded). */
export async function updateCertificate(caller: CommandCaller, certificateId: string, input: UpdateInput, idempotencyKey?: string): Promise<CertificateDetail> {
  const before = await readCertificate(caller, certificateId)
  mayManage(caller, before)
  if (!isCertificateEditable(before.status)) throw draftOnly(before)
  // A field left out keeps its value; null clears an optional one.
  const { version: _version, note: newNote, ...changes } = input
  const sent = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as Partial<CertificateInput>
  const typed = fieldsFrom({ ...fieldsOf(before), ...sent })
  // A text this person cannot read stays while the certificate stays ours: their form shows it empty, so an empty field is no wish to clear it.
  const fields = keepsModelBack(actorOf(officeOf(caller)), before) && typed.modelReference === null && typed.holderPartyId === null ? { ...typed, modelReference: before.modelReference } : typed
  const note = newNote === undefined ? before.note : newNote?.trim() || null
  const problems = certificateProblems(fields)
  if (problems.length > 0) throw new ValidationError('The certificate is not valid.', atBody(problems), 'Il certificato non è valido.')
  // Moving it to another company or holder needs manage over the new one too.
  mayManage(caller, fields)
  await checkReferences(caller, fields, certificateId)
  // B-W2b-255: a draft that names a body of the directory keeps the body's number as its typed one (the database refuses
  // another; before, that refusal reached the person as a 500).
  const linked = await caller.withClient((client) => client.certificate.findUnique({ where: { id: certificateId }, select: { notifiedBody: { select: { number: true } } } }))
  if (linked?.notifiedBody && linked.notifiedBody.number !== fields.notifiedBodyNumber) throw bodyNumberKept(before.number, linked.notifiedBody.number)
  try {
    const { result } = await inWords(() => certificateCommand(
      caller,
      { name: 'compliance.certificates.update', idempotencyKey, input: { certificateId, ...input }, record: { type: 'Certificate', id: certificateId, expectedVersion: input.version } },
      async ({ tx, audit, emit, now }) => {
        // The row is locked now: a move that committed meanwhile is seen here.
        const locked = await tx.certificate.findUniqueOrThrow({ where: { id: certificateId }, select: { status: true, number: true } })
        if (!isCertificateEditable(locked.status)) throw draftOnly(locked)
        const row = await tx.certificate.update({ where: { id: certificateId }, data: columns(fields, note), select: CERTIFICATE_SELECT })
        audit({ recordType: 'Certificate', recordId: certificateId, companyId: row.companyId, before: audited(before), after: audited(row) })
        certificateChanged(emit, row, 'EDITED')
        return certificateDetail(tx, actorOf(officeOf(caller)), certificateId, now)
      },
    ))
    return result
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate(fields)
    throw error
  }
}

/** The status moves a person makes, with their command and the status they reach. */
export const MOVES = {
  issue: 'VALID',
  suspend: 'SUSPENDED',
  reinstate: 'VALID',
  withdraw: 'WITHDRAWN',
} as const satisfies Record<string, CertificateStatus>
export type Move = keyof typeof MOVES
const MOVE_CHANGES = { issue: 'ISSUED', suspend: 'SUSPENDED', reinstate: 'REINSTATED', withdraw: 'WITHDRAWN' } as const satisfies Record<Move, CertificateChange>

export interface MoveInput {
  readonly version: number
  readonly reason?: string | null | undefined
}

/**
 * compliance.certificates.issue | suspend | reinstate | withdraw: one move of the certificate machine, checked inside the
 * command with the facts it needs (the PDF on the record for VALID, a reason for SUSPENDED and WITHDRAWN). Issue
 * registers a draft (Reg. 2016/425 Annex V: the notified body's certificate, typed in and filed) and keeps its PDF at
 * least ten years after its last valid day (art. 8(3)); reinstate makes a suspended certificate VALID again; withdraw
 * is final.
 */
export async function moveCertificate(caller: CommandCaller, certificateId: string, move: Move, input: MoveInput, idempotencyKey?: string): Promise<CertificateDetail> {
  const before = await readCertificate(caller, certificateId)
  mayManage(caller, before)
  const to = MOVES[move]
  if (move === 'issue' && before.status !== 'DRAFT') throw new InvalidStateError(`Certificate ${before.number} is ${before.status}: only a draft is registered.`, `Il certificato ${before.number} non è una bozza: si registra solo una bozza.`)
  if (move === 'reinstate' && before.status !== 'SUSPENDED') throw new InvalidStateError(`Certificate ${before.number} is ${before.status}: only a suspended certificate is reinstated.`, `Il certificato ${before.number} non è sospeso: si riattiva solo un certificato sospeso.`)
  const reason = input.reason?.trim() || null
  const { result } = await certificateCommand(
    caller,
    {
      name: `compliance.certificates.${move}`,
      idempotencyKey,
      input: { certificateId, ...input },
      record: {
        type: 'Certificate',
        id: certificateId,
        expectedVersion: input.version,
        transition: { machine: certificateMachine, to, facts: (tx) => certificateFacts(tx, certificateId, clock.now(), reason) },
      },
    },
    async ({ tx, audit, emit, now, record }) => {
      const statusReason = move === 'issue' ? null : reason
      const row = await tx.certificate.update({ where: { id: certificateId }, data: { statusReason, statusChangedAt: now }, select: CERTIFICATE_SELECT })
      // Registered (or reinstated): its PDF is kept, in the same transaction as the move.
      if (to === 'VALID') await retainCertificatePdfs({ tx, audit }, certificateId, dayOf(row.validTo))
      audit({
        recordType: 'Certificate',
        recordId: certificateId,
        companyId: row.companyId,
        before: { status: record!.from, statusReason: before.statusReason },
        after: { status: row.status, statusReason: row.statusReason },
        ...(reason ? { reason } : {}),
      })
      certificateChanged(emit, row, MOVE_CHANGES[move])
      return certificateDetail(tx, actorOf(officeOf(caller)), certificateId, now)
    },
  )
  return result
}
