/**
 * What the page of a file shows beside the plan itself (`preview.ts`) and beside the send (`apply.ts`): only `releaseStopped` writes, in the lines of the file.
 *
 *   before   the campaigns that would leave "down only", campaigns that would be paused, the budgets in the money of each
 *            market, and the money of each line. All of them over the whole file, not over the lines the answer has room for.
 *   after    what became of the changes of a file: they wait, arrived, were refused or were stopped (the queue knows).
 */
import { parseVocabulary } from '@nexus/shared/ads-bulksheet'
import prisma from '../../../db.js'
import { actorNames } from '../waste/hold.js'
import { currencyOf } from '../money-pages/shared.js'
import { NEXUS_STOPPED, PRESS_STOPPED, SENT_WITHOUT_THIS } from '../press-record.js'
import { SAVED_STOPPED } from '../../ads-core/ad-mutation-state.js'
import type { PreviewRow } from './preview.js'

/** An hour or a stop had this very number in force: nothing had to be sent, but it is the normal bid from now on. */
export const NORMAL_NOW = 'It is your normal bid now. This number was in force already, so nothing had to be sent'

const DOWN_ONLY = parseVocabulary('biddingStrategy', 'LEGACY_FOR_SALES')
const biddingOf = (r: PreviewRow) => (r.entity === 'Campaign' ? r.diffs.find((d) => d.field === 'Bidding strategy') : undefined)

/** A line that gives a campaign another bidding type than "down only". It needs a yes of its own. Pure. */
export function leavesDownOnly(r: PreviewRow): boolean {
  const d = biddingOf(r)
  return !!d && (r.status === 'UPDATE' || r.status === 'CONFLICT') && parseVocabulary('biddingStrategy', d.next) !== DOWN_ONLY
}

/** The lines that may be sent, and the ones that wait for that yes: such a line stays here as a whole. Pure. */
export function splitBidding(rows: readonly PreviewRow[], yes: unknown): { rows: PreviewRow[]; held: Array<{ rowIndex: number; label: string; message: string }> } {
  const said = new Set(Array.isArray(yes) ? yes : []), stays = (r: PreviewRow) => leavesDownOnly(r) && !said.has(r.rowIndex)
  return {
    rows: rows.filter((r) => !stays(r)),
    held: rows.filter(stays).map((r) => ({ rowIndex: r.rowIndex, label: r.label, message: `This campaign would leave “Down only” for “${biddingOf(r)!.next}”. Nothing of this line was sent` })),
  }
}

export interface FileBudget { currency: string | null; fromCents: number; toCents: number; campaigns: number }
export interface FileLook {
  /** Campaigns that would get another bidding type than "down only". */
  leaving: Array<{ rowIndex: number; label: string; from: string; to: string }>
  campaignPauses: number
  /** All budgets that change, added up for each money. */
  budgets: FileBudget[]
  /** The money of each line that names an amount; a line whose market is not known is absent. */
  money: Record<number, string>
}

const cents = (v: string): number => Math.round(Number(v || 0) * 100)
/** Pure: `marketMoney` says the money of a line. */
export function lookAt(rows: readonly PreviewRow[], marketMoney: (r: PreviewRow) => string | null, shown = 2000): FileLook {
  const budgets = new Map<string | null, FileBudget>(), money: Record<number, string> = {}
  let seen = 0
  for (const r of rows) {
    const d = r.entity === 'Campaign' && r.status !== 'CONFLICT' ? r.diffs.find((x) => x.field === 'Daily budget') : undefined
    if (d) {
      const currency = marketMoney(r), b = budgets.get(currency) ?? { currency, fromCents: 0, toCents: 0, campaigns: 0 }
      budgets.set(currency, { currency, fromCents: b.fromCents + cents(d.current), toCents: b.toCents + cents(d.next), campaigns: b.campaigns + 1 })
    }
    if (!r.diffs.length || seen++ >= shown) continue
    const own = marketMoney(r)
    if (own) money[r.rowIndex] = own
  }
  return {
    leaving: rows.filter(leavesDownOnly).map((r) => ({ rowIndex: r.rowIndex, label: r.label, from: biddingOf(r)!.current, to: biddingOf(r)!.next })),
    campaignPauses: rows.filter((r) => r.entity === 'Campaign' && r.diffs.some((d) => d.field === 'State' && d.next === 'paused')).length,
    budgets: [...budgets.values()], money,
  }
}

