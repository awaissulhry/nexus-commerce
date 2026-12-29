import type { FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { can, holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { isMeasurementSheet, MEASUREMENT_SHEET_CATEGORY, MEASUREMENT_SHEET_PERMISSION } from '@nexus/factory-domain/files/measurements'
import { MONEY_PAPERS, mayOpenPriced, opensMoneyPaper, seesPrices } from '@nexus/factory-domain/files/priced'
import { QUIET_FILE_KEYS, quietFileOf, type FeedRow } from '@nexus/factory-domain/threads/quiet-lines'
import type { CommandCaller, CommandTx } from '../../core/command'
import { systemCallerOf } from '../files/files'
import { FILE_KINDS, type FileKind } from '../files/rules'
import { mayOnThread, resolveRecord } from './records'

/**
 * Session 6 (Owner round 2026-12-17, N22): a quiet line about one file ("added a file: …", renamed, replaced, removed, put back, the
 * picture) is read with that file's own rule, as the file is now: the one place that decides it, asked at every read (the messages are
 * append-only). A line is left out for whoever may not open its file:
 *
 *   a file that shows prices   whoever does not see prices (factory-domain files/priced, THE rule)
 *   a file of a record that is money   whoever its page does not show the money to (the same file's MONEY_PAPERS)
 *   a measurement sheet        an office person without sales.measurements.view over the file's record (files/measurements; a portal or a
 *                              link reads its own party's sheets)
 *   a file that is not found, or a line that keeps no file id   whoever lacks one of the two rights: nothing says what it was
 *
 * The readers: GET /threads/<type>/<id> and its timeline, GET /portal/threads/<type>/<id> and the chat list's last line. Each page
 * takes them out in its own `where`, before it is cut: a page is never short. Outside the office the files are read in the
 * tenant's system scope: the partner's row-level security no longer shows a file that was removed or is shared no more.
 */

type Reader = FactoryClient | CommandTx

/** Who reads: the office by its rights over each record; anyone outside it (`office` false) by the price right of their session. */
export interface FileReader {
  readonly actor: Actor
  readonly office: boolean
}

type QuietRow = Pick<FeedRow, 'id' | 'eventKey' | 'eventArgs'>

/** B-TH-083: whether this reader opens a record's measurement sheets (the office: sales.measurements.view over the record, read once per record). */
export function sheetOpenerOf(client: Reader, who: FileReader): (file: { readonly recordType: string; readonly recordId: string; readonly companyId: string | null }) => Promise<boolean> {
  const opens = new Map<string, boolean>()
  return async (file) => {
    if (!who.office) return true
    const key = `${file.recordType}:${file.recordId}`
    if (!opens.has(key)) {
      const scope = await resolveRecord(client, file.recordType, file.recordId)
      opens.set(key, scope ? mayOnThread(who.actor, MEASUREMENT_SHEET_PERMISSION, file.recordType, scope) : can(who.actor, MEASUREMENT_SHEET_PERMISSION, { companyId: file.companyId }))
    }
    return opens.get(key)!
  }
}

/** The ids among these messages that this reader does not read: a quiet line about a file they may not open. */
export async function quietLinesHeld(client: Reader, who: FileReader, rows: readonly QuietRow[]): Promise<Set<string>> {
  const lines = rows.flatMap((row) => {
    const file = quietFileOf(row)
    return file ? [{ id: row.id, fileId: file.fileId }] : []
  })
  if (lines.length === 0) return new Set()
  const sees = seesPrices(who.actor)
  const opensSheet = sheetOpenerOf(client, who)
  const ids = [...new Set(lines.flatMap((line) => (line.fileId ? [line.fileId] : [])))]
  const files = new Map(
    (ids.length > 0 ? await client.storedFile.findMany({ where: { id: { in: ids } }, select: { id: true, priced: true, category: true, recordType: true, recordId: true, kind: true, createdById: true, companyId: true } }) : []).map((file) => [file.id, file] as const),
  )
  const held = new Set<string>()
  for (const line of lines) {
    const file = line.fileId ? files.get(line.fileId) : undefined
    const reads = file ? mayOpenPriced(file, sees) && opensMoneyPaper(who.actor, file) && (!isMeasurementSheet(file) || (await opensSheet(file))) : sees && (!who.office || holds(who.actor, MEASUREMENT_SHEET_PERMISSION))
    if (!reads) held.add(line.id)
  }
  return held
}

/** The files of ONE record whose name this office reader reads: a part of a file list's own `where` (the record's timeline). */
export async function namedFilesOn(client: Reader, actor: Actor, record: { readonly type: string; readonly id: string; readonly companyId: string | null }): Promise<Prisma.StoredFileWhereInput> {
  const opensSheets = await sheetOpenerOf(client, { actor, office: true })({ recordType: record.type, recordId: record.id, companyId: record.companyId })
  const paper = Object.hasOwn(MONEY_PAPERS, record.type) ? MONEY_PAPERS[record.type]! : null
  const shut = paper !== null && !opensMoneyPaper(actor, { recordType: record.type, kind: paper.kinds?.[0] ?? '', companyId: record.companyId })
  return {
    AND: [
      ...(seesPrices(actor) ? [] : [{ priced: false }]),
      ...(shut ? [{ OR: [{ kind: { notIn: (paper.kinds ?? FILE_KINDS) as FileKind[] } }, ...(actor.userId ? [{ createdById: actor.userId }] : [])] }] : []),
      ...(opensSheets ? [] : [{ OR: [{ category: null }, { category: { not: MEASUREMENT_SHEET_CATEGORY } }] }]),
    ],
  }
}

const EVERY_LINE: Prisma.MessageWhereInput = Object.freeze({})
/** Every message but the quiet lines about a file (an ordinary message has no key: SQL's NOT IN alone would drop it). */
const NO_FILE_LINE: Prisma.MessageWhereInput = { OR: [{ eventKey: null }, { eventKey: { notIn: [...QUIET_FILE_KEYS] } }] }

/** The messages of this conversation this reader reads, as far as its quiet lines about files go: a part of the page's own `where`. */
export async function readableLinesOn(client: Reader, who: FileReader, threadId: string): Promise<Prisma.MessageWhereInput> {
  if (!who.office && seesPrices(who.actor)) return EVERY_LINE
  const rows = await client.message.findMany({ where: { threadId, eventKey: { in: [...QUIET_FILE_KEYS] } }, select: { id: true, eventKey: true, eventArgs: true } })
  const held = await quietLinesHeld(client, who, rows)
  return held.size === 0 ? EVERY_LINE : { id: { notIn: [...held] } }
}

/** The same for a portal or a link reader, read in the tenant's system scope; a caller that is no request reads no line about a file. */
export async function readableLinesOutside(caller: CommandCaller, tenantId: string, actor: Actor, threadId: string): Promise<Prisma.MessageWhereInput> {
  if (seesPrices(actor)) return EVERY_LINE
  if (!('server' in (caller as object))) return NO_FILE_LINE
  return systemCallerOf(caller as unknown as FastifyRequest)(tenantId).withClient((client) => readableLinesOn(client, { actor, office: false }, threadId))
}
