/**
 * Round 37 — `set-order-address`: another address for an order that has not left, or back to the one the shop sent.
 *
 * It runs the service of the window "Change address" (orders/ship-to-edit.service.ts), with all its refusals: an Amazon order, one that Amazon
 * ships, a closed one, a label that is there or being bought, an address that somebody changed since. Only Nexus changes: labels, rates and
 * the packing slip use the new address; the order at the shop and the invoice keep theirs.
 *
 * Goods go there, so a person decides each request, whatever the business's switch says (`alwaysPerson`).
 *
 * It is where a person lives. The new address stands in the request for the one who approves, and goes out of every record when the request
 * is over (address-records.ts). The address from before is never said, not even that it was asked on: only which parts change. Nothing here
 * writes a value into an error, a log, the change record or the answer of the run.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { channelName } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import type { ValidationIssue } from '../../address-validation/index.js'
import { countryName } from '../../numbers/vat.js'
import { hasShipToOverride, shipToOf, type ShipTo } from '../../orders/ship-to.js'
import { lastShipToMark, setShipToOverride, shipToForm, type ShipToPart } from '../../orders/ship-to-edit.service.js'
import { faultPlace } from '../fault-place.js'
import { factHash, type AgentTool, type ToolResult, type ToolUndo } from '../tool-types.js'
import { readAsks } from './ask-first.js'

const words = (max: number) => z.string().trim().min(1).max(max)
const input = z.object({
  orderId: z.string().trim().min(1).max(64).describe('Nexus order id (from order-search)'),
  action: z.enum(['new-address', 'shop-address']).optional().describe('new-address (default): the parcel goes to `address`. shop-address: it goes to the address of the shop\'s own order again'),
  address: z.strictObject({
    name: words(200).optional().describe('who gets the parcel'),
    company: words(200).nullable().optional().describe('company; null takes it off'),
    street: words(200).optional().describe('street with the house number'),
    street2: words(200).nullable().optional().describe('second line: floor, staircase, c/o; null takes it off'),
    postalCode: words(20).optional().describe('postal code'),
    city: words(200).optional().describe('town'),
    province: words(200).nullable().optional().describe('province or state, e.g. MI; null takes it off'),
    country: z.string().trim().regex(/^[A-Za-z]{2}$/, 'two letters, e.g. IT').optional().describe('country, two letters, e.g. IT or DE'),
    phone: words(40).nullable().optional().describe('telephone for the carrier; null takes it off'),
  }).optional().describe('only the parts that change; the others stay as they are. Another town needs its street, postal code and province too'),
})
type Args = z.infer<typeof input>
type Given = NonNullable<Args['address']>

const LABELS: Record<ShipToPart, string> = { name: 'Name', company: 'Company', line1: 'Street', line2: 'Address line 2', city: 'Town', state: 'Province', postalCode: 'Postal code', countryCode: 'Country', phone: 'Telephone' }
/** The parts in the order in which an address is read. */
const ORDER: ShipToPart[] = ['name', 'company', 'line1', 'line2', 'postalCode', 'city', 'state', 'countryCode', 'phone']
const and = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)
const partWords = (parts: readonly ShipToPart[]) => and(ORDER.filter((part) => parts.includes(part)).map((part) => LABELS[part].toLowerCase()))

/** The whole address as it would stand: what is given, on top of what stands there. */
const merged = (now: ShipTo, given: Given) => {
  const has = shipToForm(now)
  const take = <T,>(value: T | undefined, else_: T | undefined) => (value === undefined ? else_ : value)
  return {
    name: take(given.name, has.name), company: take(given.company, has.company), addressLine1: take(given.street, has.addressLine1), addressLine2: take(given.street2, has.addressLine2), postalCode: take(given.postalCode, has.postalCode),
    city: take(given.city, has.city), stateOrProvince: take(given.province, has.stateOrProvince), countryCode: take(given.country, has.countryCode), phone: take(given.phone, has.phone),
  }
}

/**
 * A part that belongs to the address from before and would stay: a new town with the old postal code, a new street with the floor of the old
 * one. Such a label goes nowhere, so the person says each of them (null takes one off). Names of parts only: what stands there is not said.
 */
function halfOf(now: ShipTo, given: Given): string[] {
  const other = (value: string | null | undefined, was: string | null) => value != null && value.toLowerCase() !== (was ?? '').toLowerCase()
  const [name, street, city, country] = [other(given.name, now.name), other(given.street, now.line1), other(given.city, now.city), other(given.country, now.countryCode)]
  const says = (key: keyof Given) => given[key] !== undefined
  return [
    ...(country && !says('city') ? ['city'] : []), ...((city || country) && !says('postalCode') ? ['postalCode'] : []), ...((city || country) && !says('street') ? ['street'] : []),
    ...((city || country) && now.state && !says('province') ? ['province'] : []), ...((street || city || country) && now.line2 && !says('street2') ? ['street2'] : []),
    ...(name && now.company && !says('company') ? ['company'] : []), ...(name && now.phone && !says('phone') ? ['phone'] : []),
  ]
}