const TARGETS = new Set(['Keyword', 'Negative keyword', 'Campaign negative keyword', 'Product targeting', 'Negative product targeting'])
const PART = 5000
async function inParts<T>(ids: string[], read: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += PART) out.push(...(await read(ids.slice(i, i + PART))))
  return out
}
/** A line and what it stands on: the thing it changes, or for a new one the ad group or campaign it goes into. */
interface Placed { rowIndex: number; entity: string; targetId: string | null; parentId: string | null }
/** The money of the market of each line: at most one question for each kind of line, however long the file is. */
export async function moneyOfLines(lines: readonly Placed[]): Promise<Map<number, string>> {
  const camps = new Set<string>(), groups = new Set<string>(), targets = new Set<string>(), at = new Map<number, string>()
  for (const l of lines) {
    const id = l.targetId ?? l.parentId
    if (!id) continue
    at.set(l.rowIndex, id)
    // A new blocked word of a campaign and a new ad group stand on the campaign, everything else that is new on its ad group.
    if (!l.targetId) (l.entity === 'Ad group' || l.entity === 'Campaign negative keyword' ? camps : groups).add(id)
    else if (l.entity === 'Campaign') camps.add(id)
    else if (l.entity === 'Ad group') groups.add(id)
    else if (TARGETS.has(l.entity)) targets.add(id)
  }
  const [c, g, t, toMoney] = await Promise.all([
    inParts([...camps], (part) => prisma.campaign.findMany({ where: { id: { in: part } }, select: { id: true, marketplace: true } })),
    inParts([...groups], (part) => prisma.adGroup.findMany({ where: { id: { in: part } }, select: { id: true, campaign: { select: { marketplace: true } } } })),
    inParts([...targets], (part) => prisma.adTarget.findMany({ where: { id: { in: part } }, select: { id: true, adGroup: { select: { campaign: { select: { marketplace: true } } } } } })),
    currencyOf(),
  ])
  const market = new Map<string, string | null>([...c.map((x): [string, string | null] => [x.id, x.marketplace]), ...g.map((x): [string, string | null] => [x.id, x.campaign.marketplace]), ...t.map((x): [string, string | null] => [x.id, x.adGroup.campaign.marketplace])])
  const out = new Map<number, string>()
  for (const [row, id] of at) { const m = market.get(id), own = m ? toMoney(m) : null; if (own) out.set(row, own) }
  return out
}
export async function fileLook(rows: readonly PreviewRow[]): Promise<FileLook> {
  const money = await moneyOfLines(rows.filter((r) => r.diffs.length))
  return lookAt(rows, (r) => money.get(r.rowIndex) ?? null)
}

/** How often a send of a file says that it goes on. */
const SEND_BEAT_MS = 20_000
/** After how long without a word nobody sends it any more: its server ended. Later than its press is stopped for the same reason (left-presses.ts), so the lines that went back then are among the ones that can be sent. */
export const SEND_SILENT_MS = 5 * 60_000
/** Until the returned function is called: "this file is still being sent". */
export function sendAlive(jobId: string): () => void {
  const beat = setInterval(() => { prisma.importJob.updateMany({ where: { id: jobId, status: 'APPLYING' }, data: { status: 'APPLYING' } }).catch(() => undefined) }, SEND_BEAT_MS)
  beat.unref?.()
  return () => clearInterval(beat)
}
/** A send that said nothing for minutes: its server ended in the middle. Pure. */
export const sendDied = (j: { status: string; updatedAt: Date }, now = Date.now()): boolean => j.status === 'APPLYING' && now - j.updatedAt.getTime() > SEND_SILENT_MS

const BROKE_OFF = 'Nexus ended while it sent this file. What is not sent can be sent now'
interface JobRow { id: string; status: string; successRows: number; failedRows: number; errorSummary: string | null; completedAt: Date | null; updatedAt: Date }
/**
 * The files as they are now. `open`: lines that ask for something and were not sent (a stop came first, or they wait for a yes),
 * so no list says "all" when it is not all. One whose server ended while it was sent is one that was sent in part: its lines
 * are counted here, because nobody counted them then.
 */
