/**
 * The older days of Amazon's money, read again once.
 *
 * Until 24 December 2026 a second parcel or a second refund of an order was "there already" and was thrown away, and a stored
 * refund did not say its VAT, its shipping and which fee came back. So the profit of the older days was too high. The daily read takes
 * the last three days only, and nobody should have to type a command for the rest: this reads them by itself.
 *
 *   how much    the 180 days before the first night, the newest first, at most 30 days a night, in steps of 5 days
 *   once        per Amazon account (AmazonMoneyAgain): when the last step is done, it never runs again
 *   never twice every record is counted against the stored rows under the lock of its order (amazon-financial-events.service.ts), so
 *               a step that runs a second time, or beside the daily read, adds nothing
 *   too often   Amazon says "too many calls": it stops at once, nothing of that step is kept as done, and the next night goes on there
 *
 * It only reads at Amazon, through the gateway. It writes money records of orders Nexus holds, and nothing goes to a buyer.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { syncFinancialEvents } from './amazon-financial-events.service.js'
import { amazonAccountIdFor } from './listings/reported-sku.js'

const DAY_MS = 86_400_000
export const AGAIN_DAYS = 180
export const DAYS_A_NIGHT = 30
export const DAYS_A_STEP = 5
/** Amazon allows one call in two seconds: a rest between two steps. */
const REST_MS = 2_100

export type AgainStop = 'TOO_OFTEN' | 'NO_ANSWER'
export interface AgainNight { state: 'NO_ACCOUNT' | 'DONE_BEFORE' | 'READ' | 'FINISHED' | AgainStop; days: number; added: number; completed: number }
const nothing = (state: AgainNight['state']): AgainNight => ({ state, days: 0, added: 0, completed: 0 })

const tooOften = (error: unknown) => {
  const e = error as { code?: unknown; statusCode?: unknown; message?: unknown } | null
  return e?.code === 'QuotaExceeded' || e?.statusCode === 429 || /QuotaExceeded|too many requests|\b429\b/i.test(String(e?.message ?? error))
}
const midnight = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))

/** One night. `rest`: between two calls (0 in tests). */
export async function readOldAmazonMoney(now = new Date(), rest = REST_MS): Promise<AgainNight> {
  const connectionId = await amazonAccountIdFor()
  if (!connectionId) return nothing('NO_ACCOUNT')
  const upTo = midnight(now)
  const where = { workspace_connection: workspaceKey({ connectionId }) }
  const goal = new Date(upTo.getTime() - AGAIN_DAYS * DAY_MS)
  // Two first nights at once leave one row.
  await prisma.amazonMoneyAgain.createMany({ data: [{ connectionId, upTo, goal, doneTo: upTo }], skipDuplicates: true })
  let row = await prisma.amazonMoneyAgain.findUniqueOrThrow({ where })
  if (row.finishedAt) return nothing('DONE_BEFORE')

  const night = nothing('READ')
  while (night.days < DAYS_A_NIGHT && row.doneTo > row.goal) {
    const to = row.doneTo
    const from = new Date(Math.max(row.goal.getTime(), to.getTime() - DAYS_A_STEP * DAY_MS))
    let read
    try {
      read = await syncFinancialEvents(from, to, { accountId: connectionId, once: true })
    } catch (error) {
      const stop: AgainStop = tooOften(error) ? 'TOO_OFTEN' : 'NO_ANSWER'
      logger.warn('[amazon money again] stopped for tonight', { stop, from: from.toISOString().slice(0, 10), error: error instanceof Error ? error.message : String(error) })
      await prisma.amazonMoneyAgain.updateMany({ where: { id: row.id }, data: { lastRunAt: new Date(), lastStop: stop } })
      return { ...night, state: stop }
    }
    const added = read.txCreated, completed = read.refundsCompleted ?? 0
    const finished = from <= row.goal
    // Another run was here at the same time: it wrote the same records (none twice) and moved the mark. This one goes home.
    const moved = await prisma.amazonMoneyAgain.updateMany({
      where: { id: row.id, doneTo: to }, data: { doneTo: from, added: { increment: added }, completed: { increment: completed }, lastRunAt: new Date(), lastStop: null, ...(finished ? { finishedAt: new Date() } : {}) },
    })
    if (!moved.count) return night
    night.days += Math.round((to.getTime() - from.getTime()) / DAY_MS)
    night.added += added
    night.completed += completed
    if (finished) { night.state = 'FINISHED'; break }
    row = { ...row, doneTo: from }
    if (rest && night.days < DAYS_A_NIGHT) await new Promise((done) => setTimeout(done, rest))
  }
  return night
}

/** What the page of profit says while it runs; null = nothing to say (it is done, or it never began). */
export interface AgainState {
  /** Days (YYYY-MM-DD) from here on are read; the read goes back to `goal`. */
  doneFrom: string
  goal: string
  nightsLeft: number
  lastStop: AgainStop | null
}
export async function oldAmazonMoneyState(): Promise<AgainState | null> {
  const row = await prisma.amazonMoneyAgain.findFirst({ where: { finishedAt: null }, orderBy: { startedAt: 'desc' } })
  if (!row) return null
  const day = (at: Date) => at.toISOString().slice(0, 10)
  return { doneFrom: day(row.doneTo), goal: day(row.goal), nightsLeft: Math.max(1, Math.ceil((row.doneTo.getTime() - row.goal.getTime()) / DAY_MS / DAYS_A_NIGHT)), lastStop: row.lastStop as AgainStop | null }
}
