/**
 * What happened with an order, newest first, in plain words: from the channel, the parcels, the waits and blocks, every try to
 * cancel with the channel's own words, the chat, the papers and the money that went back. Who did it, when a person did.
 *
 * No words of a chat and no address stand here: "The buyer wrote", not what. An act nobody gave words yet shows its own name,
 * so that nothing is left out in silence. READ ONLY.
 */
import type { Tone } from '@nexus/shared/messages'
import type { WindowEvent } from '@nexus/shared/orders'
import prisma from '../../db.js'
import { tryView } from '../order-cancellation/cancel-order.service.js'
import { triesOf } from '../order-cancellation/cancel-tries.js'
import { UNTIL_RELEASED } from '../fulfillment/order-wait.js'
import { NOTICE } from '../messages/thread-facts.js'
import { channelLabel } from '../pim/matrix-cells.js'
import { userNames } from '../supply/inbound-user-names.js'
import { restOfId } from '../returns/rest-of-refund.js'
import { changesOf, changeWords, type SizeChangeRow } from './change-size/changes.js'

const EVENTS_MAX = 200
const OUT_WORDS: Record<string, { words: string; tone: Tone }> = {
  SENT: { words: 'We answered', tone: 'neutral' }, FAILED: { words: 'A message did not go out', tone: 'danger' }, UNKNOWN: { words: 'Not sure a message went out', tone: 'danger' }, DRY_RUN: { words: 'A message stayed in Nexus: sending is off', tone: 'warning' }, SUPPRESSED: { words: 'A message was not sent: the buyer wants no mails', tone: 'warning' },
}
const REFUND_WORDS: Record<string, { words: (sum: string) => string; tone: Tone }> = {
  POSTED: { words: (sum) => `${sum} paid back`, tone: 'success' }, FAILED: { words: (sum) => `The refund of ${sum} was refused`, tone: 'danger' }, UNKNOWN: { words: (sum) => `Not sure ${sum} was paid back`, tone: 'danger' },
}
type Raw = { at: Date | null; words: string; detail?: string | null; who?: string | null; tone?: Tone }
const text = (value: unknown, key: string): string | null => { const v = (value as Record<string, unknown> | null)?.[key]; return typeof v === 'string' && v.trim() ? v.trim() : null }

/** Acts of the audit log in words. `null` = said already by another row, with better words. */
const ACTS: Record<string, { words: string; tone?: Tone } | null> = {
  'order.wait': { words: 'The parcel waits', tone: 'warning' }, 'order.wait.end': { words: 'The parcel waits no longer' }, 'order.block': { words: 'Stopped: the buyer is blocked', tone: 'danger' }, 'order.block.end': { words: 'Not stopped any more' },
  'order.change-size': null, hold: { words: 'Put on hold', tone: 'warning' }, release: { words: 'Released' }, 'print-label': { words: 'Label printed', tone: 'success' }, 'void-label': { words: 'Label cancelled' }, 'void-label-failed': { words: 'The carrier did not cancel the label', tone: 'danger' }, 'void-label-unknown': { words: 'Not sure the label was cancelled', tone: 'danger' }, 'void-checked': { words: 'Label checked at the carrier' },
  'label-bought-not-recorded': { words: 'A paid label was not written down', tone: 'danger' }, 'label-purchase-unknown': { words: 'Not sure a label was bought', tone: 'danger' }, 'label-purchase-started': null, 'label-purchase-cleared': null, 'label-purchase-reconciled': { words: 'The label was found at the carrier' },
  'ship-to-edit': { words: 'The address was changed' }, 'ship-to-revert': { words: 'The address is again the one of the channel' }, 'label-address-right': { words: 'A person looked: the address of the label is right' }, 'hard-delete': { words: 'A parcel was deleted for good' }, 'manual-total': { words: 'The total was typed' },
  'order.invoice-buyer': { words: 'The buyer on the invoice was typed' }, 'order.tax-data': { words: 'Tax data was typed' }, 'mark-shipped': { words: 'Marked shipped by hand' }, 'packed-by-scan': { words: 'Packed: what was scanned' }, 'mark-delivered': { words: 'A parcel was marked delivered by hand' }, 'service-chosen': { words: 'The carrier of a parcel was chosen by hand' }, 'tracking-carrier-changed': { words: 'Another carrier name was chosen for the channel' }, 'rules-rerun': { words: 'The shipping rules chose the carrier again' }, 'manual-cancel': { words: 'Cancelled by hand' }, 'shipped-after-cancel': { words: 'A person saw that it shipped all the same' }, 'shipped-after-cancel-undo': { words: 'Its pieces were put back into stock' }, 'invoice-assign': null, 'soft-delete': { words: 'Moved to the trash' }, restore: { words: 'Put back from the trash' }, join: { words: 'Two parcels joined into one' }, split: { words: 'Split into two parcels' }, 'ship-by-backfill': null, 'auto-cancel-from-order': null,
}
/** Another size: what was asked at Shopify, and what came of it; the reason in the words of the person. */
const changeEvents = (c: SizeChangeRow): Raw[] => [
  ...(c.way === 'SHOP' ? [{ at: c.askedAt, words: changeWords({ ...c, state: 'ASKING' }), who: c.askedBy, tone: 'info' as Tone }] : []),
  ...(c.way === 'HERE' || c.state !== 'ASKING' ? [{ at: c.settledAt ?? c.askedAt, words: changeWords(c.state === 'UNDONE' ? { ...c, state: 'DONE' } : c), detail: c.state === 'DONE' || c.state === 'UNDONE' ? c.reason : c.channelWords, who: c.askedBy, tone: (c.state === 'NOT_SURE' ? 'danger' : c.state === 'REFUSED' ? 'warning' : 'info') as Tone }] : []),
]
const sentence = (action: string) => { const words = action.replace(/[._-]+/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1) }

