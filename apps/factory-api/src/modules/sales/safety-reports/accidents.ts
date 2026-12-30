import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { SALES_SAFETY_LOG, SALES_SAFETY_VIEW } from '@nexus/factory-domain/sales/safety-reports/permissions'
import { ACCIDENT_LOG_RECORD, logStateOf, revisionProblems, SAFETY_LAW, SAFETY_LIMITS, type AccidentOutcome } from '@nexus/factory-domain/sales/safety-reports/rules'
import { ACCIDENT_LOG_FILTERS, accidentTest } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf } from '../../../platform/list-filters/where'
import { refuse } from '../service/open'
import { hiddenLinksOf } from '../service/store' // FR-1
import { LOG_WORDS, officeOf, officeReport } from './access'
import { reportWall } from './office'
import { asDay, dayOf, LOG_COLUMNS, lockReport, peopleOf, revisionsOf, revisionView, touchReport } from './store'
import { reportRecordOf, type ReportView } from './view'
import { groupToday, testOnItsDay } from '../../../core/today'
import { companyZone } from '../../../core/zones'

/**
 * The accident log (B-W2b-351; SAL-423; GPSR, Reg. (EU) 2023/988 art. 20; design compliance.register "Accident log (W2b)",
 * B-W2b-357's screen): one entry per report, append-only (the database refuses an UPDATE, also to the owner): revision 1 records
 * the accident, a later revision corrects or completes it with why, or records when the market surveillance authority was told
 * (through the Safety Business Gateway), by whom, its reference and the authority notice sent (a SENT notice of the company).
 * The newest revision is the entry. Kept whether or not GPSR reaches PPE (the Owner's Q37). Never the injury's words.
 *
 *   GET  /sales/safety-reports/accident-log          the log: the newest revision per report, the accident's day first
 *   GET  /sales/safety-reports/:id/accident-log      every revision of one report, newest first
 *   POST /sales/safety-reports/:id/accident-log      a new revision (what it leaves out is the newest's)
 */

export interface LogQuery {
  readonly companyId?: string | undefined
  readonly from?: BusinessDate | undefined
  readonly to?: BusinessDate | undefined
  readonly outcome?: AccidentOutcome | undefined
  readonly told?: 'yes' | 'no' | undefined
  readonly view?: 'toTell' | undefined
  readonly f?: string | undefined
  readonly limit?: number | undefined
}

type LogFilters = Pick<LogQuery, 'from' | 'to' | 'outcome' | 'told' | 'view'>
/** What the log decides about an accident from its newest revision. */
interface LogRow {
  readonly companyId: string
  readonly reportId: string
  readonly occurredOn: Date
  readonly outcome: string
  readonly authorityToldAt: Date | null
  /** The product the row shows: the report's. */
  readonly report: { readonly style: { readonly id: string } | null }
}
const mustTell = (row: LogRow): boolean => logStateOf({ outcome: row.outcome as AccidentOutcome, authorityToldAt: row.authorityToldAt }).mustTell

/** An accident as the bar asks it: on the day it is at its company. */
interface LoggedAccident {
  readonly companyId: string
  readonly outcome: string
  readonly told: boolean
  readonly styleId: string | null
  readonly occurredOn: string
}

/**
 * N33: the accidents the filters keep, the ones to tell the authority first, then the accident's day, newest first. Before, the page
 * did both over the first 200 rows it got: an older accident to tell could be missing from the list its tile counted.
 */
export function keptAccidents<Row extends LogRow>(newest: readonly Row[], query: LogFilters, passes: (row: LoggedAccident) => boolean = () => true): Row[] {
  return newest
    .filter((row) => (!query.from || dayOf(row.occurredOn) >= query.from) && (!query.to || dayOf(row.occurredOn) <= query.to))
    .filter((row) => !query.outcome || row.outcome === query.outcome)
    .filter((row) => !query.told || (query.told === 'yes') === (row.authorityToldAt !== null))
    .filter((row) => query.view !== 'toTell' || mustTell(row))
    .filter((row) => passes({ companyId: row.companyId, outcome: row.outcome, told: row.authorityToldAt !== null, styleId: row.report.style?.id ?? null, occurredOn: dayOf(row.occurredOn) }))
    .sort((a, b) => Number(mustTell(b)) - Number(mustTell(a)) || b.occurredOn.getTime() - a.occurredOn.getTime() || (a.reportId < b.reportId ? 1 : -1))
}

