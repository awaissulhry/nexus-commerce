/**
 * Insights › Tax, "What new papers count": the look before the press, and the press itself, for the setting of
 * services/paper-rule.ts. The look says what counts today and from now on, with one real order and both sums, and from which
 * day. Every change stands in Settings › Change history; only this window changes it back.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { writeSettingsAudit } from '../../utils/settings-audit.js'
import { invoiceVat, PLACE_SELECT } from '../fiscal-place.js'
import { drawUnkeptPaper, PAPER_ORDER_SELECT, paperOf } from '../fiscal-paper.js'
import { channelName } from '../numbers/look-at.js'
import { addDays, businessPlace, dayOf } from '../numbers/period.js'
import { paidOf } from '../orders/line-money.js'
import { paperRule, type PaperRule } from '../paper-rule.js'

/** A press that cannot be done as the person read it: the words say why. */
export class PaperRuleRefused extends Error {}

/** The first day of takings that is not touched yet: tomorrow by the clock of the file (UTC until 2026) and by the clock of the business. */
export const nextTakingsDay = (now: Date, timeZone: string): string => addDays([now.toISOString().slice(0, 10), dayOf(now, timeZone)].sort().at(-1)!, 1)

// ── the look before the press ───────────────────────────────────────────────────────────────────────────────────

export interface RuleExample {
  id: string
  number: string
  channel: string
  day: string
  /** Cents with VAT. `goods` null: this line does not stand on a paper while the setting is off. */
  lines: Array<{ kind: 'ITEM' | 'SHIPPING' | 'OTHER'; name: string; pieces: number; goods: number | null; paid: number }>
  goods: number
  paid: number
}
export interface RuleLook extends Omit<PaperRule, 'past'> {
  /** The takings change from this day on, when a person presses now. Send it back with the press. */
  nextDay: string
  /** The newest order where the two ways differ; null when no order of the last ones has shipping or a discount. */
  example: RuleExample | null
}

const LOOK_AT = 300
async function exampleOf(timeZone: string): Promise<RuleExample | null> {
  const orders = await prisma.order.findMany({
    where: { deletedAt: null, status: { notIn: ['CANCELLED', 'PENDING', 'AWAITING_PAYMENT'] }, currencyCode: 'EUR', totalPrice: { gt: 0 }, items: { some: {} }, OR: [{ marketplace: 'IT' }, { fiscalKind: { not: null } }, { channel: { not: 'AMAZON' } }] },
    orderBy: [{ purchaseDate: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }], take: LOOK_AT, select: { id: true, purchaseDate: true, createdAt: true, ...PLACE_SELECT, ...PAPER_ORDER_SELECT },
  })
  const differ = orders.map((order) => ({ order, paid: paidOf(order) })).filter(({ paid }) => paid.discount > 0 || paid.shipping + paid.other > 0)
  // One that shows both says the most.
  for (const { order } of [...differ.filter(({ paid }) => paid.discount > 0 && paid.shipping + paid.other > 0), ...differ]) {
    if ((await invoiceVat(order)).why) continue
    const [then, now] = [paperOf(order), drawUnkeptPaper(order, new Date())]
    const items = now.lines.map((l, i) => ({ kind: 'ITEM' as const, name: l.name, pieces: l.pieces, goods: Math.round(l.gross * 100), paid: then.lines[i].paidCents }))
    const extra = (['SHIPPING', 'OTHER'] as const).flatMap((kind) => { const cents = then.lines.reduce((s, l) => s + (l.kind === kind ? l.paidCents : 0), 0); return cents ? [{ kind, name: '', pieces: 1, goods: null, paid: cents }] : [] })
    return { id: order.id, number: order.channelOrderId, channel: channelName(order.channel), day: dayOf(order.purchaseDate ?? order.createdAt, timeZone), lines: [...items, ...extra], goods: Math.round(now.gross * 100), paid: then.totalCents }
  }
  return null
}

export async function paperRuleLook(now: Date = new Date()): Promise<RuleLook> {
  const { timeZone } = await businessPlace()
  const [{ on, takingsFrom }, example] = await Promise.all([paperRule(), exampleOf(timeZone)])
  return { on, takingsFrom, nextDay: nextTakingsDay(now, timeZone), example }
}

// ── the press ───────────────────────────────────────────────────────────────────────────────────────────────────

/** `nextDay` = the day the person read in the look. Pressed after midnight it is another one: they look again. */
export async function setPaperRule(input: { on: boolean; nextDay: string }, now: Date = new Date()): Promise<{ changed: boolean; on: boolean; takingsFrom: string | null }> {
  const { timeZone } = await businessPlace()
  const id = workspaceIdForQuery()
  const nextDay = nextTakingsDay(now, timeZone)
  const before = await paperRule()
  if (before.on === input.on) return { changed: false, on: before.on, takingsFrom: before.takingsFrom }
  if (input.nextDay !== nextDay) throw new PaperRuleRefused('A new day has begun since you opened this window. Look at the days again, then press.')
  // Turned off on the day it was turned on: no day of takings was counted that way.
  const past = !input.on && nextDay > before.takingsFrom! ? [...before.past, { from: before.takingsFrom!, until: nextDay }] : before.past
  const { count } = await prisma.workspace.updateMany({
    where: { id, takingsRuleFrom: before.takingsFrom ? new Date(`${before.takingsFrom}T00:00:00Z`) : null },
    data: { takingsRuleFrom: input.on ? new Date(`${nextDay}T00:00:00Z`) : null, takingsRulePast: past.length ? past : Prisma.DbNull },
  })
  if (!count) throw new PaperRuleRefused('Somebody else changed this setting at the same moment. Look again.')
  await writeSettingsAudit({ key: 'paper-rule', action: 'update', before: { paidCounts: before.on, takingsFrom: before.takingsFrom }, after: { paidCounts: input.on, takingsFrom: nextDay } })
  return { changed: true, on: input.on, takingsFrom: input.on ? nextDay : null }
}
