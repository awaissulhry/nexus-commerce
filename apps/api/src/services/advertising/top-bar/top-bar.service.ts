/**
 * The one read of the bar on top of the advertising pages (@nexus/shared/ads-top-bar says what each part means). Every ads page
 * asks it every minute, so it only counts, on indexed columns, and it changes nothing: also the two switches are read here
 * without making their rows (the services that own them do that).
 */
import type { AdsStopCause, AdsTopBar, AdsTopBarChannel } from '@nexus/shared/ads-top-bar'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { adsMode } from '../ads-api-client.js'
import { cached } from '../ads-cache.js'
import { questionsWaiting } from '../today/asks.js'
import { marketsHeld } from '../../marketing/ebay-month-limit.js'
import { checkMarketingWriteGate } from '../../marketing/marketing-write-gate.js'
import { ebayMarketCode } from '../places/ebay.js'
import { AD_SYNC_TYPES } from '../../ads-core/ad-mutation-state.js'

const DAY = 86_400_000
const ROME = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
/** The last midnight in Rome. */
export function romeMidnight(now: Date): Date {
  const p = Object.fromEntries(ROME.formatToParts(now).map((x) => [x.type, Number(x.value)])) as Record<'hour' | 'minute' | 'second', number>
  const at = new Date(now.getTime() - (p.hour * 3600 + p.minute * 60 + p.second) * 1000 - now.getMilliseconds())
  // On the day the clock changes the hours since midnight are one more or one less than the clock says.
  const off = Number(ROME.formatToParts(at).find((x) => x.type === 'hour')!.value)
  return off === 0 ? at : new Date(at.getTime() + (off > 12 ? 24 - off : -off) * 3_600_000)
}

/** Who stopped it, from the name on the switch. */
const causeOf = (by: string | null | undefined): AdsStopCause => (by === 'auto:spend-ceiling' ? 'month_limit' : by && !/^(user:|operator)/.test(by) && /^(auto|system)/.test(by) ? 'safety' : 'person')

export async function adsTopBar(opts: { /** May see the ad spend: the words of a stop can name an amount. */ money: boolean; now?: Date }): Promise<AdsTopBar> {
  const now = opts.now ?? new Date(), today = romeMidnight(now), since = { gte: today }
  const unread: AdsTopBar['unread'] = []
  const or = async <T>(part: AdsTopBar['unread'][number], work: Promise<T>): Promise<T | null> => work.catch((err: unknown) => {
    unread.push(part); logger.warn('[top-bar] a part could not be read', { part, error: err instanceof Error ? err.message : String(err) })
    return null
  })
  const [amazon, ebay, alertsOpen, questions] = await Promise.all([
    or('amazon', amazonNow(today, since, now, opts.money)), or('ebay', ebayNow(since, opts.money)),
    // The list of the Alerts page looks at two weeks of every campaign: its number counts for two minutes. What a person has seen, put on quiet or repaired is not in it.
    or('alerts', cached('ads:top-bar:alerts', 120, async () => { const a = await (await import('../today/alerts.js')).alertsNow(7, now); if (a.unread.length) throw new Error(`not read: ${a.unread.join(', ')}`); return a.alerts.filter((x) => !x.mark).length })),
    or('questions', questionsWaiting()),
  ])
  return { at: now.toISOString(), today: today.toISOString(), channels: { amazon, ebay }, alertsOpen, questions, unread }
}

async function amazonNow(today: Date, since: { gte: Date }, now: Date, money: boolean): Promise<AdsTopBarChannel> {
  const types = { syncType: { in: [...AD_SYNC_TYPES] } }
  const [row, changesToday, onTheirWay, dead, stuck] = await Promise.all([
    prisma.adsAutomationState.findUnique({ where: { id: 'singleton' }, select: { autonomy: true, halted: true, haltedAt: true, haltedBy: true, haltReason: true } }),
    prisma.advertisingActionLog.count({ where: { createdAt: since, amazonResponseStatus: { in: ['SUCCESS', 'PENDING'] } } }),
    prisma.outboundSyncQueue.count({ where: { ...types, syncStatus: { in: ['PENDING', 'IN_PROGRESS'] } } }),
    prisma.outboundSyncQueue.count({ where: { ...types, isDead: true } }),
    // Older than a day and still on its way: it will not arrive by itself (the Trust page counts the same).
    prisma.outboundSyncQueue.count({ where: { ...types, isDead: false, syncStatus: { in: ['PENDING', 'IN_PROGRESS'] }, createdAt: { lt: new Date(now.getTime() - DAY) } } }),
  ])
  const server = process.env.NEXUS_ADS_AUTOMATION_KILL === '1'
  const stopped = server || row?.halted === true
  return {
    channel: 'amazon', testMode: adsMode() !== 'live', changesToday, onTheirWay: onTheirWay - stuck, notArrived: dead + stuck,
    // No row, or a level nobody knows: Nexus asks first, as the engines do (ads-automation-state.service.ts).
    nexus: stopped ? 'stopped' : row?.autonomy === 'AUTO' ? 'auto' : row?.autonomy === 'OFF' ? 'off' : 'asks',
    why: stopped ? { cause: server ? 'server' : causeOf(row!.haltedBy), since: server ? null : row!.haltedAt?.toISOString() ?? null, words: server || !money ? null : row!.haltReason } : null,
  }
}

async function ebayNow(since: { gte: Date }, money: boolean): Promise<AdsTopBarChannel> {
  const [row, held, today] = await Promise.all([
    prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' }, select: { globalMode: true, halted: true, haltedBy: true, haltReason: true, updatedAt: true } }),
    marketsHeld(),
    // eBay gets a change at once: nothing waits, and what it refused stands in the log of the day. What moves only a switch of Nexus is no change there.
    prisma.campaignAction.groupBy({ by: ['channelResponseStatus'], where: { channel: 'EBAY', createdAt: since, entityType: { not: 'AUTOMATION' } }, _count: true }),
  ])
  const n = (status: string) => today.find((t) => t.channelResponseStatus === status)?._count ?? 0
  const gate = checkMarketingWriteGate({ channel: 'EBAY', marketplace: 'EBAY_IT', payloadValueCents: 0 })
  return {
    channel: 'ebay', testMode: gate.allowed && gate.mode === 'sandbox', changesToday: n('SUCCESS') + n('PENDING'), onTheirWay: n('PENDING'), notArrived: n('FAILED'),
    nexus: row?.halted ? 'stopped' : row?.globalMode === 'AUTO' ? 'auto' : row?.globalMode === 'SUGGEST' ? 'asks' : 'off',
    why: row?.halted ? { cause: causeOf(row.haltedBy), since: row.updatedAt.toISOString(), words: money ? row.haltReason : null } : null,
    ...(held.size ? { marketsStopped: [...held.keys()].map(ebayMarketCode).sort() } : {}),
  }
}