/** GET /sales/safety-reports/accident-log */
export async function accidentLog(caller: CommandCaller, query: LogQuery) {
  const context = officeOf(caller)
  const now = serverClock.now()
  const limit = Math.min(query.limit ?? SAFETY_LIMITS.list, SAFETY_LIMITS.logRead)
  const asks = asksOf(actorOf(context), ACCIDENT_LOG_FILTERS, query.f)
  if (query.from && query.to && query.from > query.to) throw new ValidationError('The period ends before it starts.', [{ path: 'querystring/to', ...inWords('On or after from.', 'Dal primo giorno in poi.') }], 'Il periodo finisce prima di cominciare.')
  return caller.withClient(async (client) => {
    const today = await groupToday(client, now)
    // fix-pr-8 (the brand wall): a report about a garment of another customer's private-label style is that customer's.
    const scope = reportWall(actorOf(context))
    const rows = await client.accidentLogEntry.findMany({
      where: { report: { AND: [scope, query.companyId ? { companyId: query.companyId } : {}] } },
      select: { ...LOG_COLUMNS, report: { select: { number: true, status: true, style: { select: { id: true, code: true, name: true } } } } },
      orderBy: [{ reportId: 'asc' }, { revision: 'desc' }],
    })
    const counts = new Map<string, number>()
    const newest: typeof rows = []
    for (const row of rows) {
      counts.set(row.reportId, (counts.get(row.reportId) ?? 0) + 1)
      if (counts.get(row.reportId) === 1) newest.push(row)
    }
    const kept = keptAccidents(newest, query, testOnItsDay(today, (day) => accidentTest(asks, day), (row: LoggedAccident) => row.companyId))
    // N33: the tiles count under the bar; To tell and Told pick "told" themselves.
    const others = new Map([...asks].filter(([field]) => field !== 'told'))
    const under = testOnItsDay(today, (day) => accidentTest(others, day), (row: LoggedAccident) => row.companyId)
    const period: LogFilters = { from: query.from, to: query.to, outcome: query.outcome }
    const shown = kept.slice(0, limit)
    // FR-1: a batch of ours the log names (filled in from the garment) only for a reader who reaches its customers.
    const hidden = await hiddenLinksOf(client, { actor: actorOf(context), permission: SALES_SAFETY_VIEW }, shown)
    return {
      entries: shown.map((row) => {
        const state = logStateOf({ outcome: row.outcome as AccidentOutcome, authorityToldAt: row.authorityToldAt })
        return {
          ...revisionView(row, hidden),
          reportId: row.reportId,
          companyId: row.companyId,
          number: row.report.number,
          reportStatus: row.report.status,
          style: row.report.style,
          revisions: counts.get(row.reportId) ?? 1,
          mustTell: state.mustTell,
          words: state.words,
        }
      }),
      total: kept.length,
      tiles: { entries: keptAccidents(newest, period, under).length, toTell: keptAccidents(newest, { ...period, view: 'toTell' }, under).length, told: keptAccidents(newest, { ...period, told: 'yes' }, under).length },
      law: SAFETY_LAW.log,
      q37: SAFETY_LAW.q37,
      people: await peopleOf(client, shown.flatMap((row) => [row.authorityToldById, row.createdById])),
      asOf: toUtcIso(now),
    }
  })
}

/** GET /sales/safety-reports/:reportId/accident-log */
export async function reportRevisions(caller: CommandCaller, reportId: string) {
  const { context, row } = await officeReport(caller, reportId)
  return caller.withClient(async (client) => {
    const revisions = await revisionsOf(client, row.id)
    const newest = revisions[0] ?? null
    // FR-1: a batch of ours filled in from the garment only for a reader who reaches its customers.
    const hidden = await hiddenLinksOf(client, { actor: actorOf(context), permission: SALES_SAFETY_VIEW }, revisions)
    return {
      reportId: row.id,
      number: row.number,
      revisions: revisions.map((revision) => revisionView(revision, hidden)),
      state: logStateOf(newest ? { outcome: newest.outcome as AccidentOutcome, authorityToldAt: newest.authorityToldAt } : null),
      people: await peopleOf(client, revisions.flatMap((entry) => [entry.authorityToldById, entry.createdById])),
    }
  })
}

export interface RevisionBody {
  readonly version: number
  readonly occurredOn?: BusinessDate | undefined
  readonly place?: string | undefined
  readonly outcome?: AccidentOutcome | undefined
  readonly styleId?: string | null | undefined
  readonly serial?: string | null | undefined
  readonly batchNumber?: string | null | undefined
  readonly authorityToldAt?: string | undefined
  readonly authorityReference?: string | null | undefined
  readonly authorityNoticeId?: string | null | undefined
  readonly note?: string | null | undefined
}

const trimmed = (value: string | null | undefined): string | null => (value === null || value === undefined ? null : value.trim())