export async function jobsNow<J extends JobRow>(jobs: readonly J[]): Promise<Array<J & { open: number }>> {
  const begun = jobs.filter((j) => !['PROCESSING', 'PENDING_PREVIEW', 'FAILED'].includes(j.status)).map((j) => j.id)
  const rows = begun.length ? await prisma.$queryRaw<Array<{ job: string; status: string; open: boolean; lines: number }>>`
    SELECT "jobId" AS "job", "status", ("status" = 'PENDING' OR ("status" = 'FAILED' AND ("errorMessage" LIKE ${`%${PRESS_STOPPED}`} OR "errorMessage" LIKE ${`%${NEXUS_STOPPED}`} OR "errorMessage" LIKE ${`%${SENT_WITHOUT_THIS}`}))) AS "open", COUNT(*)::int AS "lines"
    FROM "ImportJobRow" WHERE "jobId" = ANY(${begun}) AND COALESCE("parsedValues"->>'operation', '') <> '' GROUP BY 1, 2, 3` : []
  const of = new Map<string, { open: number; stopped: number; sent: number }>()
  for (const r of rows) {
    const x = of.get(r.job) ?? { open: 0, stopped: 0, sent: 0 }
    if (r.open) x.open += r.lines
    if (r.open && r.status === 'FAILED') x.stopped += r.lines
    if (r.status === 'SUCCESS') x.sent += r.lines
    of.set(r.job, x)
  }
  return jobs.map((j) => {
    const x = of.get(j.id) ?? { open: 0, stopped: 0, sent: 0 }, now = { ...j, open: x.open, failedRows: Math.max(0, j.failedRows - x.stopped) }
    return sendDied(j) ? { ...now, status: 'FAILED_PARTIAL', successRows: x.sent, errorSummary: BROKE_OFF, completedAt: j.updatedAt } : now
  })
}

/** What became of a line that was sent: a change that was stopped and sent again later is the later one, a line with more changes says the one a person has to know about. */
const LINE_STATES = ['stopped', 'made', 'arrived', 'back', 'waits', 'refused'] as const
export type LineState = (typeof LINE_STATES)[number]
/** Lines of one file. `made`: new things, which go to the shop at once and never wait. `back`: taken back since. */
export type FileWay = Record<'waits' | 'arrived' | 'refused' | 'stopped' | 'made' | 'back', number>

export async function waysOf(jobIds: readonly string[]): Promise<Map<string, FileWay>> {
  const out = new Map<string, FileWay>()
  if (!jobIds.length) return out
  const sets = jobIds.map((id) => `import:${id}`)
  const rows = await prisma.$queryRaw<Array<{ set: string; state: number; lines: number }>>`
    SELECT "set", "state", COUNT(*)::int AS "lines" FROM (
      SELECT l."executionId" AS "set", l."entityId", MAX(CASE WHEN l."rolledBackAt" IS NOT NULL AND l."rollbackReason" = ${SAVED_STOPPED} THEN 0 WHEN l."rolledBackAt" IS NOT NULL THEN 3 WHEN l."outboundQueueId" IS NULL THEN 1 WHEN q."id" IS NULL THEN -1
        WHEN q."syncStatus"::text = 'CANCELLED' THEN 0 WHEN q."syncStatus"::text = 'SUCCESS' THEN 2 WHEN q."syncStatus"::text IN ('PENDING', 'IN_PROGRESS') THEN 4 ELSE 5 END)::int AS "state"
      FROM "AdvertisingActionLog" l LEFT JOIN "OutboundSyncQueue" q ON q."id" = l."outboundQueueId"
      WHERE l."executionId" = ANY(${sets}) GROUP BY 1, 2) x GROUP BY 1, 2`
  for (const r of rows) {
    const state = LINE_STATES[r.state], id = r.set.slice('import:'.length)
    if (state) out.set(id, { ...(out.get(id) ?? { waits: 0, arrived: 0, refused: 0, stopped: 0, made: 0, back: 0 }), [state]: r.lines })
  }
  return out
}