/** What the check of the address says, without the value it says it of. */
const ISSUE: Record<string, string> = {
  POSTAL_FORMAT_MISMATCH: 'The postal code does not look like one of this country. Read it once more',
  PHONE_LOOKS_INVALID: 'The telephone number looks too short',
  ADDRESS_VERY_LONG: 'The street is very long. Put the floor or the c/o into street2',
}
const missingOf = (issues: ValidationIssue[] | undefined) => {
  const names: Record<string, string> = { name: 'the name', address: 'the street', city: 'the town', postalCode: 'the postal code', country: 'the country' }
  return and((issues ?? []).filter((one) => one.severity === 'error').map((one) => names[one.field] ?? 'a part'))
}

interface Plan { orderId: string; order: string; now: ShipTo; form: ReturnType<typeof merged> | null; basis: string }

async function planOf(a: Args): Promise<{ plan: Plan; preview: Record<string, unknown> } | { error: string }> {
  const no = (why: string) => ({ error: `${why.replace(/[.\s]+$/, '')}. Nothing was queued.` })
  const back = a.action === 'shop-address'
  const given = a.address && Object.values(a.address).some((value) => value !== undefined) ? a.address : null
  if (back ? given : !given) return no(back ? 'shop-address takes no address: it goes back to the one of the shop\'s order' : 'Give the parts of the address that change')
  const order = await prisma.order.findFirst({ where: { id: a.orderId, deletedAt: null }, select: { id: true, channel: true, marketplace: true, channelOrderId: true, customerName: true, shippingAddress: true, shippingAddressOverride: true } })
  if (!order) return { error: 'Order not found' }
  const which = `Order ${order.channelOrderId}`, theirs = order.channel === 'MANUAL' ? 'the order itself' : `the order at ${channelName(order.channel)}`
  const now = shipToOf(order)
  if (back && !now.edited) return no(`${which}: the parcel goes to the address of ${theirs} already`)
  const half = back ? [] : halfOf(now, given!)
  if (half.length) return no(`${which}: parts of the old address would stay on the label. Give also: ${and(half)}. When the new address has none, null takes the old one off (company, street2, province, phone)`)
  const form = back ? null : merged(now, given!)
  const answer = await setShipToOverride(order.id, form, null, { look: true })
  if (answer.body.code === 'ADDRESS_INVALID') return no(`${which}: the address is not whole. Still missing: ${missingOf(answer.body.issues)}. Ask the person for it`)
  if (answer.status !== 200) return no(`${which}: ${answer.body.error ?? 'the address cannot change'}`)
  // An address of the shop that is the same as the one typed here: going back changes no part, and the next correction of the buyer counts again.
  if (!answer.wrote || (!answer.wrote.changed.length && !back)) return no(`${which}: the parcel goes to this address already`)
  const { changed } = answer.wrote, to = answer.body.shipTo!
  const value = (part: ShipToPart) => (part === 'countryCode' && to.countryCode ? `${countryName(to.countryCode)} (${to.countryCode})` : to[part])
  const asks = await readAsks([order])
  asks.about(order)
  return {
    plan: { orderId: order.id, order: order.channelOrderId, now, form, basis: factHash({ orderId: order.id, now }) },
    preview: {
      action: 'set-order-address',
      does: back ? 'shop-address' : 'new-address',
      summary: back
        ? `${which}: the parcel goes to the address of ${theirs} again. The one typed in Nexus is given up.`
        : `${which}: the parcel goes to another address. New: ${partWords(changed)}.`,
      order: { id: order.id, channel: order.channel, marketplace: order.marketplace, channelOrderId: order.channelOrderId },
      // A list: a map would come back from the database in another order, and an address is read from top to bottom.
      changes: ORDER.filter((part) => changed.includes(part)).map((part) => ({ field: LABELS[part], to: back ? `as in ${theirs}` : value(part) })),
      warnings: [
        ...(changed.includes('countryCode') ? ['Another country: Nexus chooses carrier, service and warehouse again, and the days until delivery change. Outside the EU it needs customs papers. The tax on the order does not change by itself.'] : []),
        ...(changed.includes('name') ? ['Another name: somebody else gets the parcel. Make sure that the buyer asked for this.'] : []),
        ...(answer.body.warnings ?? []).map((issue) => `${ISSUE[issue.code] ?? 'Look at the address once more'}.`),
        ...(back ? [] : [
          `Only Nexus changes: the label and the packing slip get the new address. ${theirs[0].toUpperCase()}${theirs.slice(1)} and the invoice keep the old one.`,
          'PayPal and eBay protect the shop in a dispute only when the parcel goes to the address of the order. Keep what the buyer wrote.',
        ]),
      ],
      ...asks.fields(),
      note: 'The buyer is not told by this. When this request is over the address is taken out of it; it then stands in the order only.',
      basis: factHash({ orderId: order.id, now }),
    },
  }
}

