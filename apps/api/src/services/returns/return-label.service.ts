/**
 * MCP full control 07 O8 — the return label (O.75), moved out of routes/returns.routes.ts so the Returns page and
 * Claude's buy-shipping-label write one way. The code is the route's own: the route answers exactly as before
 * (routes/shipment-write-parity.vitest.test.ts). A Sendcloud return parcel (is_return): a dry run unless
 * NEXUS_ENABLE_SENDCLOUD_REAL=true. It runs in the caller's business.
 *
 * 24 December 2026: a dry run makes a label nobody can send. It is stored as what it is (`returnLabelIsTest`), so every
 * page can say "test label" and no mail carries it. And the parcel weighs what comes back, not the whole order.
 *
 * The same day: the label was asked for with the BUYER as recipient, no sender and no method for returns. Sendcloud's guide wants
 * the buyer as `from_…`, our address as recipient and a method for returns; so a real one was refused, or led to the buyer. Now:
 * our return address from Rules (its country first), else the default warehouse. NOT confirmed: the split of
 * street and house number in `from_…` (the field names stand in Sendcloud's examples of its return portal).
 *
 * 29 December 2026: a label needs no line on the server any more, but a yes that names its price (label-lock.ts). `quoteReturnLabels` asks
 * the carrier for that price and buys nothing; the purchase asks again, and buys nothing when it became dearer.
 *
 * A PAID LABEL IS NEVER LOST AND NEVER BOUGHT TWICE. Before each purchase the carrier is asked whether a label with our name for this return
 * stands there already (`referenceOf`); that one is taken over. No answer to a purchase = nobody knows: the mark stays, the page says it, and
 * the next press looks first.
 */

import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { AnswerReply, answered, type RouteAnswer, type RouteLog } from '../../lib/route-answer.js'
import { returnAddressFor } from './desk/address.js'
import { shipToOf } from '../orders/ship-to.js'
import type { ReturnWho } from './return-actions.service.js'
import { worthOfPieces } from '../orders/line-money.js'
import { labelIsTest } from './return-facts.js'
import { isDefiniteSendcloudRefusal, SENDCLOUD_NO_LABEL_STATUSES } from '../fulfillment/label-attempt.js'
import { centsOf, euros, labelsAreReal, priceFirst, returnLabelsHeld, SELF_LABEL_MAX_CENTS, type LabelYes } from './label-lock.js'

export { returnLabelsHeld } from './label-lock.js'

/** "Via Roma 12/B" → "Via Roma", "12/B". A house number in front (France, UK) stays with the street: "12 Rue …" → "Rue …", "12". */
export function splitStreet(line: string): [street: string, houseNumber: string] {
  const text = line.trim()
  const behind = /^(.*?\D)[,\s]+(\d+\s?[A-Za-z]?(?:\s?[/-]\s?\w+)?)$/.exec(text)
  if (behind) return [behind[1].replace(/[,\s]+$/, ''), behind[2]]
  const before = /^(\d+\s?(?:[A-Za-z]|bis|ter)?)[,\s]+(\D.*)$/.exec(text)
  return before ? [before[2], before[1]] : [text, '']
}