/** The same for each line of one file, by the thing it changed, and every change that still waits: a page opened again can stop them. */
export async function linesOf(jobId: string): Promise<{ lines: Map<string, { state: LineState; why?: string }>; waiting: Array<{ outboundQueueId: string; stopUntil: string }> }> {
  const rows = await prisma.$queryRaw<Array<{ entity: string; back: boolean; /** It went back with the stop of its press. */ unsent: boolean | null; asked: string | null; queue: string | null; status: string | null; why: string | null; until: Date | null; normal: boolean }>>`
    SELECT l."entityId" AS "entity", (l."rolledBackAt" IS NOT NULL) AS "back", (l."rollbackReason" = ${SAVED_STOPPED}) AS "unsent", l."outboundQueueId" AS "asked", q."id" AS "queue", q."syncStatus"::text AS "status", q."errorMessage" AS "why", q."holdUntil" AS "until",
      (l."amazonResponseStatus" IS NULL AND jsonb_exists(l."payloadAfter", 'normalBidCents')) AS "normal"
    FROM "AdvertisingActionLog" l LEFT JOIN "OutboundSyncQueue" q ON q."id" = l."outboundQueueId"
    WHERE l."executionId" = ${`import:${jobId}`} LIMIT 20000`
  const lines = new Map<string, { state: LineState; why?: string }>(), waiting = new Map<string, string>(), now = Date.now()
  for (const r of rows) {
    if (r.asked && !r.queue && !r.back) continue // its row of the queue is gone: nobody knows any more
    const state: LineState = r.back ? (r.unsent ? 'stopped' : 'back') : r.status === null ? 'made' : r.status === 'SUCCESS' ? 'arrived' : r.status === 'CANCELLED' ? 'stopped' : r.status === 'PENDING' || r.status === 'IN_PROGRESS' ? 'waits' : 'refused'
    const was = lines.get(r.entity)
    if (!was || LINE_STATES.indexOf(state) > LINE_STATES.indexOf(was.state)) lines.set(r.entity, { state, ...(state === 'refused' && r.why ? { why: r.why.slice(0, 300) } : state === 'made' && r.normal ? { why: NORMAL_NOW } : {}) })
    if (r.status === 'PENDING' && !r.back && r.queue && r.until && r.until.getTime() > now) waiting.set(r.queue, r.until.toISOString())
  }
  return { lines, waiting: [...waiting].map(([outboundQueueId, stopUntil]) => ({ outboundQueueId, stopUntil })) }
}

/** Every change of a file that can still be stopped, however many: it is stopped as one file, not by a list a page has to hold. */
export async function waitingOf(jobId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; until: Date | null }>>`
    SELECT DISTINCT q."id", q."holdUntil" AS "until" FROM "AdvertisingActionLog" l JOIN "OutboundSyncQueue" q ON q."id" = l."outboundQueueId"
    WHERE l."executionId" = ${`import:${jobId}`} AND l."rolledBackAt" IS NULL AND q."syncStatus"::text = 'PENDING'`, now = Date.now()
  return rows.flatMap((r) => (r.until && r.until.getTime() > now ? [r.id] : []))
}

/** A line that was stopped before it left was not sent: the same file can send it again (a line that was sent never runs twice). */
export async function releaseStopped(jobId: string): Promise<void> {
  const stopped = [...(await linesOf(jobId)).lines].flatMap(([entity, l]) => (l.state === 'stopped' ? [entity] : []))
  if (stopped.length) await prisma.importJobRow.updateMany({ where: { jobId, status: 'SUCCESS', targetId: { in: stopped } }, data: { status: 'PENDING', completedAt: null } })
}

/** Who brought a file in: their name, and whether it is the person who asks. */
export async function broughtBy(jobs: ReadonlyArray<{ id: string; createdBy: string | null }>, viewer: string | null): Promise<Map<string, { name: string | null; you: boolean }>> {
  const names = await actorNames(jobs.map((j) => j.createdBy)).catch(() => new Map<string, string>())
  return new Map(jobs.map((j) => [j.id, { name: (j.createdBy && names.get(j.createdBy)) || null, you: !!viewer && j.createdBy === viewer }]))
}