export async function orderHistory(orderId: string, may: { chats: boolean }): Promise<WindowEvent[] | null> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      channel: true, purchaseDate: true, createdAt: true, paidAt: true, shippedAt: true, deliveredAt: true, deliveredAtSource: true, cancelledAt: true,
      shipments: { select: { id: true, trackingNumber: true, shippedAt: true, deliveredAt: true, trackingEvents: { orderBy: { occurredAt: 'desc' }, take: 20, select: { occurredAt: true, description: true, location: true, source: true } } } },
      fiscalInvoice: { select: { invoiceNumber: true, issuedAt: true } }, reviewRequests: { select: { status: true, sentAt: true, scheduledFor: true } },
      returns: { select: { id: true, rmaNumber: true, channelData: true, closedWhy: true, createdAt: true, receivedAt: true, restockedAt: true, refunds: { select: { amountCents: true, currencyCode: true, channelStatus: true, channelPostedAt: true, createdAt: true } } } },
      notes: { select: { createdAt: true, authorUserId: true } },
    },
  })
  if (!order) return null
  const [changes, acts, tries, messages] = await Promise.all([
    changesOf(orderId),
    prisma.auditLog.findMany({ where: { OR: [{ entityType: 'Order', entityId: orderId }, { entityType: 'Shipment', entityId: { in: order.shipments.map((s) => s.id) } }] }, orderBy: { createdAt: 'desc' }, take: EVENTS_MAX, select: { action: true, userId: true, createdAt: true, before: true, after: true } }),
    triesOf(orderId),
    may.chats ? prisma.buyerMessage.findMany({ where: { deletedAt: null, OR: [{ orderId }, { thread: { orderId } }], status: { notIn: ['DRAFT'] } }, orderBy: { createdAt: 'desc' }, take: EVENTS_MAX, select: { direction: true, status: true, via: true, runId: true, channelAt: true, sentAt: true, createdAt: true, sentByUserId: true } }) : [],
  ])
  const name = channelLabel(order.channel)
  const money = (cents: number, currency: string) => new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(cents / 100)
  const raw: Raw[] = [
    { at: order.purchaseDate ?? order.createdAt, words: order.channel === 'MANUAL' ? 'Written by hand in Nexus' : `Ordered on ${name}`, tone: 'success' }, { at: order.paidAt, words: 'Paid' }, { at: order.cancelledAt, words: 'Cancelled', tone: 'danger' },
    ...(order.shipments.some((s) => s.shippedAt) ? [] : [{ at: order.shippedAt, words: 'Shipped', tone: 'success' as Tone }]),
    ...(order.shipments.some((s) => s.deliveredAt) || order.deliveredAtSource === 'HEURISTIC_FBA_3D' ? [] : [{ at: order.deliveredAt, words: 'Delivered', tone: 'success' as Tone }]),
    ...order.shipments.flatMap((s): Raw[] => [
      { at: s.shippedAt, words: 'The parcel left', detail: s.trackingNumber ? `Tracking ${s.trackingNumber}` : null, tone: 'success' }, { at: s.deliveredAt, words: 'Delivered', tone: 'success' },
      ...s.trackingEvents.filter((e) => e.source !== 'MANUAL').map((e): Raw => ({ at: e.occurredAt, words: e.description || 'Carrier scan', detail: e.location, tone: 'info' })),
    ]),
    ...acts.flatMap((act): Raw[] => {
      const known = act.action in ACTS ? ACTS[act.action] : { words: sentence(act.action) }
      if (!known) return []
      // A late order without a parcel is held until somebody releases it: no wait that ends by itself (order-wait.ts UNTIL_RELEASED).
      if (act.action === 'order.wait' && text(act.after, 'kind') === UNTIL_RELEASED) return [{ at: act.createdAt, words: 'Put on hold until somebody releases it', detail: text(act.after, 'reason'), who: act.userId, tone: 'warning' }]
      if (act.action === 'order.wait.end' && text(act.before, 'kind') === UNTIL_RELEASED) return [{ at: act.createdAt, words: 'Released', detail: text(act.before, 'reason'), who: act.userId, tone: known.tone }]
      const why = text(act.after, 'reason') ?? text(act.after, 'heldReason') ?? text(act.after, 'why') ?? text(act.before, 'reason')
      return [{ at: act.createdAt, words: known.words, detail: why, who: act.userId, tone: known.tone }]
    }),
    ...tries.flatMap((row): Raw[] => {
      const view = tryView(row)
      return [
        { at: row.askedAt, words: `${name} was asked to cancel the order`, detail: `Reason: ${row.reason}`, who: row.askedBy, tone: 'warning' },
        ...(row.settledAt ? [{ at: row.settledAt, words: view.words, detail: row.channelWords, who: row.settledBy, tone: (view.state === 'CANCELLED' ? 'success' : 'danger') as Tone }] : []),
      ]
    }),
    ...changes.flatMap(changeEvents),
    ...messages.map((m): Raw => {
      if (m.direction === 'IN') return { at: m.channelAt ?? m.createdAt, words: m.via === NOTICE ? `${name} sent a notice` : 'The buyer wrote', tone: 'info' }
      const said = OUT_WORDS[m.status] ?? { words: 'A message is on its way', tone: 'neutral' as Tone }
      return { at: m.sentAt ?? m.createdAt, words: m.runId && m.status === 'SENT' ? 'An automatic message went out' : said.words, who: m.runId ? null : m.sentByUserId, tone: said.tone }
    }),
    ...(order.fiscalInvoice ? [{ at: order.fiscalInvoice.issuedAt, words: `Invoice ${order.fiscalInvoice.invoiceNumber} made` }] : []),
    ...order.returns.flatMap((r): Raw[] => [
      // The rest of a refund is money, no second return (returns/rest-of-refund.ts).
      ...(restOfId(r) ? [] : [{ at: r.createdAt, words: 'Return asked', detail: r.rmaNumber, tone: 'warning' as Tone }]), { at: r.receivedAt, words: 'The return arrived' }, { at: r.restockedAt, words: 'The goods are back in stock' },
      ...r.refunds.map((f): Raw => { const said = REFUND_WORDS[f.channelStatus] ?? { words: (sum: string) => `${sum} to pay back`, tone: 'warning' as Tone }; return { at: f.channelPostedAt ?? f.createdAt, words: said.words(money(f.amountCents, f.currencyCode)), detail: restOfId(r) ? r.closedWhy : undefined, tone: said.tone } }),
    ]),
    ...order.reviewRequests.filter((r) => r.sentAt).map((r): Raw => ({ at: r.sentAt, words: 'Asked for a review' })), ...order.notes.map((n): Raw => ({ at: n.createdAt, words: 'Note written', who: n.authorUserId })),
  ]
  const names = await userNames(raw.map((e) => e.who))
  return raw.filter((e): e is Raw & { at: Date } => !!e.at).sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, EVENTS_MAX)
    .map((e) => ({ at: e.at.toISOString(), words: e.words, detail: e.detail ?? null, who: (e.who && (names.get(e.who) ?? (/^system/.test(e.who) ? 'Nexus' : null))) || null, tone: e.tone ?? 'neutral' }))
}