/** Takes a label away. One we bought is cancelled at the carrier first; its no is said, and the label stays. */
export async function removeReturnLabel(id: string, options: { onlyHere?: boolean }, who: ReturnWho): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const ret = await prisma.return.findUnique({ where: { id }, select: { sendcloudParcelId: true, returnLabelIsTest: true, returnTrackingNumber: true, returnLabelUrl: true, inTransitAt: true } })
  if (!ret) return reply.code(404).send({ error: 'Return not found' })
  let cancelled = false
  if (ret.sendcloudParcelId && !labelIsTest(ret) && !options.onlyHere) {
    const kept = (error: string, code: string) => reply.code(409).send({ error, code })
    try {
      const sendcloud = await import('../sendcloud/index.js')
      const answer = await sendcloud.voidParcel(await sendcloud.resolveCredentials(), Number(ret.sendcloudParcelId))
      if (answer.ok === false) return kept(`The carrier did not cancel this label: ${answer.reason}. The label stays.`, 'CARRIER_REFUSED')
      cancelled = true
    } catch (error) { return kept(`Nobody knows if the carrier cancelled this label (${error instanceof Error ? error.message : String(error)}). Look at Sendcloud. The label stays.`, 'NOT_SURE') }
  }
  const updated = await prisma.return.update({ where: { id }, data: { returnLabelUrl: null, returnLabelCarrier: null, returnTrackingNumber: null, returnLabelGeneratedAt: null, returnLabelEmailedAt: null, returnLabelIsTest: false, sendcloudParcelId: null, labelCostCents: null } })
  await prisma.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'remove-label', metadata: { cancelledAtCarrier: cancelled, tracking: ret.returnTrackingNumber } } })
  return reply.send({ success: true, return: updated, cancelled })
}

/** So long a mark holds others off. A call of the carrier ends before (sendcloud/client.ts). */
const ASKING_MS = 3 * 60_000
const NOT_SURE = 'The carrier did not answer, so the label may be bought. Press again in 3 minutes: Nexus looks at the carrier first and never buys a second one.'
const NOT_READY = 'The label is bought, but the carrier is still making it. Press again in a minute: Nexus takes this one and buys no other.'

/** The name of this return's label at the carrier, which takes one label for a name. After a label was taken away the next one has a new name. */
async function referenceOf(id: string): Promise<string> {
  const before = await prisma.auditLog.count({ where: { entityType: 'Return', entityId: id, action: 'remove-label' } })
  return before ? `return-${id}-${before + 1}` : `return-${id}`
}

const FOR_LABEL = {
  items: { select: { sku: true, quantity: true, orderItemId: true } },
  order: { include: { items: { include: { product: { select: { sku: true, hsCode: true, countryOfOrigin: true, weightValue: true, weightUnit: true } } } } } },
} satisfies Prisma.ReturnInclude
type ReturnForLabel = Prisma.ReturnGetPayload<{ include: typeof FOR_LABEL }>

/** What the parcel holds and weighs. The pieces that come back: the return's own items on their order lines. A return without items, or
 *  with one no line holds, falls back to the whole order. */
function parcelOf(ret: ReturnForLabel) {
  const order = ret.order!
  const back = ret.items.map((item) => {
    const line = order.items.find((l) => l.id === item.orderItemId) ?? order.items.find((l) => l.sku === item.sku)
    return line ? { ...line, quantity: item.quantity } : null
  })
  const pieces = back.length && back.every((line) => line !== null) ? back.filter((line) => line !== null) : order.items
  // Weight: aggregate from product master if available, else 1.5kg
  // baseline (same fallback as outbound print-label).
  const summedKg = pieces.reduce((acc, it) => {
    const w = it.product?.weightValue ? Number(it.product.weightValue) : 0
    const factor = it.product?.weightUnit === 'g' ? 0.001 : 1
    return acc + w * factor * it.quantity
  }, 0)
  return { pieces, weightKg: summedKg > 0 ? summedKg : 1.5 }
}
const noWay = (from: string, weightKg: number) => `Sendcloud has no way back from ${from} for ${weightKg.toFixed(1)} kg. Attach a label of the carrier. No label was made.`
const NO_ADDRESS = 'Nexus does not know where a return goes to. Write your return address in Returns › Rules. No label was made.'
const NO_PRICE = 'Sendcloud gives no price for this way back. Buy the label there, then attach it here. No label was made.'
const centsFor = (price: number) => Math.round(price * 100)
type Way = Awaited<ReturnType<typeof import('../sendcloud/index.js')['listShippingMethods']>>[number]
/** The cheapest first. Without a line on the server a way without a price is none: nobody could say yes to it. */
const cheapest = (ways: Way[]): Way[] => ways.filter((way) => !priceFirst() || way.price > 0).sort((a, b) => a.price - b.price)

