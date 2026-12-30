/**
 * Messages › Automatic — what is lost for good when messages that did not go yet are stopped: the untouched drafts are deleted, and every parcel
 * that waited for an answer ships as ordered, also the one that waits because its address misses the house number. The page does this at the press
 * of a person. Whoever presses for somebody else (Claude) says the numbers first, and the press refuses when more would go than was said.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { refuse } from '../refusal.js'

type Db = Prisma.TransactionClient | typeof prisma

export interface Freed { messages: number; parcels: number; /** Of these parcels: the ones that wait because the address misses a part. */ noAddress: number }

/** The parcels that wait for these questions now. When a question goes away, its parcel ships as ordered. */
export async function parcelsOf(runIds: readonly string[], db: Db = prisma, now = new Date()): Promise<Pick<Freed, 'parcels' | 'noAddress'>> {
  const waiting = runIds.length ? await db.order.findMany({ where: { shipSnoozeRunId: { in: [...runIds] }, shipSnoozedUntil: { gt: now } }, select: { shipSnoozeKind: true } }) : []
  return { parcels: waiting.length, noAddress: waiting.filter((order) => order.shipSnoozeKind === 'ADDRESS_CHECK').length }
}
const askedRuns = async (ruleId: string | undefined, db: Db): Promise<string[]> =>
  (await db.messageRuleRun.findMany({ where: { ...(ruleId ? { ruleId } : {}), state: { in: ['PLANNED', 'DRAFT'] }, waitUntil: { not: null } }, select: { id: true } })).map((run) => run.id)
/** The parcels that wait for a question of all messages, or of one. */
export const parcelsWaiting = async (ruleId?: string, db: Db = prisma) => parcelsOf(await askedRuns(ruleId, db), db)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const moreWords = (now: number, said: number) => `${plural(now, 'parcel')} would ship as ordered now, the request said ${said}. Ask again to see it as it is now.`

/**
 * Asked in the transaction that writes the switch, after it wrote: the planner waits for the same row, so no parcel begins to wait between this
 * count and the stop. `atMost` = what a person read; not said = the page's own press.
 */
export async function mustNotFreeMore(tx: Prisma.TransactionClient, ruleId: string | undefined, atMost: number | undefined): Promise<void> {
  if (atMost === undefined) return
  const { parcels } = await parcelsWaiting(ruleId, tx)
  if (parcels > atMost) refuse('HELD', moreWords(parcels, atMost))
}

// ── The same words everywhere ───────────────────────────────────────

/** "2 messages that did not go yet go away for good, and 1 parcel that waits for an answer ships as ordered". */
export const awayWords = ({ messages, parcels }: Pick<Freed, 'messages' | 'parcels'>): string =>
  `${messages ? `${plural(messages, 'message')} that did not go yet ${messages === 1 ? 'goes' : 'go'} away for good` : 'No message waits now'}${parcels ? `, and ${plural(parcels, 'parcel')} that ${parcels === 1 ? 'waits' : 'wait'} for an answer ${parcels === 1 ? 'ships' : 'ship'} as ordered` : ''}`
export const addressWarning = (noAddress: number): string[] =>
  (noAddress ? [`${noAddress} of these parcels ${noAddress === 1 ? 'waits' : 'wait'} because the address misses the house number or the phone: ${noAddress === 1 ? 'it' : 'they'} would leave without it.`] : [])
/** The numbers of a preview. `parcelsSaid` reads them back at the run. */
export const freedTotals = (freed: Freed) => ({ messagesThatGoAway: freed.messages, parcelsThatShip: freed.parcels, withoutFullAddress: freed.noAddress })
/** How many parcels the person who approved read; undefined = nobody approved anything. A preview without the number said none. */
export function parcelsSaid(approved: unknown): number | undefined {
  if (approved === undefined || approved === null) return undefined
  const said = (approved as { totals?: { parcelsThatShip?: unknown } | null }).totals?.parcelsThatShip
  return typeof said === 'number' ? said : 0
}
/** Why the run must stop, for a change whose parcels are counted outside a transaction; null = no more than was said. */
export function moreThanSaid(approved: unknown, now: number): string | null {
  const said = parcelsSaid(approved)
  return said !== undefined && now > said ? moreWords(now, said) : null
}
