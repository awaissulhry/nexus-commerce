/**
 * One reader for each kind of date. Each asks the area that owns the date, with that area's own right; nothing is worked out twice.
 * READ ONLY. A reader that fails takes only its own kinds with it (`calendar.ts`).
 */
import prisma from '../../db.js'
import { listBudgetSchedules } from '../advertising/ads-budget-schedule.service.js'
import { allOrders } from '../buying/order-list.js'
import { addDays, dayOf, startOf } from '../numbers/period.js'
import { listRetailEvents, listUpcomingEvents } from '../replenishment/retail-events.service.js'
import { publicDays, taxDays } from './public-days.js'
import { saleEntries } from './sale-entries.js'
import { longDay, many, within, type Ask, type Entry, type Kind } from './types.js'

export interface Source { id: string; kinds: Kind[]; /** The words when it could not be read. */ words: string; right: string; read: (ask: Ask) => Promise<Entry[]> }
const entry = (e: Partial<Entry> & Pick<Entry, 'id' | 'kind' | 'from' | 'text' | 'title'>): Entry => ({ until: null, detail: '', owner: null, lock: null, tone: null, facts: [], source: null, ...e })
const years = (ask: Pick<Ask, 'from' | 'until'>) => { const [a, b] = [Number(ask.from.slice(0, 4)), Number(ask.until.slice(0, 4))]; return Array.from({ length: b - a + 1 }, (_, i) => a + i) }
/** The moments of the days asked for. */
const moments = (ask: Ask) => ({ gte: startOf(ask.from, ask.timeZone), lt: startOf(addDays(ask.until, 1), ask.timeZone) })
const PUBLIC = 'A public date. It cannot move'
const ORDER = (id: string, number: string) => ({ label: `Open ${number}`, href: `/fulfillment/replenishment/purchase-orders?view=all&po=${id}` })

/** Purchase orders: what comes, what is late, what came. The same read as the Purchase orders page. */
async function arrivals(ask: Ask): Promise<Entry[]> {
  const orders = (await allOrders(ask.now)).filter((o) => !o.po.deletedAt)
  const own = orders.flatMap(({ po, pieces, facts, arrives }): Entry[] => {
    const from = po.supplier?.name ? ` from ${po.supplier.name}` : '', owner = ORDER(po.id, po.poNumber)
    const base = { kind: 'arrive' as const, title: `${po.poNumber}${from}`, owner }
    if (facts.state === 'received' && facts.due.cameAt) {
      const late = facts.due.cameLateDays ?? 0
      return [entry({ ...base, id: `po:${po.id}`, from: dayOf(facts.due.cameAt, ask.timeZone), text: `${po.poNumber} came`, detail: `${many(pieces.received, 'piece')} came${late > 0 ? ` ${many(late, 'day')} late` : late === 0 ? ' on the day' : ' early'}.`, lock: 'It has happened', facts: [['Pieces', String(pieces.received)]] })]
    }
    const at = facts.due.lateDays > 0 ? facts.due.date : arrives ?? facts.due.date
    if (!at || !['with-supplier', 'on-the-way'].includes(facts.group) || facts.state === 'declined') return []
    const left = Math.max(0, pieces.pieces - pieces.received - pieces.closedShort)
    if (!left) return []
    const day = dayOf(at, ask.timeZone), late = facts.due.lateDays, asks = facts.state === 'new_date'
    return [entry({
      ...base, id: `po:${po.id}`, from: day, lock: 'The date of the supplier. Change it in the order', tone: late > 0 ? 'late' : asks ? 'now' : null,
      text: late > 0 ? `Late: ${po.poNumber}` : `${po.poNumber}, ${pieces.received ? `last ${left}` : many(left, 'piece')}`,
      detail: late > 0 ? `${many(left, 'piece')} were due on ${longDay(day)}. ${many(late, 'day')} late${arrives && arrives > at ? `, now for ${longDay(dayOf(arrives, ask.timeZone))}` : ', no new date'}.` : asks ? `They ask for ${facts.answer.date ? longDay(dayOf(facts.answer.date, ask.timeZone)) : 'another day'}. Say yes or no to it.` : pieces.received ? `${pieces.received} of ${pieces.pieces} came already.` : facts.answer.word === 'yes' ? 'The supplier said yes to this day.' : 'The supplier has not said yes to this day.',
      facts: [['Pieces', String(left)]],
    })]
  })
  // Goods that come without an order to a supplier: a work order, a move between places.
  const other = await prisma.inboundShipment.findMany({ where: { deletedAt: null, purchaseOrderId: null, type: { in: ['MANUFACTURING', 'TRANSFER', 'SUPPLIER'] }, status: { notIn: ['CANCELLED', 'DRAFT'] }, expectedAt: moments(ask) }, take: 300, select: { id: true, type: true, reference: true, asnNumber: true, expectedAt: true, arrivedAt: true, items: { select: { quantityExpected: true } } } })
  return [...own, ...other.map((s) => {
    const name = s.reference ?? s.asnNumber ?? 'Delivery', count = s.items.reduce((n, i) => n + i.quantityExpected, 0), day = dayOf(s.expectedAt!, ask.timeZone), late = !s.arrivedAt && day < ask.today
    return entry({ id: `inbound:${s.id}`, kind: 'arrive', from: day, text: late ? `Late: ${name}` : `${name}, ${many(count, 'piece')}`, title: name, detail: s.type === 'TRANSFER' ? 'Goods that move from another place of yours.' : s.type === 'MANUFACTURING' ? 'From a work order.' : 'A delivery without an order.', owner: { label: 'Open the delivery', href: `/fulfillment/inbound?shipment=${s.id}` }, lock: s.arrivedAt ? 'It has happened' : 'Change it in the delivery', tone: late ? 'late' : null, facts: [['Pieces', String(count)]] })
  })]
}

