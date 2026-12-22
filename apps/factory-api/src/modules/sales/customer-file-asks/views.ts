import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { lateDaysOf } from '@nexus/factory-domain/files/asks'
import type { CommandTx } from '../../../core/command'
import { fileRecordScope, reachesFileRecord } from '../../../platform/files/record-scope'
import { readsCustomerWords, wallScopeOf } from '../../../platform/threads/records' // the designer's wall
import type { FileAskRecord, FileAskState, OfficeFileAskView, PortalFileAskView } from './contract'

/**
 * owr-s2-2 P10: the customer's asks for a file (CustomerFileAsk) as each door shows them (./contract.ts). Pure views over rows a caller
 * already read inside its wall: the portal's rows by its partner read (row-level security by party), the office's after the order's
 * own wall. Never who in the office answered to the portal.
 */

type Reader = FactoryClient | CommandTx

/** The columns a portal session reads (its role never reads `answeredById`: the portal says "the factory"). owr-s2-9b: + the customer's answer and the round. */
export const PORTAL_ASK_COLUMNS = { id: true, companyId: true, partyId: true, recordType: true, recordId: true, what: true, dueOn: true, askedById: true, answeredFileId: true, answeredAt: true, withdrawnAt: true, version: true, createdAt: true, acceptedAt: true, acceptedById: true, askedAgainAt: true, askedAgainWhy: true, rounds: true } as const satisfies Prisma.CustomerFileAskSelect
export type PortalAskRow = Prisma.CustomerFileAskGetPayload<{ select: typeof PORTAL_ASK_COLUMNS }>
/** The office reads every column. */
export const OFFICE_ASK_COLUMNS = { ...PORTAL_ASK_COLUMNS, answeredById: true } as const satisfies Prisma.CustomerFileAskSelect
export type OfficeAskRow = Prisma.CustomerFileAskGetPayload<{ select: typeof OFFICE_ASK_COLUMNS }>

export const ASK_NOT_FOUND = 'File ask not found.'

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]
const dayOf = (value: Date | null): BusinessDate | null => (value === null ? null : value.toISOString().slice(0, 10))

/** OPEN → ARRIVED (answered with a file) → ACCEPTED | ASKED_AGAIN (owr-s2-9b: by the customer); or WITHDRAWN (by the customer, while OPEN). */
export const stateOf = (row: Pick<PortalAskRow, 'answeredAt' | 'withdrawnAt' | 'acceptedAt' | 'askedAgainAt'>): FileAskState =>
  row.withdrawnAt !== null ? 'WITHDRAWN' : row.acceptedAt !== null ? 'ACCEPTED' : row.askedAgainAt !== null ? 'ASKED_AGAIN' : row.answeredAt !== null ? 'ARRIVED' : 'OPEN'

/** Days past the due day while OPEN (0 otherwise). */
export const lateOf = (row: Pick<PortalAskRow, 'dueOn' | 'answeredAt' | 'withdrawnAt' | 'acceptedAt' | 'askedAgainAt'>, today: BusinessDate): number => {
  const due = dayOf(row.dueOn)
  return due !== null && stateOf(row) === 'OPEN' ? lateDaysOf(due, today) : 0
}

/**
 * The asks of one record that a door lists: open and arrived, oldest first (a withdrawn ask leaves the list; owr-s2-9b: so does an
 * accepted one — it is done — and an asked-again one, followed by its next round).
 */
export const LISTED_WHERE = (record: { readonly recordType: FileAskRecord; readonly recordId: string }): Prisma.CustomerFileAskWhereInput => ({ recordType: record.recordType, recordId: record.recordId, withdrawnAt: null, acceptedAt: null, askedAgainAt: null })

// ---- owr-s2-9b: the rounds ----------------------------------------------------------------------------------------------------

/** The round fields of a view: the round, and on a later round how often it was asked again and the why of the round before. */
const roundOf = (row: Pick<PortalAskRow, 'id' | 'rounds'>, whys: ReadonlyMap<string, string | null>) => ({
  round: row.rounds,
  again: row.rounds > 1 ? { times: row.rounds - 1, why: whys.get(row.id) ?? null } : null,
})

/**
 * The why of each later round's round before (owr-s2-9b): the asked-again ask of the same order and words one round earlier, the
 * newest asked again before the round was born (BASE's guard keeps one later round for each asked-again one). Read in the caller's
 * scope (the portal's: its own party's rows only). Round 1 rows need nothing.
 */
export async function earlierWhysOf(db: Reader, rows: readonly Pick<PortalAskRow, 'id' | 'recordType' | 'recordId' | 'what' | 'rounds' | 'createdAt'>[]): Promise<Map<string, string | null>> {
  const later = rows.filter((row) => row.rounds > 1)
  const whys = new Map<string, string | null>()
  if (later.length === 0) return whys
  const earlier = await db.customerFileAsk.findMany({
    where: { OR: later.map((row) => ({ recordType: row.recordType, recordId: row.recordId, what: row.what, rounds: row.rounds - 1 })), askedAgainAt: { not: null } },
    select: { recordType: true, recordId: true, what: true, rounds: true, askedAgainAt: true, askedAgainWhy: true },
    orderBy: [{ askedAgainAt: 'desc' }],
  })
  for (const row of later) {
    const before = earlier.find((entry) => entry.recordType === row.recordType && entry.recordId === row.recordId && entry.what === row.what && entry.rounds === row.rounds - 1 && entry.askedAgainAt !== null && entry.askedAgainAt <= row.createdAt)
    whys.set(row.id, before?.askedAgainWhy ?? null)
  }
  return whys
}

// ---- the portal ---------------------------------------------------------------------------------------------------------------