export interface LabelQuote { cents: number | null; carrier: string | null; /** Why none can be bought now; null = it can. */ no: string | null }
const QUOTES_AT_ONCE = 5
/** What the label of each return costs now, asked at the carrier. Reads only: nothing is bought, nothing is marked. A test label costs nothing. */
export async function quoteReturnLabels(ids: readonly string[]): Promise<Map<string, LabelQuote>> {
  const out = new Map<string, LabelQuote>(), no = (words: string): LabelQuote => ({ cents: null, carrier: null, no: words })
  const held = returnLabelsHeld()
  if (held || !labelsAreReal()) { for (const id of ids) out.set(id, { cents: null, carrier: null, no: held }); return out }
  const rows = await prisma.return.findMany({ where: { id: { in: [...ids] } }, include: FOR_LABEL })
  const sendcloud = await import('../sendcloud/index.js')
  let creds: Awaited<ReturnType<typeof sendcloud.resolveCredentials>>
  try { creds = await sendcloud.resolveCredentials() } catch (error) {
    if (!(error instanceof sendcloud.SendcloudError)) throw error
    for (const id of ids) out.set(id, no(error.message)); return out
  }
  // Many returns weigh the same and come from the same country: the carrier is asked once for them.
  const asked = new Map<string, Promise<Way[]>>()
  const one = async (ret: ReturnForLabel): Promise<LabelQuote> => {
    if (!ret.order) return no('This return has no order.')
    const from = shipToOf(ret.order).countryCode ?? 'IT', { weightKg } = parcelOf(ret), ours = await returnAddressFor(from)
    if (!ours) return no(NO_ADDRESS)
    const key = `${from}>${ours.country}:${weightKg}`
    if (!asked.has(key)) asked.set(key, sendcloud.listShippingMethods(creds, { weightKg, toCountry: ours.country, fromCountry: from, isReturn: true }))
    try {
      const all = await asked.get(key)!, [best] = cheapest([...all])
      return best ? { cents: best.price > 0 ? centsFor(best.price) : null, carrier: best.carrier ?? null, no: null } : no(all.length ? NO_PRICE : noWay(from, weightKg))
    } catch (error) { return no(error instanceof sendcloud.SendcloudError ? `The carrier gave no price: ${error.message}` : 'The carrier gave no price now. Try again in a minute.') }
  }
  for (let i = 0; i < rows.length; i += QUOTES_AT_ONCE) await Promise.all(rows.slice(i, i + QUOTES_AT_ONCE).map(async (ret) => { out.set(ret.id, await one(ret)) }))
  for (const id of ids) if (!out.has(id)) out.set(id, no('This return is not here.'))
  return out
}