/** The last day to order, from the open suggestions of Replenishment: one entry for each supplier, on its first day. */
async function orderBy(ask: Ask): Promise<Entry[]> {
  const rows = await prisma.replenishmentRecommendation.findMany({
    where: { status: 'ACTIVE', needsReorder: true, daysOfStockLeft: { not: null }, OR: [{ dismissedAt: null }, { dismissedAt: { lt: new Date(ask.now.getTime() - 14 * 86_400_000) } }] },
    select: { productId: true, daysOfStockLeft: true, leadTimeDays: true, generatedAt: true, reorderQuantity: true, preferredSupplierId: true, isManufactured: true }, orderBy: { generatedAt: 'desc' }, take: 20_000,
  })
  const seen = new Set<string>()
  const bySupplier = new Map<string, { first: string; sizes: number; pieces: number; past: number }>()
  for (const r of rows) {
    if (seen.has(r.productId)) continue // the newest suggestion of a size speaks
    seen.add(r.productId)
    const key = r.isManufactured ? 'WORK' : r.preferredSupplierId ?? 'NONE'
    const day = addDays(dayOf(r.generatedAt, ask.timeZone), r.daysOfStockLeft! - r.leadTimeDays)
    const s = bySupplier.get(key) ?? { first: day, sizes: 0, pieces: 0, past: 0 }
    bySupplier.set(key, { first: day < s.first ? day : s.first, sizes: s.sizes + 1, pieces: s.pieces + r.reorderQuantity, past: s.past + (day < ask.today ? 1 : 0) })
  }
  const names = new Map((await prisma.supplier.findMany({ where: { id: { in: [...bySupplier.keys()] } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]))
  return [...bySupplier].map(([key, s]): Entry => {
    // A day that has gone by is today's work.
    const past = s.first < ask.today, day = past ? ask.today : s.first
    const from = key === 'WORK' ? 'your own workshop' : names.get(key) ?? 'no supplier yet'
    return entry({
      id: `order:${key}`, kind: 'order', from: day, text: `Order by: ${key === 'NONE' ? many(s.sizes, 'size') : from}`, title: past ? `Order now: ${many(s.sizes, 'size')} from ${from}` : `Order by ${longDay(day)}: ${many(s.sizes, 'size')} from ${from}`, tone: past || day <= addDays(ask.today, 7) ? 'now' : null,
      detail: past ? `${many(s.past, 'size')} should have been ordered already, so the shelf can be empty before the goods are here.` : 'Order until this day, and the goods are here before the stock ends.', lock: 'Counted back from the day the stock ends',
      owner: { label: 'Open the buy list', href: key === 'NONE' || key === 'WORK' ? '/fulfillment/replenishment' : `/fulfillment/replenishment?supplier=${key}` }, facts: [['Sizes', String(s.sizes)], ['Pieces', s.pieces.toLocaleString('en-GB')]],
    })
  })
}
/** The last day to order for an event: the prep days of the event, as Replenishment counts them. */
async function eventOrders(ask: Ask): Promise<Entry[]> {
  const { events } = await listUpcomingEvents(ask.now)
  return events.filter((e) => e.needPoCount > 0 && e.prepDeadline).map((e) => entry({
    id: `order-event:${e.id}`, kind: 'order', from: e.prepDeadline!, text: `Order by: ${e.name}`, title: `Last day to order for ${e.name}`, tone: e.prepDeadline! >= ask.today && e.prepDeadline! <= addDays(ask.today, 7) ? 'now' : null,
    detail: `${many(e.needPoCount, 'size')} still need an order before ${e.name} on ${longDay(e.startDate!)}.`, lock: `Counted back ${e.prepLeadTimeDays} days from the event`, owner: { label: 'Open the buy list', href: '/fulfillment/replenishment' }, facts: [['Sizes', String(e.needPoCount)]],
  }))
}

/** Boxes to Amazon: the day a send leaves and the day its goods should be there. */
async function toAmazon(ask: Ask): Promise<Entry[]> {
  const [plans, moving] = await Promise.all([
    prisma.fbaInboundPlanV2.findMany({ where: { cancelledAt: null, readyToShipOn: moments(ask) }, select: { id: true, name: true, readyToShipOn: true, confirmedAt: true, shipmentIds: true }, take: 300 }),
    prisma.inboundShipment.findMany({ where: { type: 'FBA', deletedAt: null, status: { notIn: ['CANCELLED', 'DRAFT'] }, expectedAt: moments(ask) }, select: { id: true, reference: true, fbaShipmentId: true, expectedAt: true, arrivedAt: true, items: { select: { quantityExpected: true } } }, take: 300 }),
  ])
  return [
    ...plans.map((p) => entry({ id: `fba:${p.id}`, kind: 'amazon', from: dayOf(p.readyToShipOn!, ask.timeZone), text: `${p.name ?? 'Boxes'} leaves`, title: `${p.name ?? 'A send'} leaves for Amazon`, detail: p.confirmedAt ? 'Amazon said yes to it.' : 'Not confirmed at Amazon yet.', owner: { label: 'Open the send', href: `/fulfillment/outbound/fba?plan=${p.id}` }, lock: p.confirmedAt ? 'The transport is booked' : 'Change it in the send', facts: p.shipmentIds.length ? [['Shipments', String(p.shipmentIds.length)]] : [] })),
    ...moving.map((s) => { const n = s.items.reduce((k, i) => k + i.quantityExpected, 0); return entry({ id: `fba-in:${s.id}`, kind: 'amazon', from: dayOf(s.arrivedAt ?? s.expectedAt!, ask.timeZone), text: `${many(n, 'pc', 'pcs')} at Amazon`, title: `${many(n, 'piece')} ${s.arrivedAt ? 'came to' : 'should be at'} Amazon`, detail: s.fbaShipmentId ?? s.reference ?? '', owner: { label: 'Open the send', href: '/fulfillment/outbound/fba' }, lock: 'Amazon sets this date', facts: [['Pieces', String(n)]] }) }),
  ]
}

/** A pick-up that is booked for one day. The ones of every week stand in "Every day". */
async function pickups(ask: Ask): Promise<Entry[]> {
  const rows = await prisma.pickupSchedule.findMany({ where: { isRecurring: false, status: 'ACTIVE', scheduledFor: moments(ask) }, select: { id: true, scheduledFor: true, windowStart: true, windowEnd: true, carrier: { select: { name: true, code: true } } }, take: 300 })
  return rows.map((p) => entry({ id: `pickup:${p.id}`, kind: 'carrier', from: dayOf(p.scheduledFor!, ask.timeZone), text: `Pick-up: ${p.carrier.name}`, title: `${p.carrier.name} comes`, detail: p.windowStart ? `From ${p.windowStart}${p.windowEnd ? ` to ${p.windowEnd}` : ''}.` : 'The time is not known.', owner: { label: 'Open the carriers', href: '/fulfillment/outbound/carriers' }, lock: 'It is booked at the carrier. Cancel it there and book again' }))
}

/** Events a person or Nexus wrote down. One with a price action is a sale and stands there. */
async function ownEvents(ask: Ask): Promise<Entry[]> {
  const { events } = await listRetailEvents()
  return events.filter((e) => e.readOnlyReason !== 'PRICING').map((e) => entry({
    id: `event:${e.id}`, kind: 'event', from: e.startDate!, until: e.endDate === e.startDate ? null : e.endDate, text: e.name, title: e.name, detail: e.description ?? '', lock: e.editable ? null : 'It came with the event list. Make your own to change it', owner: null,
    source: e.source === 'AMAZON_OFFICIAL' ? 'Amazon' : e.source === 'CUSTOM' ? null : 'The event list',
    facts: [...(e.expectedLift > 1 ? [['Orders', `about ${e.expectedLift} times as many`] as [string, string]] : []), ...([e.channel, e.marketplace, e.productType].some(Boolean) ? [['For', [e.channel, e.marketplace, e.productType].filter(Boolean).join(', ')] as [string, string]] : []), ['Order', `${many(e.prepLeadTimeDays, 'day')} before`]],
    ...(e.editable ? { own: { title: e.name, words: e.description ?? '', lift: e.expectedLift, updatedAt: e.updatedAt } } : {}),
  })).filter((e) => within(e, ask))
}
async function publicEvents(ask: Ask): Promise<Entry[]> {
  const [places, suppliers] = await Promise.all([
    prisma.channelListing.findMany({ where: { isPublished: true }, distinct: ['marketplace'], select: { marketplace: true } }),
    prisma.supplier.groupBy({ by: ['country'], where: { isActive: true }, _count: true }),
  ])
  const markets = [...new Set([ask.country, ...places.map((p) => p.marketplace)])].filter((m) => ['IT', 'DE', 'FR', 'ES', 'UK'].includes(m))
  const from = new Map(suppliers.flatMap((s) => (s.country ? [[s.country.trim().toUpperCase().slice(0, 2), s._count] as const] : [])))
  return publicDays(years(ask), markets, ask.country, from).map((d) => entry({ id: `public:${d.key}`, kind: d.kind, from: d.from, until: d.until ?? null, text: d.text, title: d.title, detail: d.detail, source: d.source, lock: PUBLIC, owner: d.kind === 'carrier' ? { label: 'Open the ship queue', href: '/fulfillment/outbound' } : null })).filter((e) => within(e, ask))
}
async function tax(ask: Ask): Promise<Entry[]> {
  return taxDays(years(ask), ask.country).filter((d) => within({ from: d.from, until: null }, ask)).map((d) => entry({ id: `public:${d.key}`, kind: 'tax', from: d.from, text: d.text, title: d.title, detail: d.detail, source: d.source, lock: PUBLIC, tone: d.from >= ask.today && d.from <= addDays(ask.today, 7) ? 'now' : null, owner: { label: 'Open Tax', href: '/insights/tax' } }))
}

/** What the ads pages planned. Read only: they are changed there. Many campaigns on one day are one line. */
async function ads(ask: Ask): Promise<Entry[]> {
  const at = moments(ask)
  const [schedules, amazon, ebay] = await Promise.all([
    listBudgetSchedules(), // the ads area's own list: its table is read there only
    prisma.campaign.findMany({ where: { status: { not: 'ARCHIVED' }, OR: [{ startDate: at }, { endDate: at }] }, select: { id: true, name: true, startDate: true, endDate: true }, take: 2000 }),
    prisma.ebayCampaign.findMany({ where: { OR: [{ startDate: at }, { endDate: at }] }, select: { id: true, name: true, startDate: true, endDate: true }, take: 2000 }),
  ])
  const plans = schedules.filter((p) => p.enabled && p.startDate && p.startDate < at.lt && (!p.endDate || p.endDate >= at.gte))
  const days = new Map<string, string[]>()
  for (const c of [...amazon, ...ebay]) for (const [what, when] of [['starts', c.startDate], ['ends', c.endDate]] as const) if (when && when >= at.gte && when < at.lt) { const key = `${dayOf(when, ask.timeZone)}|${what}`; days.set(key, [...(days.get(key) ?? []), c.name]) }
  const owner = { label: 'Open Ads', href: '/marketing/ads' }, lock = 'Change it in Ads'
  return [
    ...plans.map((p) => { const count = Array.isArray(p.campaigns) ? p.campaigns.length : 0, last = p.endDate ? dayOf(p.endDate, ask.timeZone) : null, first = dayOf(p.startDate!, ask.timeZone); return entry({ id: `budget:${p.id}`, kind: 'ads', from: first, until: last && last > first ? last : null, text: p.name, title: p.name, detail: `A plan for the budget of ${many(count, 'campaign')}.${last ? '' : ' It has no last day.'}`, owner, lock }) }),
    ...[...days].map(([key, names]) => { const [day, what] = key.split('|'), one = names.length === 1; return entry({ id: `campaigns:${key}`, kind: 'ads', from: day, text: one ? `${what === 'starts' ? 'Ad starts' : 'Ad ends'}: ${names[0]}` : `${names.length} campaigns ${what === 'starts' ? 'start' : 'end'}`, title: one ? `${names[0]} ${what}` : `${names.length} campaigns ${what === 'starts' ? 'start' : 'end'}`, detail: names.slice(0, 6).join(', ') + (names.length > 6 ? ` and ${names.length - 6} more` : ''), owner, lock }) }),
  ]
}

/** What goes live on a day: photos and new listings. */
async function content(ask: Ask): Promise<Entry[]> {
  const at = moments(ask), waits = { status: 'PENDING', scheduledFor: at }
  const [photos, listings] = await Promise.all([
    prisma.scheduledImagePublish.findMany({ where: waits, select: { id: true, scheduledFor: true, channel: true, marketplace: true, product: { select: { id: true, name: true } } }, take: 300 }),
    prisma.scheduledWizardPublish.findMany({ where: waits, select: { id: true, scheduledFor: true, wizardId: true }, take: 300 }),
  ])
  return [
    ...photos.map((p) => { const name = p.product.name.split(/,| [–|-] /)[0].trim(); return entry({ id: `photos:${p.id}`, kind: 'content', from: dayOf(p.scheduledFor, ask.timeZone), text: `Photos: ${name}`, title: `New photos of ${name} go live`, detail: `On ${[p.channel.charAt(0) + p.channel.slice(1).toLowerCase(), p.marketplace].filter(Boolean).join(' ')}.`, owner: { label: 'Open the photos', href: `/products/${p.product.id}/edit?tab=images` }, lock: 'Take it back in the photos of the product and plan it again' }) }),
    ...listings.map((l) => entry({ id: `wizard:${l.id}`, kind: 'content', from: dayOf(l.scheduledFor, ask.timeZone), text: 'New listing goes live', title: 'A new listing goes live', detail: 'It was planned in the listing window.', owner: { label: 'Open the listings', href: '/listings' }, lock: 'Take it back in the listing and plan it again' })),
  ]
}

const OLD: Record<string, string> = { CAMPAIGN: 'Campaign', DEAL: 'Deal', CONTENT_DROP: 'Content', OUTREACH: 'Outreach', MILESTONE: 'Milestone' }
/** Notes and reminders of this page, and the reminders that stand by a supplier. */
async function ownEntries(ask: Ask): Promise<Entry[]> {
  const at = moments(ask)
  const rows = await prisma.calendarEntry.findMany({ where: { status: { notIn: ['REMOVED', 'REMOVED_DONE'] }, startsAt: { lt: at.lt }, OR: [{ endsAt: null, startsAt: { gte: at.gte } }, { endsAt: { gte: at.gte } }] }, orderBy: { startsAt: 'asc' }, take: 1000 })
  return rows.map((r) => {
    const reminder = r.kind === 'REMINDER' || r.kind === 'OUTREACH' || r.kind === 'MILESTONE', from = dayOf(r.startsAt, ask.timeZone), last = r.endsAt ? dayOf(r.endsAt, ask.timeZone) : from, done = r.status === 'DONE'
    return entry({ id: `own:${r.id}`, kind: reminder ? 'reminder' : 'note', from, until: last > from ? last : null, text: r.title, title: r.title, detail: r.notes ?? '', tone: reminder && !done && last < ask.today ? 'late' : null, facts: OLD[r.kind] ? [['Was', OLD[r.kind]]] : [], own: { title: r.title, words: r.notes ?? '', done } })
  })
}
async function supplierReminders(ask: Ask): Promise<Entry[]> {
  const rows = await prisma.supplierFollowUp.findMany({ where: { dueDate: moments(ask), OR: [{ status: 'OPEN' }, { completedAt: { gte: moments(ask).gte } }] }, select: { id: true, title: true, nextAction: true, dueDate: true, status: true, supplier: { select: { id: true, name: true } } }, take: 300 })
  return rows.map((f) => { const from = dayOf(f.dueDate, ask.timeZone); return entry({ id: `followup:${f.id}`, kind: 'reminder', from, text: f.title, title: f.title, detail: f.nextAction ?? '', tone: f.status === 'OPEN' && from < ask.today ? 'late' : null, owner: { label: 'Open the supplier', href: `/fulfillment/replenishment/suppliers?view=all&id=${f.supplier.id}` }, facts: [['Supplier', f.supplier.name], ...(f.status === 'DONE' ? [['State', 'Done'] as [string, string]] : [])] }) })
}
/** Keys that end on a day: without them nothing goes to the channel. */
async function keys(ask: Ask): Promise<Entry[]> {
  const rows = await prisma.channelApp.findMany({ where: { OR: [{ secretExpiresAt: moments(ask) }, { signingKeyExpiresAt: moments(ask) }] }, select: { id: true, channelKey: true, secretExpiresAt: true, signingKeyExpiresAt: true } })
  const name = (key: string) => ({ EBAY: 'eBay', AMAZON_SP: 'Amazon', AMAZON_ADS: 'Amazon Ads', SHOPIFY: 'Shopify', ETSY: 'Etsy' })[key] ?? key
  return rows.flatMap((k) => [k.secretExpiresAt, k.signingKeyExpiresAt].flatMap((when, i) => { const day = when ? dayOf(when, ask.timeZone) : null; return !day || day < ask.from || day > ask.until ? [] : [entry({ id: `key:${k.id}:${i}`, kind: 'reminder', from: day, text: `${name(k.channelKey)} key ends`, title: `The ${name(k.channelKey)} app key ends`, detail: 'Make a new key there, then put it in here. Without it nothing goes to this channel.', owner: { label: 'Put in the new key', href: '/channels' }, lock: 'The channel sets this date', tone: day <= addDays(ask.today, 30) ? 'now' : null })] }))
}

export const SOURCES: Source[] = [
  { id: 'prices', kinds: ['sale', 'price'], words: 'Sales and price changes', right: 'pricing.view', read: saleEntries },
  { id: 'orderby', kinds: ['order'], words: 'The last days to order', right: 'replenishment.view', read: orderBy },
  { id: 'orderevents', kinds: ['order'], words: 'The last days to order for events', right: 'replenishment.view', read: eventOrders },
  { id: 'arrivals', kinds: ['arrive'], words: 'Goods that arrive', right: 'po.view', read: arrivals },
  { id: 'amazon', kinds: ['amazon'], words: 'Boxes to Amazon', right: 'inbound.manage', read: toAmazon },
  { id: 'pickups', kinds: ['carrier'], words: 'Pick-ups', right: 'carriers.manage', read: pickups },
  { id: 'events', kinds: ['event'], words: 'Your events', right: 'pages.marketing', read: ownEvents },
  { id: 'public', kinds: ['event', 'carrier'], words: 'Public dates', right: 'pages.marketing', read: publicEvents },
  { id: 'ads', kinds: ['ads'], words: 'Ads', right: 'ads.view', read: ads },
  { id: 'content', kinds: ['content'], words: 'What goes live', right: 'listings.view', read: content },
  { id: 'tax', kinds: ['tax'], words: 'Tax days', right: 'financials.view', read: tax },
  { id: 'own', kinds: ['reminder', 'note'], words: 'Notes and reminders', right: 'pages.marketing', read: ownEntries },
  { id: 'suppliers', kinds: ['reminder'], words: 'Reminders of suppliers', right: 'suppliers.view', read: supplierReminders },
  { id: 'keys', kinds: ['reminder'], words: 'Keys that end', right: 'settings.integrations.manage', read: keys },
]
