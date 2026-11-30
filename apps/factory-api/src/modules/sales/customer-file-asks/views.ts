import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { lateDaysOf } from '@nexus/factory-domain/files/asks'
import type { CommandTx } from '../../../core/command'
import { fileRecordScope, reachesFileRecord } from '../../../platform/files/record-scope'
import type { FileAskRecord, FileAskState, OfficeFileAskView, PortalFileAskView } from './contract'

/**
 * owr-s2-2 P10: the customer's asks for a file (CustomerFileAsk) as each door shows them (./contract.ts). Pure views over rows a caller
 * already read inside its wall: the portal's rows by its partner read (row-level security by party), the office's after the order's
 * own wall. Never who in the office answered to the portal.
 */

type Reader = FactoryClient | CommandTx

/** The columns a portal session reads (its role never reads `answeredById`: the portal says "the factory"). */
export const PORTAL_ASK_COLUMNS = { id: true, companyId: true, partyId: true, recordType: true, recordId: true, what: true, dueOn: true, askedById: true, answeredFileId: true, answeredAt: true, withdrawnAt: true, version: true, createdAt: true } as const satisfies Prisma.CustomerFileAskSelect
export type PortalAskRow = Prisma.CustomerFileAskGetPayload<{ select: typeof PORTAL_ASK_COLUMNS }>
/** The office reads every column. */
export const OFFICE_ASK_COLUMNS = { ...PORTAL_ASK_COLUMNS, answeredById: true } as const satisfies Prisma.CustomerFileAskSelect
export type OfficeAskRow = Prisma.CustomerFileAskGetPayload<{ select: typeof OFFICE_ASK_COLUMNS }>

export const ASK_NOT_FOUND = 'File ask not found.'

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]
const dayOf = (value: Date | null): BusinessDate | null => (value === null ? null : value.toISOString().slice(0, 10))

/** OPEN → ARRIVED (answered with a file) | WITHDRAWN (by the customer). */
export const stateOf = (row: Pick<PortalAskRow, 'answeredAt' | 'withdrawnAt'>): FileAskState => (row.withdrawnAt !== null ? 'WITHDRAWN' : row.answeredAt !== null ? 'ARRIVED' : 'OPEN')

/** Days past the due day while OPEN (0 otherwise). */
export const lateOf = (row: Pick<PortalAskRow, 'dueOn' | 'answeredAt' | 'withdrawnAt'>, today: BusinessDate): number => {
  const due = dayOf(row.dueOn)
  return due !== null && stateOf(row) === 'OPEN' ? lateDaysOf(due, today) : 0
}

/** The asks of one record that a door lists: open and arrived, oldest first (a withdrawn ask leaves the list). */
export const LISTED_WHERE = (record: { readonly recordType: FileAskRecord; readonly recordId: string }): Prisma.CustomerFileAskWhereInput => ({ recordType: record.recordType, recordId: record.recordId, withdrawnAt: null })

// ---- the portal ---------------------------------------------------------------------------------------------------------------

export interface PortalViewFacts {
  /** The reader (YOU) and the people of its party by id (displayName; others are no colleague). */
  readonly readerId: string
  readonly partyId: string
  readonly people: ReadonlyMap<string, { readonly displayName: string; readonly audience: string; readonly partyId: string | null }>
  /** The answered files the portal may open (shared with it, through the content wall): id → name. */
  readonly files: ReadonlyMap<string, string>
  /** May withdraw an open ask (portal.upload over the order, not a preview). */
  readonly mayWithdraw: boolean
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
    answered: state === 'ARRIVED' && row.answeredAt ? { at: toUtcIso(row.answeredAt), file: row.answeredFileId && fileName !== undefined ? { id: row.answeredFileId, name: fileName } : null } : null,
    may: { withdraw: state === 'OPEN' && facts.mayWithdraw },
  }
}

/** The ids a portal view needs read in the tenant's scope: who asked, and the answered files. */
export const portalIdsOf = (rows: readonly PortalAskRow[]) => ({ people: unique(rows.map((row) => row.askedById)), files: unique(rows.flatMap((row) => (row.answeredFileId ? [row.answeredFileId] : []))) })

// ---- the office ---------------------------------------------------------------------------------------------------------------

/** The office's views of these asks (one record's or several): names, files, and "Upload for this ask" by files.upload over the record. */
export async function officeViewsOf(db: Reader, actor: Actor, tenantId: string, rows: readonly OfficeAskRow[], today: BusinessDate): Promise<OfficeFileAskView[]> {
  if (rows.length === 0) return []
  const userIds = unique(rows.flatMap((row) => [row.askedById, ...(row.answeredById ? [row.answeredById] : [])]))
  const fileIds = unique(rows.flatMap((row) => (row.answeredFileId ? [row.answeredFileId] : [])))
  const users = new Map((await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const files = new Map(fileIds.length > 0 ? (await db.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, originalName: true } })).map((file) => [file.id, file.originalName]) : [])
  // files.upload over each record the asks hang on (the order's scope; once per record).
  const uploads = new Map<string, boolean>()
  for (const key of unique(rows.map((row) => `${row.recordType}:${row.recordId}`))) {
    const [recordType, recordId] = key.split(':') as [string, string]
    const row = rows.find((entry) => entry.recordType === recordType && entry.recordId === recordId)!
    uploads.set(key, reachesFileRecord(actor, FILES_UPLOAD, await fileRecordScope(db, tenantId, { recordType, recordId }), row.companyId))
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
        state === 'ARRIVED' && row.answeredAt && row.answeredFileId
          ? { at: toUtcIso(row.answeredAt), by: { name: row.answeredById ? (users.get(row.answeredById) ?? '') : '' }, file: { id: row.answeredFileId, name: files.get(row.answeredFileId) ?? '' } }
          : null,
      may: { answer: state === 'OPEN' && (uploads.get(`${row.recordType}:${row.recordId}`) ?? false) },
    }
  })
}