/** POST /sales/safety-reports/:reportId/accident-log — a new revision; the authority told by the person who records it. */
export async function reviseAccident(caller: CommandCaller, reportId: string, body: RevisionBody, idempotencyKey?: string): Promise<{ report: ReportView; entry: ReturnType<typeof revisionView> }> {
  const { context, row: seen } = await officeReport(caller, reportId, SALES_SAFETY_LOG, LOG_WORDS)
  const { result } = await command(caller, { name: 'safetyReports.reviseAccident', idempotencyKey, input: { reportId, ...body } }, async (tools) => {
    // The log is kept also for a closed report (an authority told later).
    const row = await lockReport(tools, seen.id, body.version, { closedToo: true })
    const newest = (await revisionsOf(tools.tx, row.id))[0] ?? null
    const toldAt = body.authorityToldAt ? new Date(body.authorityToldAt) : (newest?.authorityToldAt ?? null)
    const fresh = body.authorityToldAt !== undefined
    const facts = {
      occurredOn: body.occurredOn ?? (newest ? dayOf(newest.occurredOn) : null),
      place: body.place !== undefined ? trimmed(body.place) : (newest?.place ?? null),
      outcome: body.outcome ?? ((newest?.outcome as AccidentOutcome | undefined) ?? null),
      styleId: body.styleId !== undefined ? body.styleId : (newest?.styleId ?? row.styleId),
      serial: body.serial !== undefined ? trimmed(body.serial) || null : (newest?.serial ?? row.garmentSerial ?? row.serial),
      batchNumber: body.batchNumber !== undefined ? trimmed(body.batchNumber) || null : (newest?.batchNumber ?? row.garmentBatch ?? row.batchNumber),
      authorityToldAt: toldAt,
      authorityToldById: fresh ? context.actorId : (newest?.authorityToldById ?? null),
      authorityReference: body.authorityReference !== undefined ? trimmed(body.authorityReference) || null : fresh ? null : (newest?.authorityReference ?? null),
      authorityNoticeId: body.authorityNoticeId !== undefined ? body.authorityNoticeId : fresh ? null : (newest?.authorityNoticeId ?? null),
      note: trimmed(body.note) || null,
    }
    const zone = await companyZone(tools.tx, row.companyId)
    const problems = revisionProblems({
      first: newest === null,
      occurredOn: facts.occurredOn,
      place: facts.place,
      outcome: facts.outcome,
      serial: facts.serial,
      batchNumber: facts.batchNumber,
      authorityToldAt: facts.authorityToldAt,
      authorityReference: facts.authorityReference,
      authorityNoticeId: facts.authorityNoticeId,
      note: facts.note,
      receivedOn: businessDate(row.receivedAt, zone),
      today: businessDate(tools.now, zone),
      now: tools.now,
      authorityDay: facts.authorityToldAt ? businessDate(facts.authorityToldAt, zone) : null,
    })
    if (facts.styleId && !(isUuid(facts.styleId) && (await tools.tx.style.findUnique({ where: { id: facts.styleId }, select: { id: true } })))) problems.push({ path: 'body/styleId', ...inWords('Not a style of the tenant.', 'Prodotto non trovato.') })
    if (facts.authorityNoticeId && body.authorityNoticeId !== undefined) {
      const notice = isUuid(facts.authorityNoticeId) ? await tools.tx.authorityNotice.findUnique({ where: { id: facts.authorityNoticeId }, select: { companyId: true, status: true } }) : null
      if (!notice || notice.companyId !== row.companyId || notice.status !== 'SENT') problems.push({ path: 'body/authorityNoticeId', ...inWords('A SENT authority notice of the report’s company.', 'Un avviso già inviato all’autorità, dell’azienda della segnalazione.') })
    }
    if (problems.length > 0) refuse(problems, 'The accident log cannot take this revision.', 'Il registro degli incidenti non può prendere questa versione.')
    const id = newId()
    const revision = (newest?.revision ?? 0) + 1
    const written = await tools.tx.accidentLogEntry.create({
      data: {
        id,
        companyId: row.companyId,
        reportId: row.id,
        revision,
        occurredOn: asDay(facts.occurredOn!),
        place: facts.place!,
        styleId: facts.styleId,
        serial: facts.serial,
        batchNumber: facts.batchNumber,
        outcome: facts.outcome!,
        authorityToldAt: facts.authorityToldAt,
        authorityToldById: facts.authorityToldAt ? facts.authorityToldById : null,
        authorityReference: facts.authorityReference,
        authorityNoticeId: facts.authorityNoticeId,
        note: facts.note,
        createdAt: tools.now,
        createdById: context.actorId,
      },
      select: LOG_COLUMNS,
    })
    await touchReport(tools, row)
    tools.audit({
      action: 'safetyReports.reviseAccident',
      recordType: ACCIDENT_LOG_RECORD,
      recordId: id,
      companyId: row.companyId,
      after: { reportId: row.id, revision, occurredOn: facts.occurredOn, place: facts.place, styleId: facts.styleId, serial: facts.serial, batchNumber: facts.batchNumber, outcome: facts.outcome, authorityToldAt: facts.authorityToldAt?.toISOString() ?? null, authorityReference: facts.authorityReference, authorityNoticeId: facts.authorityNoticeId, note: facts.note ? 'set' : null },
    })
    tools.emit({ type: 'accident_log.revised', subject: row.id, companyId: row.companyId, payload: { reportId: row.id, number: row.number, entryId: id, revision, outcome: facts.outcome!, authorityTold: facts.authorityToldAt !== null } })
    return revisionView(written, await hiddenLinksOf(tools.tx, { actor: actorOf(context), permission: SALES_SAFETY_VIEW }, [written])) // FR-1
  })
  return { report: await reportRecordOf(caller, seen.id), entry: result }
}