export interface PortalViewFacts {
  /** The reader (YOU) and the people of its party by id (displayName; others are no colleague). */
  readonly readerId: string
  readonly partyId: string
  readonly people: ReadonlyMap<string, { readonly displayName: string; readonly audience: string; readonly partyId: string | null }>
  /** The answered files the portal may open (shared with it, through the content wall): id → name. */
  readonly files: ReadonlyMap<string, string>
  /** May withdraw an open ask (portal.upload over the order, not a preview); owr-s2-9b: the same person accepts or asks again. */
  readonly mayWithdraw: boolean
  /** owr-s2-9b: the why of each later round's round before (earlierWhysOf). */
  readonly whys: ReadonlyMap<string, string | null>
  readonly today: BusinessDate
}

/** One ask in the portal's face (see the file's head). */
export function portalViewOf(row: PortalAskRow, facts: PortalViewFacts): PortalFileAskView {
  const state = stateOf(row)
  const person = facts.people.get(row.askedById)
  const colleague = person !== undefined && person.audience === 'PARTNER' && person.partyId === facts.partyId
  const fileName = row.answeredFileId ? facts.files.get(row.answeredFileId) : undefined
  return {
    id: row.id,
    version: row.version,
    recordType: row.recordType as FileAskRecord,
    recordId: row.recordId,
    what: row.what,
    dueOn: dayOf(row.dueOn),
    lateDays: lateOf(row, facts.today),
    askedBy: row.askedById === facts.readerId ? { who: 'YOU', name: person?.displayName ?? null } : { who: 'COLLEAGUE', name: colleague && person ? person.displayName : null },
    askedAt: toUtcIso(row.createdAt),
    state,
    // owr-s2-9b: an accepted or asked-again ask keeps its file (nothing is erased).
    answered: (state === 'ARRIVED' || state === 'ACCEPTED' || state === 'ASKED_AGAIN') && row.answeredAt ? { at: toUtcIso(row.answeredAt), file: row.answeredFileId && fileName !== undefined ? { id: row.answeredFileId, name: fileName } : null } : null,
    ...roundOf(row, facts.whys),
    accepted: row.acceptedAt ? { at: toUtcIso(row.acceptedAt) } : null,
    may: { withdraw: state === 'OPEN' && facts.mayWithdraw, accept: state === 'ARRIVED' && facts.mayWithdraw, askAgain: state === 'ARRIVED' && facts.mayWithdraw },
  }
}

/** The ids a portal view needs read in the tenant's scope: who asked, and the answered files. */
export const portalIdsOf = (rows: readonly PortalAskRow[]) => ({ people: unique(rows.map((row) => row.askedById)), files: unique(rows.flatMap((row) => (row.answeredFileId ? [row.answeredFileId] : []))) })

// ---- the office ---------------------------------------------------------------------------------------------------------------

/** The office's views of these asks (one record's or several): names, files, and "Upload for this ask" by files.upload over the record. */
export async function officeViewsOf(db: Reader, actor: Actor, tenantId: string, rows: readonly OfficeAskRow[], today: BusinessDate): Promise<OfficeFileAskView[]> {
  if (rows.length === 0) return []
  const userIds = unique(rows.flatMap((row) => [row.askedById, ...(row.answeredById ? [row.answeredById] : []), /* owr-s2-9b */ ...(row.acceptedById ? [row.acceptedById] : [])]))
  const fileIds = unique(rows.flatMap((row) => (row.answeredFileId ? [row.answeredFileId] : [])))
  const users = new Map((await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const files = new Map(fileIds.length > 0 ? (await db.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, originalName: true } })).map((file) => [file.id, file.originalName]) : [])
  const whys = await earlierWhysOf(db, rows) // owr-s2-9b
  // files.upload over each record the asks hang on (the order's scope; once per record).
  const uploads = new Map<string, boolean>()
  for (const key of unique(rows.map((row) => `${row.recordType}:${row.recordId}`))) {
    const [recordType, recordId] = key.split(':') as [string, string]
    const row = rows.find((entry) => entry.recordType === recordType && entry.recordId === recordId)!
    // The designer's wall: answering shares the file with the customer — a factory designer adds it to the order, the office answers.
    const words = await wallScopeOf(db, { recordType, recordId, companyId: row.companyId, siteId: null, partyId: row.partyId })
    uploads.set(key, readsCustomerWords(actor, recordType, words) && reachesFileRecord(actor, FILES_UPLOAD, await fileRecordScope(db, tenantId, { recordType, recordId }), row.companyId))
  }
  return rows.map((row) => {
    const state = stateOf(row)
    return {
      id: row.id,
      version: row.version,
      recordType: row.recordType as FileAskRecord,
      recordId: row.recordId,
      what: row.what,
      dueOn: dayOf(row.dueOn),
      lateDays: lateOf(row, today),
      askedBy: { name: users.get(row.askedById) ?? '' },
      askedAt: toUtcIso(row.createdAt),
      state,
      answered:
        state !== 'OPEN' && state !== 'WITHDRAWN' && row.answeredAt && row.answeredFileId
          ? { at: toUtcIso(row.answeredAt), by: { name: row.answeredById ? (users.get(row.answeredById) ?? '') : '' }, file: { id: row.answeredFileId, name: files.get(row.answeredFileId) ?? '' } }
          : null,
      ...roundOf(row, whys),
      accepted: row.acceptedAt ? { at: toUtcIso(row.acceptedAt), by: { name: row.acceptedById ? (users.get(row.acceptedById) ?? '') : '' } } : null,
      may: { answer: state === 'OPEN' && (uploads.get(`${row.recordType}:${row.recordId}`) ?? false) },
    }
  })
}
