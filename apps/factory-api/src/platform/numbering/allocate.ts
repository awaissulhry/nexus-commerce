import { randomInt } from 'node:crypto'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { isBusinessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { formatNumber, MAX_FISCAL_NUMBER_LENGTH, parsePattern, randomWidth, type Pattern } from '@nexus/factory-domain/numbering/format'
import { isFloorDocumentKind, isNumberKind, isScanIdKind, isSeriesCode, kindLabel, MAX_NUMBER, scopeKeyFor, yearOfScope, type NumberKind } from '@nexus/factory-domain/numbering/kinds'
import { isOverridableKind } from '@nexus/factory-domain/numbering/override'
import { makesItself } from '@nexus/factory-domain/numbering/start'
import type { CommandTools } from '../../core/command'
import { SYSTEM_ACTOR_ID } from '../../core/context'
import { ApiError } from '../../core/errors'
import { makeFirstSeries } from './first-use'
import { documentHas } from './override'
import { companyDay } from '../../core/zones'

/**
 * allocateNumber(): the next number of a series for a record, taken inside the issuing command's transaction (plan
 * A1 §2.3, PLAN §2.8; features PLT-122, PLT-123). Call it from a command's work, with the command's tools:
 *
 *   await command(request, { name: 'ddt.issue', input, record: { type: 'Ddt', id, expectedVersion } }, async (tools) => {
 *     const number = await allocateNumber(tools, { companyId, kind: 'DDT' }, { type: 'Ddt', id, date: ddtDate })
 *     await tools.tx.ddt.update({ where: { id }, data: { number: number.formatted, numberValue: number.value } })
 *     tools.audit({ recordType: 'Ddt', recordId: id, companyId, after: { number: number.formatted } })
 *     return { number: number.formatted }
 *   })
 *
 * Gapless and never twice: the series row is locked (SELECT … FOR UPDATE), so concurrent issues wait for each other
 * and each reads the number the one before it left; the counter, the NumberAllocation row and the document commit
 * together with the command, so a command that fails or rolls back consumes no number. The database backs this up: a
 * used counter never moves back (trigger) and a printed number is unique per series period.
 *
 * The period: the calendar year of the record's date (a business date in Europe/Rome; default today's) for a series
 * that resets yearly. The first number of a new year (or, but for the law's papers, of a year before the series began) makes that year's row from the series' newest one, starting at 1
 * (an admin can make it earlier with another start, for a paper booklet's hand-over). A fiscal series (invoice,
 * deposit invoice, credit note, DDT) also refuses a date before its last number's date and a number longer than
 * FatturaPA's 20 characters.
 *
 * The series is named by company and kind, and by code when the company keeps several of that kind (sezionali); with
 * no code, the company's only active one. A company that has none of the kind at all gets it here, with its first number (./first-use; never a
 * paper of the law). Office and system (worker) commands issue numbers of every kind. A floor
 * tablet's command issues numbers of the floor's document kinds only (FLOOR_DOCUMENT_KINDS: goods receipts, lots,
 * inspections, releases), of its own site's company, from the same series and through the same lock, so office and
 * floor numbers interleave without a gap; any other kind (a fiscal one above all) is refused here, and the database
 * holds the same wall (the floor's policies see only those kinds' series and numbers; the
 * …_numbering_floor_documents_guards triggers refuse a fiscal series, another company, a skipped number). A floor
 * number records the tablet as its allocator (the ledger names no worker; the audit row keeps who was signed in).
 * Portal sessions issue none.
 *
 * Document kinds only. The scan-id kinds (BUNDLE, HIDE, GARMENT_SERIAL) have no company series: ONE tenant-wide
 * counter each, taken with allocateScanIds (online, any writing audience, the floor included) and, for a tablet's
 * offline labels, its own number blocks with useScanIds (scan-ids.ts).
 */

export interface SeriesRef {
  readonly companyId: string
  readonly kind: NumberKind
  /** The series code (sezionale). Default: the company's only active series of this kind. */
  readonly code?: string
}

export interface NumberedRecord {
  /** The model name of the record that gets the number (`Invoice`, `Ddt`). */
  readonly type: string
  readonly id: string
  /** The document's business date, `YYYY-MM-DD`. Default: the command's day at the company: its year counts the number. */
  readonly date?: BusinessDate
}

/** The number a record got. */
export interface IssuedNumber {
  readonly seriesId: string
  readonly kind: NumberKind
  readonly code: string
  /** `2026`, or `ALL` for a series that never resets. */
  readonly scopeKey: string
  readonly value: number
  /** As printed on the document. */
  readonly formatted: string
  readonly documentDate: BusinessDate
  readonly fiscal: boolean
}

/** What allocateNumber needs of the command's tools. */
export type AllocationTools = Pick<CommandTools, 'tx' | 'context' | 'now' | 'audit'>

const RECORD_TYPE = /^[A-Z][A-Za-z0-9]{0,63}$/

interface LockedSeries {
  readonly id: string
  readonly pattern: string
  readonly fiscal: boolean
  readonly nextValue: number
  readonly lastIssuedDate: string | null
  readonly status: string
}

const day = (date: BusinessDate): Date => new Date(`${date}T00:00:00.000Z`)

export async function allocateNumber(tools: AllocationTools, series: SeriesRef, record: NumberedRecord): Promise<IssuedNumber> {
  const { tx, context, now } = tools
  if (context.audience !== 'office' && context.audience !== 'system' && context.audience !== 'floor') {
    throw new ApiError('internal_error', `Numbers are issued by office, system and floor commands; the ${context.audience} audience has no grant on the series.`)
  }
  const { companyId, kind } = series
  if (!isUuid(companyId)) throw new NotFoundError('Company not found.')
  if (!isNumberKind(kind)) throw new ApiError('internal_error', `allocateNumber(): ${JSON.stringify(kind)} is not a number kind.`)
  if (isScanIdKind(kind)) throw new ApiError('internal_error', `allocateNumber(): ${kind} is a scan-id kind with one tenant-wide counter; take it with allocateScanIds (platform/numbering/scan-ids).`)
  if (context.audience === 'floor') {
    // A tablet numbers the floor's document kinds of its own site's company only (the database refuses the rest too).
    if (!isFloorDocumentKind(kind)) throw new ForbiddenError(`A tablet takes no ${kindLabel(kind)} numbers: they are issued in the office.`, 'Un tablet non dà questi numeri: li dà l’ufficio.')
    const site = await tx.site.findUnique({ where: { id: context.siteId }, select: { companyId: true } })
    if (site?.companyId !== companyId) throw new ForbiddenError("A tablet numbers the documents of its own site's company only.", 'Un tablet dà i numeri solo ai documenti della società del suo stabilimento.')
  }
  if (series.code !== undefined && !isSeriesCode(series.code)) throw new ValidationError('The series code is not valid.', [{ path: 'series', ...inWords('Expected 1 to 16 capitals, digits or hyphens.', 'Da 1 a 16 lettere maiuscole, cifre o trattini.') }], 'Il codice della serie non va bene.')
  if (!RECORD_TYPE.test(record.type) || !isUuid(record.id)) throw new ApiError('internal_error', 'allocateNumber() needs the record\'s model name and id.')
  const date = record.date ?? (await companyDay(tx, companyId, now))
  if (!isBusinessDate(date)) throw new ValidationError('The document date is not valid.', [{ path: 'date', ...inWords('Expected a calendar day written YYYY-MM-DD.', 'Qui va un giorno.') }], 'La data del documento non va bene.')
  const tenantId = context.tenantId
  // The ledger's allocator: the user, the system actor, or the tablet (never the worker signed in on it).
  const actorId = context.audience === 'system' ? SYSTEM_ACTOR_ID : context.audience === 'floor' ? context.deviceId : context.actorId
  const label = kindLabel(kind)

  const code = series.code ?? (await onlyActiveCode(tools, companyId, kind, date))
  const newest = await tx.numberSeries.findFirst({
    where: { companyId, kind, code },
    orderBy: { scopeKey: 'desc' },
    select: { reset: true, scopeKey: true, pattern: true, fiscal: true, status: true },
  })
  if (!newest) throw new NotFoundError(`This company has no ${label} series ${code}; an admin sets it up under numbering.`, `Questa società non ha la serie ${code} per questi documenti: la imposta un amministratore (Sistema › Documenti e numerazioni).`)
  const scopeKey = scopeKeyFor(newest.reset, date)

  // A paper of an EARLIER year than the series' first one (goods that came on 30 December, typed on 4 January in a factory that began this year): that
  // year's row too, for the kinds that make themselves. Only the year before today's: 2016 typed for 2026 makes nothing. A tablet's papers are of today,
  // and its database adds no earlier year.
  const earlier = newest.reset === 'YEARLY' && scopeKey < newest.scopeKey && makesItself(kind) && context.audience !== 'floor' && newest.status === 'ACTIVE' && Number(scopeKey) === Number((await companyDay(tx, companyId, now)).slice(0, 4)) - 1
  if ((newest.reset === 'YEARLY' && scopeKey > newest.scopeKey) || (earlier && (await tx.numberSeries.count({ where: { companyId, kind, code, scopeKey } })) === 0)) {
    // The first number of a new year: that year's row, from the newest one. Two first numbers at once both insert;
    // the second waits on the unique key and inserts nothing, then both queue on the row lock below.
    if (newest.status !== 'ACTIVE') throw new InvalidStateError(`The ${label} series ${code} is closed; it issues no numbers for ${scopeKey}.`, `La serie ${code} è chiusa: non dà più numeri per ${scopeKey}.`)
    const created = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "NumberSeries" ("id", "companyId", "kind", "code", "scopeKey", "reset", "pattern", "fiscal", "startValue", "nextValue", "createdAt", "updatedAt", "createdById")
      VALUES (${newId()}::uuid, ${companyId}::uuid, ${kind}::"NumberKind", ${code}, ${scopeKey}, 'YEARLY'::"NumberReset", ${newest.pattern}, ${newest.fiscal}, 1, 1, ${now}, ${now}, ${actorId}::uuid)
      ON CONFLICT ("tenantId", "companyId", "kind", "code", "scopeKey") DO NOTHING
      RETURNING "id"::text AS "id"`
    for (const row of created) {
      tools.audit({
        action: 'numbering.rollover',
        recordType: 'NumberSeries',
        recordId: row.id,
        companyId,
        after: { kind, code, scopeKey, pattern: newest.pattern, startValue: 1, from: newest.scopeKey },
      })
    }
  }

  const [locked] = await tx.$queryRaw<LockedSeries[]>`
    SELECT "id"::text AS "id", "pattern", "fiscal", "nextValue", "lastIssuedDate"::text AS "lastIssuedDate", "status"::text AS "status"
    FROM "NumberSeries"
    WHERE "tenantId" = ${tenantId}::uuid AND "companyId" = ${companyId}::uuid AND "kind" = ${kind}::"NumberKind" AND "code" = ${code} AND "scopeKey" = ${scopeKey}
    FOR UPDATE`
  if (!locked) throw new NotFoundError(`This company has no ${label} series ${code} for ${scopeKey}.`, `Questa società non ha la serie ${code} per ${scopeKey}.`)
  if (locked.status !== 'ACTIVE') throw new InvalidStateError(`The ${label} series ${code} ${scopeKey} is closed; it issues no more numbers.`, `La serie ${code} ${scopeKey} è chiusa: non dà più numeri.`)
  if (locked.fiscal && locked.lastIssuedDate !== null && date < locked.lastIssuedDate) {
    // Progressive numbering (DPR 633/1972 art. 21): a later number never carries an earlier date.
    throw new ConflictError(`The last ${label} number of series ${code} is dated ${locked.lastIssuedDate}; a document dated ${date} cannot take the next number.`, `L’ultimo numero della serie ${code} è del ${locked.lastIssuedDate}: un documento del ${date} non può avere il numero dopo.`)
  }
  const value = locked.nextValue
  if (value > MAX_NUMBER) throw new ConflictError(`The ${label} series ${code} ${scopeKey} has issued its last number; open a new series.`, `La serie ${code} ${scopeKey} ha dato il suo ultimo numero: apri una serie nuova.`)
  const pattern = parsePattern(locked.pattern)
  const year = yearOfScope(scopeKey)
  const formatted = pattern.randomDigits === null ? formatNumber(pattern, { value, year }) : await drawNumber(tools, companyId, kind, pattern, value, year)
  if (locked.fiscal && formatted.length > MAX_FISCAL_NUMBER_LENGTH) {
    throw new ConflictError(`The ${label} number ${formatted} is longer than ${MAX_FISCAL_NUMBER_LENGTH} characters; open a series with a shorter pattern.`, `Il numero ${formatted} ha più di ${MAX_FISCAL_NUMBER_LENGTH} caratteri: apri una serie più corta.`)
  }

  const existing = await tx.numberAllocation.findFirst({ where: { recordType: record.type, recordId: record.id, kind }, select: { formatted: true } })
  if (existing) throw new ConflictError(`This ${record.type} already has ${label} number ${existing.formatted}.`, `Questo documento ha già il numero ${existing.formatted}.`)

  await tx.numberAllocation.create({
    data: {
      id: newId(),
      companyId,
      seriesId: locked.id,
      kind,
      value,
      formatted,
      documentDate: day(date),
      recordType: record.type,
      recordId: record.id,
      allocatedAt: now,
      allocatedById: actorId,
      requestId: context.requestId,
    },
    select: { id: true },
  })
  const lastIssuedDate = locked.lastIssuedDate !== null && locked.lastIssuedDate > date ? locked.lastIssuedDate : date
  const { count } = await tx.numberSeries.updateMany({
    where: { id: locked.id, nextValue: value },
    data: { nextValue: value + 1, lastIssuedDate: day(lastIssuedDate), version: { increment: 1 } },
  })
  if (count !== 1) throw new ApiError('internal_error', 'allocateNumber(): the locked series changed under its lock.')

  return { seriesId: locked.id, kind, code, scopeKey, value, formatted, documentDate: date, fiscal: locked.fiscal }
}

/** Draws before a series gives up: at most half of its digits are used, so 100 clashes in a row do not happen. */
const MAX_DRAWS = 100

/**
 * The printed number of a pattern with random digits ({R}; the brand wall, numbering/kinds RUNNING_KINDS): drawn under the
 * series' lock and read against what is taken BEFORE the insert (a refused insert would end the transaction, so it cannot be
 * tried again): the numbers of every series of the kind in the tenant, and the documents (a typed old number has no
 * allocation). Two series of one kind drawing in the same moment do not see each other: the document's own key refuses one.
 */
async function drawNumber({ tx }: AllocationTools, companyId: string, kind: NumberKind, pattern: Pattern, value: number, year: number | null): Promise<string> {
  const width = randomWidth(pattern.randomDigits!, value)
  const seriesIds = (await tx.numberSeries.findMany({ where: { kind }, select: { id: true } })).map((row) => row.id)
  for (let draw = 0; draw < MAX_DRAWS; draw++) {
    const formatted = formatNumber(pattern, { value, year, digits: String(randomInt(10 ** width)).padStart(width, '0') })
    const taken = await tx.numberAllocation.findFirst({ where: { seriesId: { in: seriesIds }, formatted }, select: { id: true } })
    if (!taken && !(isOverridableKind(kind) && (await documentHas(tx, kind, companyId, formatted)))) return formatted
  }
  throw new ConflictError(`The ${kindLabel(kind)} series found no free number; an admin opens a new series with more digits under numbering.`, 'La serie non ha trovato un numero libero: un amministratore apre una serie nuova con più cifre (Sistema › Documenti e numerazioni).')
}

/** The code of the company's only active series of a kind (its very first one is made here); several, or one that was closed, is a person's to fix. */
async function onlyActiveCode(tools: AllocationTools, companyId: string, kind: NumberKind, date: BusinessDate): Promise<string> {
  const { tx } = tools
  const rows = await tx.numberSeries.findMany({ where: { companyId, kind, status: 'ACTIVE' }, select: { code: true }, distinct: ['code'], orderBy: { code: 'asc' } })
  const label = kindLabel(kind)
  if (rows.length === 0) {
    if (await makeFirstSeries(tools, companyId, kind, date)) return onlyActiveCode(tools, companyId, kind, date)
    throw new NotFoundError(`This company has no active ${label} series; an admin sets it up under numbering.`, 'Questa società non ha una serie attiva per questi documenti: la imposta un amministratore (Sistema › Documenti e numerazioni).')
  }
  if (rows.length > 1) {
    throw new ValidationError(`This company has several ${label} series; name the one to use.`, [{ path: 'series', ...inWords(`One of ${rows.map((row) => row.code).join(', ')}.`, `Una di queste: ${rows.map((row) => row.code).join(', ')}.`) }], 'Questa società ha più serie per questi documenti: scegli quale usare.')
  }
  return rows[0]!.code
}

/**
 * For a record whose printed number is unique in the TENANT (a lot, an inspection, a release: each company's series
 * prints its own prefix), inside the same command, after allocateNumber: refuses in words (409) a number another series
 * of the tenant issued already (two companies' series set up with one prefix), before the record's unique key would
 * fail. It reads the ledger, which a floor session sees for its own kinds too (it sees only its site's records).
 */
export async function assertNumberUniqueInTenant(tools: Pick<CommandTools, 'tx'>, issued: IssuedNumber): Promise<void> {
  const other = await tools.tx.numberAllocation.findFirst({ where: { kind: issued.kind, formatted: issued.formatted, NOT: { seriesId: issued.seriesId } }, select: { id: true } })
  if (other) {
    const label = kindLabel(issued.kind)
    throw new InvalidStateError(`The ${label} number ${issued.formatted} was issued by another series of this factory already: give each company's ${label} series its own prefix (an admin, under numbering).`, `Il numero ${issued.formatted} è già di un’altra serie: ogni società ha bisogno del suo prefisso (un amministratore, in Sistema › Documenti e numerazioni).`)
  }
}