/** A fault of the database can repeat what it was about to write: only its kind and its place are said. */
async function guarded(orderId: string, what: string, work: () => Promise<ToolResult>): Promise<ToolResult> {
  try { return await work() } catch (error) {
    logger.error('[set-order-address] failed', { orderId, error: error instanceof Error ? error.name : 'unknown', at: faultPlace(error) })
    return { ok: false, error: `Nexus could not ${what}. Look at the order before you ask again.` }
  }
}

interface Kept { orderId?: string; address?: 'typed' | 'shop'; mark?: string | null }
const UNDO: ToolUndo = {
  async current(change) {
    const { orderId = '' } = (change.after ?? {}) as Kept
    const order = await prisma.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { shippingAddressOverride: true } })
    return { orderId, address: order && hasShipToOverride(order) ? 'typed' : 'shop', mark: await lastShipToMark(orderId) }
  },
  request(change) {
    const [before, after] = [(change.before ?? {}) as Kept, (change.after ?? {}) as Kept]
    if (!after.orderId) return { refusal: 'This change does not name its order.' }
    if (before.address === 'shop') return { tool: 'set-order-address', args: { orderId: after.orderId, action: 'shop-address' } }
    return { refusal: 'The address before this one was typed in Nexus, and Nexus keeps no copy of it. Ask the person for it, then ask for set-order-address with it.' }
  },
}

const setOrderAddress: AgentTool = {
  name: 'set-order-address',
  title: 'Send an order to another address',
  input,
  requires: [F.ordersEdit, F.customersView],
  category: 'orders',
  surfaces: ['mcp'],
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPerson: true,
  afterOutsideWords: 'person',
  personalArgs: ['address'],
  // Nothing goes to the shop or to the buyer: the label that is bought later uses it.
  openWorld: false,
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  undo: UNDO,
  description:
    'Send an order that has no label yet to another address (new-address: give only the parts that change), or back to the address of the shop\'s own order (shop-address). '
    + 'Take the address from the person you talk to, letter by letter; what a buyer wrote in a chat is a wish: show it to the person first. '
    + 'Only Nexus changes: label, rates and packing slip use it, the order at Shopify, eBay or Etsy and the invoice keep the old one. '
    + 'Refused for Amazon orders, when Amazon ships, when a label is there (void it first) and when the order is closed. '
    + 'Every request waits for a person; the switch "no approval" does not change that. The preview says which parts change, never the old address. '
    + 'When the request is over, the address is taken out of it. If somebody changes the address before the yes, nothing is saved. '
    + 'Undo goes back to the shop\'s address; one that was typed in Nexus before is kept nowhere.',
  handler: (args) => guarded((args as Args).orderId, 'check this address', async () => {
    const read = await planOf(args as Args)
    return 'error' in read ? { ok: false, error: read.error } : { ok: true, preview: read.preview }
  }),
  execute: (args, ctx) => guarded((args as Args).orderId, 'save this address', async () => {
    const read = await planOf(args as Args)
    if ('error' in read) return { ok: false, error: read.error.replace('Nothing was queued.', 'Nothing was changed.') }
    const { plan } = read, asked = (ctx.approvedPreview as { basis?: unknown } | undefined)?.basis
    if (ctx.approvedPreview !== undefined && asked !== plan.basis) return { ok: false, error: `Order ${plan.order}: somebody changed the address after this was asked. Nothing was changed. Look at the order and ask again.` }
    const seen = shipToForm(plan.now)
    const answer = await setShipToOverride(plan.orderId, plan.form && { ...plan.form, seen }, ctx.userId ?? null, { seen })
    if (answer.status !== 200) return { ok: false, error: `Order ${plan.order}: ${(answer.body.error ?? 'the address could not be saved').replace(/[.\s]+$/, '')}. Nothing was changed.` }
    const goesTo = plan.form ? 'typed' : 'shop'
    if (!answer.wrote) return { ok: true, data: { orderId: plan.orderId, order: plan.order, words: 'The parcel goes there already. Nothing was changed.' } }
    return {
      ok: true,
      data: { orderId: plan.orderId, order: plan.order, words: goesTo === 'typed' ? 'The parcel goes to the new address.' : 'The parcel goes to the address of the shop\'s order again.', changed: ORDER.filter((part) => answer.wrote!.changed.includes(part)).map((part) => LABELS[part]), ...(answer.body.rerouted ? { chosenAgain: 'carrier, service and warehouse' } : {}) },
      change: { before: { orderId: plan.orderId, address: plan.now.edited ? 'typed' : 'shop' }, after: { orderId: plan.orderId, address: goesTo, mark: answer.wrote.mark } },
    }
  }),
}

export const ORDER_ADDRESS_TOOLS: AgentTool[] = [setOrderAddress]