/** POST /fulfillment/returns/:id/generate-label — a prepaid Sendcloud label for the buyer to send the return back. `yes`: what allows it. */
export async function generateReturnLabel(id: string, log: RouteLog, who: ReturnWho = { userId: null, ip: null }, yes: LabelYes = {}): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const ret = await prisma.return.findUnique({ where: { id }, include: FOR_LABEL })
    if (!ret) return reply.code(404).send({ error: 'Return not found' })
    if (!ret.order) {
      return reply.code(400).send({ error: 'Return has no order — cannot generate label' })
    }
    if (ret.returnLabelUrl) {
      return reply.code(409).send({
        error: 'Label already exists — remove the existing label first',
        code: 'LABEL_EXISTS',
      })
    }

    const off = returnLabelsHeld()
    if (off) return reply.code(409).send({ error: off, code: 'RETURN_LABELS_OFF' })
    const most = yes.byRule ? (priceFirst() ? SELF_LABEL_MAX_CENTS : null) : centsOf(yes.cents)
    if (priceFirst() && most === null) return reply.code(409).send({ error: 'Look at the price of the label first, then say yes to it. No label was made.', code: 'PRICE_FIRST' })
    const sendcloud = await import('../sendcloud/index.js')
    let creds
    try {
      creds = await sendcloud.resolveCredentials()
    } catch (e: any) {
      if (e instanceof sendcloud.SendcloudError) {
        return reply.code(e.status).send({ error: e.message, code: e.code })
      }
      throw e
    }

    const order = ret.order
    // The buyer's address (the Nexus override, else the channel address in any channel's spelling — ship-to.ts).
    const shipTo = shipToOf(order)
    const buyerCountry = shipTo.countryCode ?? 'IT'
    const [street, houseNumber] = splitStreet(shipTo.line1 ?? '')
    const from = {
      from_name: shipTo.name || 'Customer',
      from_address_1: street,
      from_house_number: houseNumber,
      from_address_2: shipTo.line2 ?? undefined,
      from_city: shipTo.city ?? '',
      from_postal_code: shipTo.postalCode ?? '',
      from_state: shipTo.state ?? undefined,
      from_country: buyerCountry,
      from_telephone: shipTo.phone ?? undefined,
      from_email: order.customerEmail || undefined,
    }
    const ours = await returnAddressFor(buyerCountry)
    if (!ours) return reply.code(409).send({ error: NO_ADDRESS, code: 'NO_RETURN_ADDRESS' })

    const { pieces, weightKg } = parcelOf(ret)

    // What the buyer paid for the pieces that come back.
    const worth = worthOfPieces(order, pieces)
    const totalValue = worth.reduce((sum, w) => sum + w.all, 0)

    const isTest = process.env.NEXUS_ENABLE_SENDCLOUD_REAL !== 'true'
    // Two presses at one moment buy one label: the first one marks the return before it asks the carrier, the other one hears it. A
    // mark without a label that is older than this belongs to a process that stopped.
    const asked = new Date()
    const { count: mine } = await prisma.return.updateMany({
      where: { id, returnLabelUrl: null, OR: [{ returnLabelGeneratedAt: null }, { returnLabelGeneratedAt: { lt: new Date(asked.getTime() - ASKING_MS) } }] }, data: { returnLabelGeneratedAt: asked },
    })
    if (!mine) return reply.code(409).send({ error: 'Somebody asked for this label a moment ago. Look at the return again.', code: 'LABEL_IN_PROGRESS' })
    let made = false, called = false, unsure = false
    try {
      const reference = await referenceOf(id)
      // Somebody pressed before and no answer came: the label that was paid then is the one.
      const standing = isTest ? undefined : (await sendcloud.findParcelsByReference(creds, reference)).find((one) => !SENDCLOUD_NO_LABEL_STATUSES.has(Number(one.status?.id)))
      // The cheapest way back that carries this weight. Without one Sendcloud would take a method for the way there.
      const all = isTest || standing ? [] : await sendcloud.listShippingMethods(creds, { weightKg, toCountry: ours.country, fromCountry: buyerCountry, isReturn: true }), ways = cheapest(all)
      if (!isTest && !standing && !ways.length) return reply.code(409).send({ error: all.length ? NO_PRICE : noWay(buyerCountry, weightKg), code: 'NO_RETURN_METHOD' })
      const price = ways[0] ? centsFor(ways[0].price) : 0
      if (!isTest && !standing && most !== null && price > most) {
        return reply.code(409).send(yes.byRule ? { error: `This label costs ${euros(price)}, and Nexus buys none over ${euros(most)} by itself. No label was made.`, code: 'TOO_DEAR' } : { error: `The label costs ${euros(price)} now, not ${euros(most)}. Look again. No label was made.`, code: 'PRICE_CHANGED' })
      }
      called = !standing && !isTest
      const parcel = standing ?? await sendcloud.createParcel(creds, {
        name: ours.name, address: ours.address, ...(ours.address2 ? { address_2: ours.address2 } : {}), city: ours.city, postal_code: ours.postalCode, country: ours.country,
        ...from, ...(ways.length ? { shipment: { id: ways[0].id } } : {}),
        weight: weightKg.toFixed(3),
        order_number: ret.rmaNumber ?? ret.id,
        total_order_value: totalValue.toFixed(2),
        total_order_value_currency: ret.currencyCode ?? 'EUR',
        external_reference: reference,
        is_return: true,
        // Customs items only matter for international returns;
        // Sendcloud silently ignores them domestically.
        parcel_items: pieces.map((it, i) => ({
          description: it.product?.sku ?? it.sku,
          quantity: it.quantity,
          weight: '0.100',
          value: worth[i].each.toFixed(2),
          hs_code: it.product?.hsCode ?? undefined,
          origin_country: it.product?.countryOfOrigin ?? undefined,
          sku: it.sku,
        })),
      })

      const labelUrl = parcel.label?.normal_printer?.[0] ?? null
      if (!labelUrl) {
        // Paid all the same: its number is kept, and the next press finds it by its name.
        if (!isTest && parcel.id != null) await prisma.return.updateMany({ where: { id, returnLabelUrl: null }, data: { sendcloudParcelId: String(parcel.id) } })
        return reply.code(502).send({ error: NOT_READY, code: 'LABEL_NOT_READY', parcelId: parcel.id })
      }

      const updated = await prisma.return.update({
        where: { id },
        data: {
          returnLabelUrl: labelUrl,
          returnLabelCarrier: (standing?.carrier?.code ?? ways[0]?.carrier)?.toUpperCase() ?? 'SENDCLOUD',
          // One that is taken over: the price that was said yes to is the nearest that is known.
          labelCostCents: standing ? centsOf(yes.cents) : ways[0] && ways[0].price > 0 ? Math.round(ways[0].price * 100) : null,
          returnTrackingNumber: parcel.tracking_number ?? null,
          returnLabelGeneratedAt: new Date(),
          returnLabelIsTest: isTest,
          // R0.3 (B3) — persist parcel id so the Sendcloud webhook
          // can resolve incoming carrier-scan events back to this
          // Return when the customer ships the box.
          sendcloudParcelId: parcel.id != null ? String(parcel.id) : null,
        },
      })
      made = true
      // Audit trail — fail-open writer so a logging failure never
      // wedges the operator workflow.
      try {
        await prisma.auditLog.create({
          data: {
            entityType: 'Return',
            entityId: id,
            action: 'generate-return-label',
            userId: who.userId,
            ip: who.ip,
            metadata: {
              carrier: 'SENDCLOUD',
              tracking: parcel.tracking_number,
              parcelId: parcel.id,
              dryRun: isTest,
              ...(standing ? { takenOver: true } : {}),
            } as any,
          },
        })
      } catch (e) {
        log.warn({ err: e }, '[returns/generate-label] audit write failed')
      }
      return reply.send({
        success: true,
        return: updated,
        dryRun: isTest,
      })
    } catch (e: any) {
      // The purchase was called and no clear no came back (no answer, a fault of the carrier): the mark stays, so nobody presses at once.
      if (called && !made && !isDefiniteSendcloudRefusal(e)) {
        unsure = true
        log.error({ err: e, returnId: id }, '[returns/generate-label] Sendcloud outcome unknown; mark kept')
        return reply.code(502).send({ error: NOT_SURE, code: 'LABEL_NOT_SURE' })
      }
      if (e instanceof sendcloud.SendcloudError) {
        return reply.code(e.status).send({ error: e.message, code: e.code })
      }
      if (e?.name === 'TimeoutError' || /fetch failed/.test(e?.message ?? '')) return reply.code(502).send({ error: 'The carrier did not answer. No label was made. Try again in a minute.', code: 'CARRIER_AWAY' })
      throw e
    } finally {
      if (!made && !unsure) await prisma.return.updateMany({ where: { id, returnLabelUrl: null, returnLabelGeneratedAt: asked }, data: { returnLabelGeneratedAt: null } }).catch(() => undefined)
    }
  })())
}
